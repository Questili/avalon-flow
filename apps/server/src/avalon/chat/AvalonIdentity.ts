import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonChatError,
  AvalonAgentId,
  AvalonPersonId,
  type AvalonOrgId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_OWNER_NAME_UNSET } from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  type AuthSessionId,
  TrimmedNonEmptyString,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { McpThreadCaller, McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { newCompanyProfileJson, UNNAMED_ORG } from "../work/companyProfile.ts";
import * as AvalonChatRepository from "./AvalonChatRepository.ts";
import { AVALON_NUDGE_MESSAGE_PREFIX } from "./wakeupRuns.ts";

export class AvalonIdentityConfig extends Context.Service<
  AvalonIdentityConfig,
  {
    readonly orgName: typeof TrimmedNonEmptyString.Type;
    readonly ownerHandle: typeof TrimmedNonEmptyString.Type;
    readonly ownerDisplayName: typeof TrimmedNonEmptyString.Type;
  }
>()("t3/avalon/chat/AvalonIdentity/AvalonIdentityConfig") {
  static readonly layer = Layer.effect(
    AvalonIdentityConfig,
    Config.all({
      orgName: Config.schema(TrimmedNonEmptyString, "AVALON_ORG_NAME").pipe(
        Config.withDefault(UNNAMED_ORG),
      ),
      ownerHandle: Config.schema(TrimmedNonEmptyString, "AVALON_OWNER_HANDLE").pipe(
        Config.withDefault("owner"),
      ),
      ownerDisplayName: Config.schema(TrimmedNonEmptyString, "AVALON_OWNER_DISPLAY_NAME").pipe(
        Config.withDefault(AVALON_OWNER_NAME_UNSET),
      ),
    }),
  );
}

/** Whether a company created now starts with its country not chosen. The running server's does. */
export const AvalonNewCompanyCountryUnset = Context.Reference<boolean>(
  "t3/avalon/chat/AvalonIdentity/AvalonNewCompanyCountryUnset",
  { defaultValue: () => false },
);

type IdentityError = AvalonChatRepository.RepositoryError;

/**
 * Lead-thread message ids only Avalon's server sends, always as `system`/`server`. A wake-up owns
 * its root run and adopts the later runs its runner or reply bridge started: a steer that
 * landed after the turn ended, and the rescue or nudge (see `hasRunningWakeup`).
 */
export const wakeupMessageId = (wakeupId: AvalonWakeupId) => `${STORED_ID.wakeupMsg}${wakeupId}`;
export const steerMessagePrefix = (wakeupId: AvalonWakeupId) => `${STORED_ID.steerMsg}${wakeupId}:`;
export const steerMessageId = (wakeupId: AvalonWakeupId, n: number) =>
  `${steerMessagePrefix(wakeupId)}${n}`;
export const rescueMessageId = (wakeupId: AvalonWakeupId) => `${STORED_ID.rescueMsg}${wakeupId}`;
export const nudgeMessageId = (wakeupId: AvalonWakeupId) =>
  `${AVALON_NUDGE_MESSAGE_PREFIX}${wakeupId}`;
export const isSteerMessage = (wakeupId: AvalonWakeupId, messageId: string) =>
  messageId.startsWith(steerMessagePrefix(wakeupId));
export const isAdoptedRunMessage = (wakeupId: AvalonWakeupId, messageId: string) =>
  messageId === rescueMessageId(wakeupId) ||
  messageId === nudgeMessageId(wakeupId) ||
  isSteerMessage(wakeupId, messageId);
// A host holds one company: bootstrap makes org `kin-default` and refuses any other. `orgId`
// stays on every identity and row as a seam; new code needs no per-org loops or maps.
export type PersonIdentity = {
  readonly _tag: "person";
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
};
export type AgentIdentity = {
  // Absent on the reply bridge's identity, whose authority is `wakeupId`'s running row instead.
  readonly caller?: McpThreadCaller;
  readonly wakeupId?: AvalonWakeupId;
  /**
   * The turn a tool call belongs to, found by the server from the caller's own run, never from
   * tool input. Task-chat sight acts for this turn's people; a call with no turn acts for no one.
   */
  readonly turnWakeupId?: AvalonWakeupId;
  /** Avalon itself posts for the agent outside a turn, as when a failed send's mail comes back. */
  readonly hostPosted?: true;
  readonly _tag: "agent";
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly ownerPersonId: AvalonPersonId;
  readonly threadId: ThreadId;
};
type AgentThreadInput = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly threadId: ThreadId;
  /** The chat a shared turn's thread answers in; none for the owner's thread. */
  readonly chatId?: string;
};

