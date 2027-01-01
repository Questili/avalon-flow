// oxlint-disable-next-line effecttsgo/node-builtin-import -- short synchronous hashes for the provider/MCP seam.
import * as NodeCrypto from "node:crypto";
import type { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { AgentFenceRequest } from "@t3tools/shared/AgentScope";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import type { McpThreadInvocationScope } from "../../mcp/McpInvocationContext.ts";
import type {
  ClaudeAgentSdkQueryOptions,
  ClaudeAgentSdkQuerySession,
} from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { OWNER_FORK_THREAD_PREFIX } from "../lead/sessionAudience.ts";
import { claudePromptCache } from "../lead/turn/providers/claudePromptCache.ts";
import { instructionVersion } from "../lead/instructions.ts";
import { sdkCostOf, totalsOf, type SessionUsage } from "./sessionUsage.ts";
import { sha256Hex as hash } from "../shortHash.ts";
import { storedRoster } from "./sessionRoster.ts";
import { recordUse, type CachePart, type CacheUsage } from "./cacheParts.ts";

export const CACHE_LIFETIME_MS = claudePromptCache.lifetimeMs;
const hashJson = (value: unknown) => hash(JSON.stringify(value));

export interface LeadingBlock {
  readonly type: "text";
  readonly text: string;
  readonly cache_control: { readonly type: "ephemeral"; readonly ttl?: "5m" | "1h" };
}

interface ObservedList {
  readonly scope: McpThreadInvocationScope;
  readonly sha: string;
}

interface Observation {
  readonly startedAt: number;
  readonly usage: CacheUsage | undefined;
}

type SessionTotals = SessionUsage & { readonly sessionId: string };

interface Prepared {
  readonly options: ClaudeAgentSdkQueryOptions;
  readonly block: LeadingBlock | undefined;
  readonly seat: CachePart["seat"];
  readonly threadId: ThreadId;
  readonly fence?: AgentFenceRequest | undefined;
  readonly authHash: string;
  readonly configHash: string;
  expiresAt: number;
  model: string;
  replayable: boolean;
  observed: Observation | undefined;
  offeredAt: number | undefined;
  fresh: boolean;
  totals?: SessionTotals;
}

interface Lease extends ObservedList {
  readonly token: string;
  sessionId: string | undefined;
  initializing: boolean;
  readonly ready: Deferred.Deferred<boolean>;
}

interface WarmSession extends ObservedList {
  readonly part: CachePart;
  readonly options: ClaudeAgentSdkQueryOptions;
  readonly block: LeadingBlock;
  readonly fence?: AgentFenceRequest | undefined;
  readonly modelsJson: string;
  readonly configHash: string;
  readonly expiresAt: number;
  readonly totals?: SessionTotals;
}

const configHash = (settings: ServerSettings) => hash(JSON.stringify(settings.providerInstances));

type SlotPart = Pick<CachePart, "orgId" | "agentId" | "seat">;
// One-off work on the short store must not take the place of the chat's own session.
const slot = ({ orgId, agentId, seat }: SlotPart, block: LeadingBlock) =>
  JSON.stringify([orgId, agentId, seat, block.cache_control.ttl ?? null]);

const make = () => {
  const prepared = new Map<ThreadId, Prepared>();
  const lists = new Map<ThreadId, ObservedList & { authHash: string; expiresAt: number }>();
  const sessions = new Map<string, WarmSession>();
  // A copy's own launch, kept from its turn's record until its request counts on the parent part.
  const copies = new Map<
    ThreadId,
    Omit<WarmSession, "part" | "modelsJson" | "totals" | keyof ObservedList> & {
      /** A throwaway launched fresh wrote its own opening, under the tool list it listed. */
      readonly own: { readonly part: CachePart; readonly sha: string } | undefined;
    }
  >();
  const leases = new Map<string, Lease>();

  const prune = (now: number) => {
    const expire = <K>(map: Map<K, { expiresAt: number }>) => {
      for (const [key, value] of map) if (now >= value.expiresAt) map.delete(key);
    };
    expire(prepared);
    expire(lists);
    expire(sessions);
    expire(copies);
  };

  return {
    prune,
    observeQuery: Effect.fn("AvalonCacheSessions.observeQuery")(function* (
      input: Omit<
        Prepared,
        | "authHash"
        | "configHash"
        | "expiresAt"
        | "observed"
        | "offeredAt"
        | "fresh"
        | "model"
        | "replayable"
      >,
      settings: ServerSettings,
      query: ClaudeAgentSdkQuerySession,
    ) {
      const servers = Object.entries(input.options.mcpServers ?? {});
      const server = servers[0]?.[1];
      const auth = server?.type === "http" ? server.headers?.Authorization : undefined;
      if (
        servers.length !== 1 ||
        servers[0]?.[0] !== "t3-code" ||
        server?.type !== "http" ||
        auth === undefined
      )
        return query;
      const now = yield* Clock.currentTimeMillis;
      prune(now);
      const disposable = input.threadId.startsWith(OWNER_FORK_THREAD_PREFIX);
      const entry: Prepared = {
        ...input,
        options: { ...input.options, mcpServers: { "t3-code": { ...server, headers: {} } } },
        authHash: hash(auth),
        configHash: configHash(settings),
        model: input.options.model,
        replayable: !disposable,
        expiresAt: now + CACHE_LIFETIME_MS,
        observed: disposable ? prepared.get(input.threadId)?.observed : undefined,
        offeredAt: undefined,
        fresh: input.options.resume === undefined || disposable,
      };
      prepared.set(input.threadId, entry);
      const invalidate = Effect.sync(() => {
        entry.replayable = false;
        for (const [key, session] of sessions)
          if (session.scope.thread.threadId === entry.threadId) sessions.delete(key);
      });
      return {
        ...query,
        setModel: (model) =>
          (model === entry.model ? Effect.void : invalidate).pipe(
            Effect.andThen(query.setModel(model)),
            Effect.tap(() =>
              Effect.sync(() => {
                entry.model = model;
              }),
            ),
          ),
        // In-place flags cannot safely be reconstructed as the original launch options.
        applyFlagSettings: (flags) =>
          invalidate.pipe(Effect.andThen(query.applyFlagSettings(flags))),
        offer: (message, onQueued) =>
          Clock.currentTimeMillis.pipe(
            Effect.tap((at) =>
              Effect.sync(() => {
                if (disposable && entry.offeredAt !== undefined) return;
                entry.offeredAt = at;
                entry.expiresAt = at + CACHE_LIFETIME_MS;
                if (!disposable) entry.observed = undefined;
                prepared.set(input.threadId, entry);
              }),
            ),
            Effect.andThen(query.offer(message, onQueued)),
          ),
        messages: query.messages.pipe(
          Stream.tap((message) =>
            Effect.sync(() => {
              if (message.type === "result")
                entry.totals = {
                  sessionId: message.session_id,
                  counts: totalsOf(message),
                  cost: sdkCostOf(message.total_cost_usd),
                };
              if (entry.offeredAt === undefined || entry.observed !== undefined) return;
              const usage = claudePromptCache.readCounts(message);
              if (usage === undefined) return;
              entry.observed = {
                startedAt: entry.offeredAt,
                usage: entry.fresh ? usage : undefined,
              };
              entry.fresh = false;
            }),
          ),
        ),
      } satisfies ClaudeAgentSdkQuerySession;
    }),
    observeList: (scope: McpThreadInvocationScope, auth: string, sha: string) =>
      Clock.currentTimeMillis.pipe(
        Effect.map((now) => {
          prune(now);
          lists.set(scope.thread.threadId, {
            scope,
            sha,
            authHash: hash(auth),
            expiresAt: now + CACHE_LIFETIME_MS,
          });
        }),
      ),
    recordTurn: Effect.fn("AvalonCacheSessions.recordTurn")(function* (row: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
      readonly threadId: ThreadId;
      readonly lastRequestAt: number | null;
    }) {
      const entry = prepared.get(row.threadId);
      const partOf = (launch: Prepared, block: LeadingBlock, sha: string) =>
        ({
          orgId: row.orgId,
          agentId: row.agentId,
          seat: launch.seat,
          model: launch.model,
          fingerprint: hashJson([
            row.orgId,
            row.agentId,
            launch.seat,
            sha,
            instructionVersion,
            launch.model,
            "leadingBlock",
            block,
          ]),
        }) satisfies CachePart;
      if (row.threadId.startsWith(OWNER_FORK_THREAD_PREFIX)) {
        const roster = lists.get(row.threadId);
        // The copy opened with its parent's opening: its launch can stand in for the parent's.
        if (
          row.lastRequestAt !== null &&
          entry?.block !== undefined &&
          roster !== undefined &&
          roster.authHash === entry.authHash
        )
          copies.set(row.threadId, {
            own:
              entry.options.resume === undefined
                ? { part: partOf(entry, entry.block, roster.sha), sha: roster.sha }
                : undefined,
            options: entry.options,
            block: entry.block,
            ...(entry.fence === undefined ? {} : { fence: entry.fence }),
            configHash: entry.configHash,
            expiresAt: row.lastRequestAt + CACHE_LIFETIME_MS,
          });
        prepared.delete(row.threadId);
        lists.delete(row.threadId);
        return entry?.observed?.usage?.read;
      }
      const roster = lists.get(row.threadId);
      if (
        row.lastRequestAt === null ||
        entry?.block === undefined ||
        entry.observed === undefined ||
        roster?.authHash !== entry.authHash
      )
        return;
      const observation = entry.observed;
      entry.observed = undefined;
      roster.expiresAt = Math.max(roster.expiresAt, row.lastRequestAt + CACHE_LIFETIME_MS);
      const sql = yield* SqlClient.SqlClient;
      const [lead] = yield* sql<{ modelsJson: string }>`SELECT models_json AS "modelsJson"
        FROM avalon_leads WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId}`;
      if (lead === undefined) return;
      const part = partOf(entry, entry.block, roster.sha);
      yield* recordUse(part, {
        wakeupId: row.wakeupId,
        startedAt: observation.startedAt,
        lastRequestAt: row.lastRequestAt,
        ...(observation.usage === undefined ? {} : { freshUsage: observation.usage }),
      });
      if (!entry.replayable) return;
      sessions.set(slot(part, entry.block), {
        part,
        scope: roster.scope,
        sha: roster.sha,
        options: entry.options,
        block: entry.block,
        ...(entry.fence === undefined ? {} : { fence: entry.fence }),
        modelsJson: lead.modelsJson,
        configHash: entry.configHash,
        ...(entry.totals === undefined ? {} : { totals: entry.totals }),
        expiresAt: row.lastRequestAt + CACHE_LIFETIME_MS,
      });
    }),
    roster: (threadId: ThreadId) => {
      const launch = prepared.get(threadId);
      const list = lists.get(threadId);
      const mcp = launch?.options.mcpServers?.["t3-code"];
      return list?.authHash === launch?.authHash && list !== undefined && mcp?.type === "http"
        ? storedRoster(list.scope, mcp.url, list.sha)
        : undefined;
    },
    current: (part: CachePart, modelsJson: string, settings: ServerSettings) => {
      const own = [...sessions.values()].filter(
        ({ part: { orgId, agentId, seat } }) =>
          orgId === part.orgId && agentId === part.agentId && seat === part.seat,
      );
      const current =
        own.find((one) => one.part.fingerprint === part.fingerprint) ??
        own.find((one) => one.block.cache_control.ttl === "1h") ??
        own[0];
      return current?.modelsJson === modelsJson && current.configHash === configHash(settings)
        ? current
        : undefined;
    },
    keep: (session: WarmSession, at: number) => {
      const key = slot(session.part, session.block);
      if (sessions.get(key) === session)
        sessions.set(key, { ...session, expiresAt: at + CACHE_LIFETIME_MS });
    },
    /**
     * An answered copy read this part's opening, as the same wake on the parent would today. With
     * no template, its launch stands in under the parent's saved roster: the copy's thread ends
     * with its wake, so keep-warm could never lease it. A throwaway launched fresh wrote its own
     * opening instead: that part is kept warm, under the parent's scope and its own tool list.
     */
    recordCopy: Effect.fn("AvalonCacheSessions.recordCopy")(function* (
      part: CachePart,
      turn: {
        readonly wakeupId: AvalonWakeupId;
        readonly startedAt: number;
        readonly lastRequestAt: number;
      },
      copyThread: ThreadId,
      parent: ObservedList | undefined,
    ) {
      const launch = copies.get(copyThread);
      copies.delete(copyThread);
      const own = parent === undefined ? undefined : launch?.own;
      const read = own?.part ?? part;
      yield* recordUse(read, turn);
      const expiresAt = turn.lastRequestAt + CACHE_LIFETIME_MS;
      for (const [key, current] of sessions)
        if (current.part.fingerprint === read.fingerprint) {
          sessions.set(key, { ...current, expiresAt: Math.max(current.expiresAt, expiresAt) });
          return;
        }
      if (launch === undefined || parent === undefined) return;
      const sql = yield* SqlClient.SqlClient;
      const [lead] = yield* sql<{ modelsJson: string }>`SELECT models_json AS "modelsJson"
        FROM avalon_leads WHERE org_id = ${part.orgId} AND agent_id = ${part.agentId}`;
      if (lead !== undefined)
        sessions.set(slot(read, launch.block), {
          options: launch.options,
          block: launch.block,
          ...(launch.fence === undefined ? {} : { fence: launch.fence }),
          configHash: launch.configHash,
          scope: parent.scope,
          sha: own?.sha ?? parent.sha,
          part: read,
          modelsJson: lead.modelsJson,
          expiresAt,
        });
    }),
    lease: (session: ObservedList) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const token = NodeCrypto.randomBytes(32).toString("hex");
          const lease: Lease = {
            token,
            sessionId: undefined,
            initializing: false,
            scope: session.scope,
            sha: session.sha,
            ready: Deferred.makeUnsafe<boolean>(),
          };
          leases.set(token, lease);
          return lease;
        }),
        ({ token }) =>
          Effect.sync(() => {
            leases.delete(token);
          }),
      ),
    lookup: (token: string) => leases.get(token),
  };
};

export class AvalonCacheSessions extends Context.Service<
  AvalonCacheSessions,
  ReturnType<typeof make>
>()("t3/avalon/host/cacheSessions/AvalonCacheSessions") {
  static readonly layer = Layer.sync(AvalonCacheSessions, make);
}

export const cacheSessionsOf = (avalon: AvalonServer["Service"] | undefined) =>
  Option.getOrUndefined(
    Option.flatMap(avalon?.services ?? Option.none(), (services) =>
      Context.getOption(services, AvalonCacheSessions),
    ),
  );

/**
 * A copy's request that went out opened with its parent chat's opening, as the same wake on the
 * parent would today: it counts on the parent's part and keeps that part's template warm as long.
 */
export const recordCopyRequest = Effect.fn("AvalonSessionUpkeep.recordCopyRequest")(function* (
  part: CachePart,
  turn: {
    readonly wakeupId: AvalonWakeupId;
    readonly startedAt: number;
    readonly lastRequestAt: number;
    /** The copy's first measured read; none means no frame came back, so it read nothing. */
    readonly read: number | undefined;
  },
  copyThread: ThreadId,
  parent: ObservedList | undefined,
) {
  if (turn.read === undefined) return;
  const service = Option.getOrUndefined(yield* Effect.serviceOption(AvalonCacheSessions));
  if (service === undefined) yield* recordUse(part, turn);
  else yield* service.recordCopy(part, turn, copyThread, parent);
});

export const recordTurn = Effect.fn("AvalonSessionUpkeep.recordTurn")(
  function* (
    row: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: AvalonWakeupId;
    },
    threadId: ThreadId,
    lastRequestAt: number | null,
  ) {
    const service = Option.getOrUndefined(yield* Effect.serviceOption(AvalonCacheSessions));
    return yield* service?.recordTurn({ ...row, threadId, lastRequestAt }) ?? Effect.undefined;
  },
  Effect.catch(() =>
    Effect.logWarning("Avalon could not record cache-part use").pipe(Effect.as(undefined)),
  ),
);