// Build once and share between WS handlers and the /avalon/mcp toolkit; the visibility set is instance-local.
export class AvalonIdentity extends Context.Service<
  AvalonIdentity,
  {
    /** The person paired to this host at bootstrap, distinct from owner-level permissions. */
    readonly owner: PersonIdentity;
    /** The owner, for a session with the standard scopes that a pairing credential was exchanged for. */
    readonly resolve: (
      session: AuthenticatedSession,
    ) => Effect.Effect<ReadonlyArray<PersonIdentity>>;
    readonly resolveAgent: (
      scope: McpInvocationScope,
    ) => Effect.Effect<AgentIdentity, IdentityError>;
    /** Only the MCP roster lease can use an idle thread, never a tool caller. */
    readonly admitUpkeep: (scope: McpInvocationScope) => Effect.Effect<void, IdentityError>;
    /**
     * The server's own identity for a running wake-up's lead, read from stored rows only: the
     * running `avalon_wakeups` row, its active agent thread and an unretired agent.
     */
    readonly agentForWakeup: (input: {
      readonly orgId: AvalonOrgId;
      readonly wakeupId: AvalonWakeupId;
    }) => Effect.Effect<Option.Option<AgentIdentity>, IdentityError>;
    readonly registerAgentThread: (input: AgentThreadInput) => Effect.Effect<void, IdentityError>;
    readonly endAgentThread: (input: {
      readonly orgId: AvalonOrgId;
      readonly threadId: ThreadId;
    }) => Effect.Effect<boolean, IdentityError>;
    readonly isAgentThread: (threadId: ThreadId) => boolean;
    /** Whether the thread is an active agent thread whose agent is a lead. */
    readonly isLeadThread: (threadId: ThreadId) => boolean;
  }
>()("t3/avalon/chat/AvalonIdentity") {
  static readonly layer = Layer.effect(
    AvalonIdentity,
    Effect.gen(function* () {
      const repository = yield* AvalonChatRepository.AvalonChatRepository;
      const config = yield* AvalonIdentityConfig;
      const sql = yield* SqlClient.SqlClient;
      const owner = yield* repository.bootstrapIdentity({
        ...config,
        createdAt: DateTime.formatIso(yield* DateTime.now),
        ...((yield* AvalonNewCompanyCountryUnset)
          ? { companyProfileJson: yield* newCompanyProfileJson.pipe(Effect.orDie) }
          : {}),
      });
      const rows = yield* repository.listActiveAgentThreads();
      const active = new Set(rows.map((row) => row.threadId));
      const leads = new Set(rows.filter((row) => row.role === "lead").map((row) => row.threadId));
      // A session stays paired for its whole life, so a hit never needs reading again.
      const paired = new Set<AuthSessionId>();
      const isPaired = (sessionId: AuthSessionId) =>
        paired.has(sessionId)
          ? Effect.succeed(true)
          : sql`SELECT 1 FROM avalon_auth_paired_sessions WHERE session_id = ${sessionId}`.pipe(
              Effect.map((rows) => rows.length > 0),
              Effect.tap((found) =>
                Effect.sync(() => {
                  if (found) paired.add(sessionId);
                }),
              ),
              Effect.catch((cause) =>
                Effect.logWarning(
                  "Avalon couldn't read paired sessions; treating the session as no person.",
                  toPersistenceSqlError("AvalonIdentity.isPaired")(cause),
                ).pipe(Effect.as(false)),
              ),
            );
      const activeAgent = Effect.fn("AvalonIdentity.activeAgent")(function* (
        scope: McpInvocationScope,
      ) {
        const caller = scope.thread;
        if (caller === undefined || caller.subagent === true)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Avalon Flow agent identity required.",
          });
        const row = yield* repository.findAgentThread(caller.threadId);
        if (Option.isNone(row) || row.value.endedAt !== null)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Avalon Flow agent thread is not active.",
          });
        const agent = yield* repository.getAgent(row.value);
        if (Option.isNone(agent) || agent.value.retiredAt !== null)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Avalon Flow agent identity required.",
          });
        return { caller, thread: row.value, agent: agent.value };
      });
      return AvalonIdentity.of({
        owner: { _tag: "person", orgId: owner.orgId, personId: owner.personId },
        resolve: Effect.fn("AvalonIdentity.resolve")(
          function* (session) {
            // Read on every call: a connection opened before a sign-out (here, from Sharing &
            // access, or from the CLI in another process) acts as no one once its session ends.
            const signedOut = sql`SELECT 1 FROM auth_sessions
              WHERE session_id = ${session.sessionId} AND revoked_at IS NOT NULL`;
            if (session.scopes.includes(AuthAvalonChatScope)) {
              const bindings = yield* sql<{
                person_id: string;
              }>`SELECT b.person_id FROM avalon_session_bindings b
                JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
                WHERE b.org_id = ${owner.orgId} AND b.session_id = ${session.sessionId}
                AND b.revoked_at IS NULL AND p.removed_at IS NULL AND NOT EXISTS (${signedOut})
                ORDER BY b.person_id`.pipe(
                Effect.catch((cause) =>
                  Effect.logWarning(
                    "Avalon could not read member bindings; treating the session as no person.",
                    toPersistenceSqlError("AvalonIdentity.resolve")(cause),
                  ).pipe(Effect.as([])),
                ),
              );
              if (bindings.length > 0)
                return bindings.map((b) => ({
                  _tag: "person" as const,
                  orgId: owner.orgId,
                  personId: AvalonPersonId.make(b.person_id),
                }));
              return [];
            }
            if (!AuthStandardClientScopes.every((scope) => session.scopes.includes(scope)))
              return [];
            if (!(yield* isPaired(session.sessionId))) return [];
            const ended = yield* signedOut.pipe(
              Effect.map((rows) => rows.length > 0),
              Effect.catch((cause) =>
                Effect.logWarning(
                  "Avalon couldn't read the session; treating it as no person.",
                  toPersistenceSqlError("AvalonIdentity.live")(cause),
                ).pipe(Effect.as(true)),
              ),
            );
            if (ended) return [];
            return [{ _tag: "person" as const, orgId: owner.orgId, personId: owner.personId }];
          },
          // Pure reads via WAL readers; write transactions retain their writer and WAL sees commits at once.
          NodeSqliteClient.readOnly,
        ),
        resolveAgent: Effect.fn("AvalonIdentity.resolveAgent")(function* (scope) {
          const { caller, thread, agent } = yield* activeAgent(scope);
          const turn = yield* repository.runningWakeupOf({ ...thread, caller });
          if (Option.isNone(turn))
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Avalon Flow wake-up is not running.",
            });
          return {
            _tag: "agent",
            caller,
            turnWakeupId: turn.value,
            orgId: thread.orgId,
            agentId: agent.agentId,
            ownerPersonId: agent.ownerPersonId,
            threadId: caller.threadId,
          };
        }),
        admitUpkeep: Effect.fn("AvalonIdentity.admitUpkeep")(function* (scope) {
          const { agent } = yield* activeAgent(scope);
          if (agent.pausedAt !== null)
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Avalon Flow agent is paused.",
            });
        }),
        agentForWakeup: Effect.fn("AvalonIdentity.agentForWakeup")(
          function* (input) {
            const rows = yield* sql<{
              agentId: string;
              threadId: string;
              ownerPersonId: string;
            }>`SELECT w.agent_id AS "agentId", w.thread_id AS "threadId", a.owner_person_id AS "ownerPersonId"
              FROM avalon_wakeups w
              JOIN avalon_agent_threads t ON t.org_id = w.org_id AND t.agent_id = w.agent_id
                AND t.thread_id = w.thread_id AND t.ended_at IS NULL
              JOIN avalon_agents a ON a.org_id = w.org_id AND a.agent_id = w.agent_id AND a.retired_at IS NULL
              WHERE w.org_id = ${input.orgId} AND w.wakeup_id = ${input.wakeupId} AND w.status = 'running'
              ORDER BY w.wakeup_id LIMIT 1`;
            const row = rows[0];
            return row === undefined
              ? Option.none()
              : Option.some<AgentIdentity>({
                  _tag: "agent",
                  orgId: input.orgId,
                  agentId: AvalonAgentId.make(row.agentId),
                  ownerPersonId: AvalonPersonId.make(row.ownerPersonId),
                  threadId: ThreadId.make(row.threadId),
                  wakeupId: input.wakeupId,
                });
          },
          Effect.mapError(toPersistenceSqlError("AvalonIdentity.agentForWakeup")),
        ),
        registerAgentThread: Effect.fn("AvalonIdentity.registerAgentThread")(
          function* (input) {
            const row = yield* repository.registerAgentThread({
              ...input,
              startedAt: DateTime.formatIso(yield* DateTime.now),
              endedAt: null,
            });
            const agent = yield* repository.getAgent(row);
            const lead = Option.exists(agent, (found) => found.role === "lead");
            yield* sql.afterCommit(
              Effect.sync(() => {
                active.add(row.threadId);
                if (lead) leads.add(row.threadId);
              }),
            );
          },
          Effect.uninterruptible,
          sql.withTransaction,
          Effect.catchTags({
            SqlError: (cause) => toPersistenceSqlError("AvalonIdentity.registerAgentThread")(cause),
          }),
        ),
        endAgentThread: Effect.fn("AvalonIdentity.endAgentThread")(
          function* (input) {
            const row = yield* repository.getAgentThread(input);
            if (Option.isNone(row))
              return yield* new AvalonChatError({
                reason: "not_found",
                message: "Avalon Flow record not found.",
              });
            const ended = yield* repository.endAgentThread({
              ...input,
              endedAt: DateTime.formatIso(yield* DateTime.now),
            });
            yield* sql.afterCommit(
              Effect.sync(() => {
                active.delete(input.threadId);
                leads.delete(input.threadId);
              }),
            );
            return ended;
          },
          Effect.uninterruptible,
          sql.withTransaction,
          Effect.catchTags({
            SqlError: (cause) => toPersistenceSqlError("AvalonIdentity.endAgentThread")(cause),
          }),
        ),
        isAgentThread: (threadId) => active.has(threadId),
        isLeadThread: (threadId) => leads.has(threadId),
      });
    }),
  );
}
