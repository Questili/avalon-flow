import {
  AvalonChatError,
  AvalonAgentId,
  AvalonAgentRole,
  AvalonMemberId,
  AvalonMessageId,
  type AvalonAgentIntent,
  type AvalonChat,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonChatId,
} from "@t3tools/contracts/avalonChat";
import * as Schema from "effect/Schema";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlClient from "effect/sql/SqlClient";
import { agentWorkLimits } from "../agentWorkLimits.ts";
import { toPersistenceSqlError, type PersistenceSqlError } from "../../persistence/Errors.ts";
import type { StoredChat } from "../chat/recordChat.ts";
import type { AgentIdentity } from "../chat/AvalonIdentity.ts";
import { FLOOR_GRANT_TTL_MS, noticeIntentAllowed } from "./FloorManager.ts";

const encodeAgents = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(AvalonAgentId)));
const decodeMembers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      agent_id: AvalonAgentId,
      member_id: AvalonMemberId,
      role: AvalonAgentRole,
    }),
  ),
);
const decodeRun = Schema.decodeUnknownEffect(
  Schema.Struct({
    run_id: Schema.String,
    agent_turns: Schema.Int,
    last_speaker: Schema.NullOr(AvalonAgentId),
    state: Schema.Literals(["open", "closed"]),
    opened_by: AvalonMessageId,
    mention_queue: Schema.fromJsonString(Schema.Array(AvalonAgentId)),
    spoken: Schema.fromJsonString(Schema.Array(AvalonAgentId)),
  }),
);
const invalidIntent = new AvalonChatError({
  reason: "invalid_state",
  message: "The intent or grant is invalid for this wake-up.",
});
const refusedReplyRuns = new WeakMap<AvalonChatError, string>();
export const refusedReplyRun = (error: AvalonChatError) => refusedReplyRuns.get(error);
const isAvalonChatError = Schema.is(AvalonChatError);
const NOTICE_LIMIT = 10;
/** Events nobody's message opened a floor for: what the woken lead posts needs no grant. */
const NOTICE_TAGS = [
  "routine",
  "github",
  "deferral.due",
  "watchdog",
  "pulse",
  "action.resolved",
  "resume",
  "record.changed",
  "task.finished",
];
/** For event `e`: a request another lead passed on, which landed as Avalon's own row. */
const passedOn = (sql: SqlClient.SqlClient) =>
  sql.literal(`(json_extract(e.json, '$.origin') IS NOT NULL
    AND json_extract(e.json, '$.provenance._tag') = 'agent'
    AND EXISTS (SELECT 1 FROM avalon_messages pm WHERE pm.org_id = e.org_id
      AND pm.message_id = json_extract(e.json, '$.messageId')
      AND pm.chat_id = json_extract(e.json, '$.chatId') AND pm.author_kind = 'system'))`);
const NOTICE_WINDOW_MS = 3_600_000;
/**
 * For an event row aliased `alias`: work someone gave the lead, whose report or assignment waits
 * on its words. The hourly notice limit never refuses those.
 */
export const owedNotice = (alias: string) => `(${alias}.tag = 'task.finished'
  OR (${alias}.tag = 'record.changed' AND json_extract(${alias}.json, '$.reason') = 'assigned'))`;
const notGranted = new AvalonChatError({
  reason: "floor_not_granted",
  message: "The floor is not granted.",
});
type Scope = { readonly orgId: AvalonOrgId; readonly chatId: AvalonChatId };

/**
 * Who answers first in a chat: the lead the owner chose for it, else the lead who joined first.
 * For a query that names the chat `c`, its member row `m` and the agent `a`.
 */
export const speakerOrder = (sql: SqlClient.SqlClient) =>
  sql`CASE WHEN a.agent_id = c.lead_agent_id THEN 0 ELSE 1 END,
    CASE a.role WHEN 'lead' THEN 0 ELSE 1 END, m.joined_at, m.rowid`;

/** A human-directed message returns null: even catch-up owes no reply or retirement notice. */
export const selectAnswerers = Effect.fn("AvalonFloor.selectAnswerers")(function* <
  T extends { readonly memberId: string },
>(
  sql: SqlClient.SqlClient,
  message: Pick<AvalonMessage, "orgId" | "chatId" | "mentions" | "author" | "replyTo">,
  kind: string,
  defaultAnswerer: boolean,
  agents: ReadonlyArray<T>,
) {
  if (kind === "direct") return agents.slice(0, 1);
  if (message.mentions.length) {
    const named = agents.filter((agent) => message.mentions.some((id) => id === agent.memberId));
    if (named.length || !defaultAnswerer) return named;
    const [person] = yield* sql`SELECT 1 FROM avalon_chat_members
      WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId} AND principal_kind='person'
        AND member_id IN ${sql.in(message.mentions)} LIMIT 1`;
    if (person) return null;
  }
  if (defaultAnswerer && message.replyTo && message.author._tag === "human") {
    const [other] = yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${message.orgId}
      AND chat_id = ${message.chatId} AND message_id = ${message.replyTo}
      AND author_kind = 'human' AND author_person_id <> ${message.author.personId} LIMIT 1`;
    if (other) return null;
  }
  return defaultAnswerer ? agents.slice(0, 1) : [];
});
/** `owed`: a notice post someone waits on, outside the hourly notice limit. */
type Authorization = { readonly runId: string | null; readonly owed?: boolean };
export class AvalonFloor extends Context.Service<
  AvalonFloor,
  {
    /**
     * A person's message opens the chat's floor and grants one reply to each agent that answers
     * it: the leads it mentions, else the chat's lead, plus any agent the message before still
     * owed a reply. Returns those agents.
     */
    readonly open: (
      message: AvalonMessage,
      chat: AvalonChat,
    ) => Effect.Effect<ReadonlyArray<AvalonAgentId>, PersistenceSqlError>;
    /**
     * Grants one reply to each newly added agent on the chat's currently open floor run, opening
     * a new run only if no open run exists (never closing a newer message's open run).
     */
    readonly grantForEdit: (input: {
      readonly message: AvalonMessage;
      readonly agentIds: ReadonlyArray<AvalonAgentId>;
    }) => Effect.Effect<void, PersistenceSqlError>;
    /**
     * Re-arms the agent's unused grant on the open run of each chat `messageIds` are in, so a
     * wake-up that starts after the TTL can still reply once. It never issues a grant.
     * `until` (when the wake-up ends if its run stays silent) replaces the default TTL from now.
     */
    readonly renew: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly messageIds: ReadonlyArray<AvalonMessageId>;
      readonly until?: number;
    }) => Effect.Effect<void, PersistenceSqlError>;
    readonly authorize: (
      identity: AgentIdentity,
      chat: StoredChat,
      intent: AvalonAgentIntent,
      token?: string,
      continuation?: boolean,
    ) => Effect.Effect<Authorization, PersistenceSqlError | AvalonChatError>;
    /**
     * Whether the running wake-up holds only server notices, and requests other leads passed on
     * (`passed_on`, which it may answer): posts then need no floor grant. `owed`: one of them
     * waits on words, a passed-on request, a finished task or an assigned entry.
     */
    readonly noticeOnly: (
      identity: AgentIdentity,
    ) => Effect.Effect<
      false | { readonly kind: "notice" | "passed_on"; readonly owed: boolean },
      PersistenceSqlError
    >;
    /**
     * The read-only checks on a notice post: intent, no grant, and the hourly limit, which an
     * `owed` post skips. `earlier` counts notices the server holds outside `avalon_floor_notices`.
     */
    readonly admitNotice: (
      identity: AgentIdentity,
      input: {
        readonly chatId: AvalonChatId;
        readonly intent: AvalonAgentIntent;
        readonly token?: string | undefined;
        readonly earlier?: number;
        readonly answers?: boolean;
        readonly owed?: boolean;
      },
    ) => Effect.Effect<void, PersistenceSqlError | AvalonChatError>;
    /**
     * A message for one person in their own direct chat with the lead (`AvalonLevelGate.postTo`):
     * a relay, a nudge, a notice. It is never the floor's, so it posts whether the chat is empty,
     * the lead spoke last or a reply is owed there, and it leaves that reply's grant alone. Only
     * the hourly notice limit applies.
     */
    readonly admitToPerson: (
      identity: AgentIdentity,
      chatId: AvalonChatId,
    ) => Effect.Effect<void, PersistenceSqlError | AvalonChatError>;
    readonly recordNotice: (
      identity: AgentIdentity,
      message: AvalonMessage,
    ) => Effect.Effect<void, PersistenceSqlError>;
  }
>()("t3/avalon/floor/AvalonFloor") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const issue = Effect.fn("AvalonFloor.issue")(function* (
    scope: Scope & { readonly runId: string; readonly agentId: AvalonAgentId },
    now: number,
  ) {
    yield* sql`INSERT INTO avalon_floor_grants (org_id, token, run_id, chat_id, agent_id, expires_at)
      SELECT r.org_id, ${SecureRandom.uuidV4Unsafe()}, r.run_id, r.chat_id, a.agent_id, ${now + FLOOR_GRANT_TTL_MS}
      FROM avalon_floor_runs r JOIN avalon_chat_members m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
      JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
      WHERE r.org_id = ${scope.orgId} AND r.chat_id = ${scope.chatId} AND r.run_id = ${scope.runId}
        AND r.state = 'open' AND a.agent_id = ${scope.agentId} AND a.retired_at IS NULL AND m.left_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM avalon_floor_grants g WHERE g.org_id = r.org_id
          AND g.run_id = r.run_id AND g.agent_id = a.agent_id)
      ORDER BY m.member_id LIMIT 1
      ON CONFLICT DO NOTHING RETURNING token`;
  });
  const close = Effect.fn("AvalonFloor.close")(function* (scope: Scope) {
    yield* sql`UPDATE avalon_floor_runs SET state = 'closed' WHERE org_id = ${scope.orgId} AND chat_id = ${scope.chatId} AND state = 'open'`;
    yield* sql`UPDATE avalon_floor_grants SET expires_at = MIN(expires_at, ${yield* Clock.currentTimeMillis})
      WHERE org_id = ${scope.orgId} AND chat_id = ${scope.chatId} AND consumed_at IS NULL`;
  });
  const open = Effect.fn("AvalonFloor.open")(
    function* (message: AvalonMessage, chat: AvalonChat) {
      if (message.author._tag !== "human" || message.status !== "posted") return [];
      const now = yield* Clock.currentTimeMillis;
      // Read before the run closes: a lead asked a moment ago still answers once.
      const owed = yield* sql<{ agentId: string }>`
        SELECT DISTINCT g.agent_id AS "agentId" FROM avalon_floor_grants g
        JOIN avalon_floor_runs r ON r.org_id = g.org_id AND r.run_id = g.run_id
        WHERE g.org_id = ${message.orgId} AND g.chat_id = ${message.chatId}
          AND r.state = 'open' AND g.consumed_at IS NULL ORDER BY g.agent_id`;
      yield* close(message);
      const agents = yield* sql`
      SELECT a.agent_id, m.member_id, a.role FROM avalon_chat_members m
      JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      WHERE m.org_id = ${message.orgId} AND m.chat_id = ${message.chatId}
        AND m.left_at IS NULL AND a.retired_at IS NULL
      ORDER BY ${speakerOrder(sql)}`.pipe(Effect.flatMap(decodeMembers));
      const asked = yield* selectAnswerers(
        sql,
        message,
        chat.kind,
        chat.defaultAnswerer !== false,
        agents.map((agent) => ({ ...agent, memberId: agent.member_id })),
      );
      const speakers = [
        ...new Set([
          ...(asked ?? []).map((agent) => agent.agent_id),
          ...agents
            .map((agent) => agent.agent_id)
            .filter((agentId) => owed.some((row) => row.agentId === agentId)),
        ]),
      ];
      const runId = SecureRandom.uuidV4Unsafe();
      yield* sql`INSERT INTO avalon_floor_runs (org_id, run_id, chat_id, opened_by, mention_queue, state, opened_at)
      VALUES (${message.orgId}, ${runId}, ${message.chatId}, ${message.messageId}, ${yield* encodeAgents(speakers)}, 'open', ${now})
      ON CONFLICT DO NOTHING RETURNING run_id`;
      for (const agentId of speakers) yield* issue({ ...message, runId, agentId }, now);
      return speakers;
    },
    Effect.mapError(toPersistenceSqlError("AvalonFloor.open")),
  );

  const grantForEdit = Effect.fn("AvalonFloor.grantForEdit")(
    function* (input: {
      readonly message: AvalonMessage;
      readonly agentIds: ReadonlyArray<AvalonAgentId>;
    }) {
      const { message, agentIds } = input;
      if (agentIds.length === 0 || message.author._tag !== "human" || message.status !== "posted")
        return;
      const now = yield* Clock.currentTimeMillis;
      const latest = yield* sql`
        SELECT run_id, agent_turns, last_speaker, state, opened_by, mention_queue, spoken
        FROM avalon_floor_runs
        WHERE org_id = ${message.orgId} AND chat_id = ${message.chatId}
        ORDER BY opened_at DESC, rowid DESC LIMIT 1`;
      const existing = latest[0] === undefined ? undefined : yield* decodeRun(latest[0]);
      if (existing === undefined || existing.state !== "open") {
        const runId = SecureRandom.uuidV4Unsafe();
        yield* sql`INSERT INTO avalon_floor_runs (org_id, run_id, chat_id, opened_by, mention_queue, state, opened_at)
          VALUES (${message.orgId}, ${runId}, ${message.chatId}, ${message.messageId}, ${yield* encodeAgents(agentIds)}, 'open', ${now})
          ON CONFLICT DO NOTHING RETURNING run_id`;
        for (const agentId of agentIds) yield* issue({ ...message, runId, agentId }, now);
        return;
      }
      const nextQueue = [...new Set([...existing.mention_queue, ...agentIds])];
      yield* sql`UPDATE avalon_floor_runs SET mention_queue = ${yield* encodeAgents(nextQueue)}
        WHERE org_id = ${message.orgId} AND run_id = ${existing.run_id} AND state = 'open'`;
      const expiresAt = now + FLOOR_GRANT_TTL_MS;
      for (const agentId of agentIds) {
        const renewed = yield* sql`UPDATE avalon_floor_grants
          SET expires_at = MAX(expires_at, ${expiresAt})
          WHERE org_id = ${message.orgId} AND run_id = ${existing.run_id}
            AND agent_id = ${agentId} AND consumed_at IS NULL
          RETURNING token`;
        if (renewed.length > 0) continue;
        yield* sql`INSERT INTO avalon_floor_grants (org_id, token, run_id, chat_id, agent_id, expires_at)
          SELECT r.org_id, ${SecureRandom.uuidV4Unsafe()}, r.run_id, r.chat_id, a.agent_id, ${expiresAt}
          FROM avalon_floor_runs r
          JOIN avalon_chat_members m ON m.org_id = r.org_id AND m.chat_id = r.chat_id
          JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
          WHERE r.org_id = ${message.orgId} AND r.chat_id = ${message.chatId}
            AND r.run_id = ${existing.run_id} AND r.state = 'open'
            AND a.agent_id = ${agentId} AND a.retired_at IS NULL AND m.left_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM avalon_floor_grants g WHERE g.org_id = r.org_id
              AND g.run_id = r.run_id AND g.agent_id = a.agent_id AND g.consumed_at IS NULL)
          ORDER BY m.member_id LIMIT 1
          ON CONFLICT DO NOTHING RETURNING token`;
      }
    },
    Effect.mapError(toPersistenceSqlError("AvalonFloor.grantForEdit")),
  );

  const renew = Effect.fn("AvalonFloor.renew")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly messageIds: ReadonlyArray<AvalonMessageId>;
      readonly until?: number;
    }) {
      if (input.messageIds.length === 0) return;
      const expiresAt = input.until ?? (yield* Clock.currentTimeMillis) + FLOOR_GRANT_TTL_MS;
      // A reply consumes the grant, so it never re-arms; a run a newer message closed is not open.
      yield* sql`UPDATE avalon_floor_grants SET expires_at = MAX(expires_at, ${expiresAt})
      WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND consumed_at IS NULL
        AND run_id IN (SELECT r.run_id FROM avalon_floor_runs r
          WHERE r.org_id = ${input.orgId} AND r.state = 'open'
            AND r.chat_id IN (SELECT m.chat_id FROM avalon_messages m
              WHERE m.org_id = ${input.orgId} AND m.message_id IN ${sql.in(input.messageIds)}))`;
    },
    Effect.mapError(toPersistenceSqlError("AvalonFloor.renew")),
  );

  const noticeOnly = Effect.fn("AvalonFloor.noticeOnly")(
    function* (identity: AgentIdentity) {
      // Notice authority comes from the running wake-up's stored events, never tool input.
      // A request another lead passed on is Avalon's row, which opens no floor: it counts as a
      // notice the woken lead answers.
      const wakeups = yield* sql<{
        notices: number;
        replies: number;
        total: number;
        expected: number;
        passedOn: number;
        owed: number;
        askedReviews: number;
      }>`
      SELECT COUNT(e.event_id) AS total, json_array_length(w.event_ids) AS expected,
        COALESCE(SUM(CASE WHEN e.tag IN ${sql.in(NOTICE_TAGS)} THEN 1 ELSE 0 END), 0) AS notices,
        COALESCE(SUM(CASE WHEN e.tag = 'chat.message' AND ${passedOn(sql)} THEN 1 ELSE 0 END), 0)
          AS "passedOn",
        COALESCE(SUM(CASE WHEN ${sql.literal(owedNotice("e"))} THEN 1 ELSE 0 END), 0) AS owed,
        COALESCE(SUM(CASE WHEN e.tag = 'github' AND json_extract(e.json, '$.askedBy') IS NOT NULL
          THEN 1 ELSE 0 END), 0) AS "askedReviews",
        COALESCE(SUM(CASE WHEN e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
          AND NOT (e.tag = 'chat.message' AND ${passedOn(sql)}) THEN 1 ELSE 0 END), 0) AS replies
      FROM avalon_wakeups w JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id
        AND e.wakeup_id = w.wakeup_id AND e.event_id IN (SELECT value FROM json_each(w.event_ids))
      WHERE w.org_id = ${identity.orgId} AND w.agent_id = ${identity.agentId}
        AND w.thread_id = ${identity.threadId} AND w.status = 'running'
      GROUP BY w.wakeup_id, w.event_ids
      ORDER BY w.started_at, w.wakeup_id`;
      const wakeup = wakeups[0];
      if (
        wakeup === undefined ||
        wakeup.total === 0 ||
        wakeup.expected !== wakeup.total ||
        wakeup.notices + wakeup.passedOn !== wakeup.total ||
        wakeup.replies !== 0
      )
        return false;
      return {
        kind: wakeup.passedOn > 0 ? ("passed_on" as const) : ("notice" as const),
        // A review someone asked for is owed them, so the hourly limit never holds its line back.
        owed: wakeup.passedOn > 0 || wakeup.owed > 0 || wakeup.askedReviews > 0,
      };
    },
    Effect.mapError(toPersistenceSqlError("AvalonFloor.noticeOnly")),
  );

  const withinLimit = Effect.fnUntraced(function* (
    identity: AgentIdentity,
    chatId: AvalonChatId,
    earlier: number,
  ) {
    if (!(yield* agentWorkLimits)) return;
    const now = yield* Clock.currentTimeMillis;
    const recent = yield* sql<{ message_id: string }>`SELECT message_id FROM avalon_floor_notices
      WHERE org_id = ${identity.orgId} AND chat_id = ${chatId} AND agent_id = ${identity.agentId}
        AND posted_at > ${now - NOTICE_WINDOW_MS} ORDER BY posted_at, message_id LIMIT ${NOTICE_LIMIT}`;
    if (recent.length + earlier >= NOTICE_LIMIT)
      return yield* new AvalonChatError({
        reason: "limit",
        message: "Agent notice limit reached.",
      });
  });

  const admitNotice = Effect.fn("AvalonFloor.admitNotice")(
    function* (
      identity: AgentIdentity,
      input: {
        readonly chatId: AvalonChatId;
        readonly intent: AvalonAgentIntent;
        readonly token?: string | undefined;
        readonly earlier?: number;
        readonly answers?: boolean;
        readonly owed?: boolean;
      },
    ): Effect.fn.Return<void, SqlError.SqlError | AvalonChatError> {
      if (
        !(
          noticeIntentAllowed(input.intent) ||
          (input.answers === true && input.intent === "answer")
        ) ||
        input.token !== undefined
      )
        return yield* invalidIntent;
      if (input.owed === true) return;
      yield* withinLimit(identity, input.chatId, input.earlier ?? 0);
    },
    Effect.mapError((error) =>
      isAvalonChatError(error) ? error : toPersistenceSqlError("AvalonFloor.admitNotice")(error),
    ),
  );

  const admitToPerson = Effect.fn("AvalonFloor.admitToPerson")(
    (identity: AgentIdentity, chatId: AvalonChatId) => withinLimit(identity, chatId, 0),
    Effect.mapError((error) =>
      isAvalonChatError(error) ? error : toPersistenceSqlError("AvalonFloor.admitToPerson")(error),
    ),
  );

  const authorize = Effect.fn("AvalonFloor.authorize")(
    function* (
      identity: AgentIdentity,
      chat: StoredChat,
      intent: AvalonAgentIntent,
      token?: string,
      continuation = false,
    ): Effect.fn.Return<
      Authorization,
      SqlError.SqlError | PersistenceSqlError | AvalonChatError | Schema.SchemaError
    > {
      const notice = yield* noticeOnly(identity);
      if (notice !== false) {
        yield* admitNotice(identity, {
          chatId: chat.chatId,
          intent,
          token,
          answers: notice.kind === "passed_on",
          owed: notice.owed || continuation,
        });
        return { runId: null, owed: notice.owed };
      }
      // In a task's discussion chat, a company agent may post an explicit notice (evidence,
      // decision, question) via avalon_chat_post(task) from any turn, subject to the notice cap.
      if (chat.taskRecordId !== null && noticeIntentAllowed(intent) && token === undefined) {
        yield* admitNotice(identity, { chatId: chat.chatId, intent, owed: continuation });
        return { runId: null };
      }
      const now = yield* Clock.currentTimeMillis;
      // A grant lasts the wake-up run: once this wake-up consumed a grant in this chat, its later
      // posts stay authorized even if another agent spoke or a newer person message closed the run.
      const wakeupId =
        identity.wakeupId ??
        (yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId" FROM avalon_wakeups
          WHERE org_id = ${identity.orgId} AND agent_id = ${identity.agentId}
            AND thread_id = ${identity.threadId} AND status = 'running'
          ORDER BY started_at, wakeup_id LIMIT 1`)[0]?.wakeupId ??
        null;
      if (wakeupId !== null && token === undefined) {
        const [held] = yield* sql<{
          runId: string;
        }>`SELECT run_id AS "runId" FROM avalon_floor_grants
          WHERE org_id = ${identity.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${identity.agentId}
            AND consumed_wakeup_id = ${wakeupId}
          ORDER BY consumed_at DESC, token LIMIT 1`;
        if (held !== undefined) return { runId: held.runId };
      }
      const runs = yield* sql`
      SELECT run_id, agent_turns, last_speaker, state, opened_by, mention_queue, spoken FROM avalon_floor_runs
      WHERE org_id = ${identity.orgId} AND chat_id = ${chat.chatId}
      ORDER BY opened_at DESC, rowid DESC LIMIT 1`;
      const run = runs[0] === undefined ? undefined : yield* decodeRun(runs[0]);
      if (run === undefined) return yield* notGranted;
      if (run.state === "closed")
        return yield* new AvalonChatError({
          reason: "floor_closed",
          message: "The floor is closed.",
        });
      const grants = yield* sql<{ token: string }>`SELECT token FROM avalon_floor_grants
      WHERE org_id = ${identity.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${identity.agentId}
        AND run_id = ${run.run_id} AND consumed_at IS NULL AND expires_at > ${now}
        AND (${token ?? null} IS NULL OR token = ${token ?? null})
      ORDER BY expires_at, token LIMIT 1`;
      const grant = grants[0];
      if (grant === undefined) {
        const refusal = new AvalonChatError({
          reason: notGranted.reason,
          message: notGranted.message,
        });
        refusedReplyRuns.set(refusal, run.run_id);
        return yield* refusal;
      }
      const consumed =
        yield* sql`UPDATE avalon_floor_grants SET consumed_at = ${now}, consumed_wakeup_id = ${wakeupId}
      WHERE org_id = ${identity.orgId} AND chat_id = ${chat.chatId} AND agent_id = ${identity.agentId}
        AND run_id = ${run.run_id} AND token = ${grant.token} AND consumed_at IS NULL AND expires_at > ${now}
      RETURNING token`;
      if (consumed.length !== 1) return yield* notGranted;
      yield* sql`UPDATE avalon_floor_runs SET agent_turns = MIN(agent_turns + 1, 6), last_speaker = ${identity.agentId},
      spoken = json_insert(spoken, '$[#]', ${identity.agentId}),
      mention_queue = (SELECT COALESCE(json_group_array(value), '[]') FROM json_each(mention_queue) WHERE value != ${identity.agentId} ORDER BY key)
      WHERE org_id = ${identity.orgId} AND run_id = ${run.run_id}`;
      return { runId: run.run_id };
    },
    Effect.mapError((error) =>
      isAvalonChatError(error) || error._tag === "PersistenceSqlError"
        ? error
        : toPersistenceSqlError("AvalonFloor.authorize")(error),
    ),
  );

  const recordNotice = Effect.fn("AvalonFloor.recordNotice")(
    function* (identity: AgentIdentity, message: AvalonMessage) {
      yield* sql`INSERT INTO avalon_floor_notices (org_id, message_id, chat_id, agent_id, posted_at)
      VALUES (${identity.orgId}, ${message.messageId}, ${message.chatId}, ${identity.agentId}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT DO NOTHING RETURNING message_id`;
    },
    Effect.mapError(toPersistenceSqlError("AvalonFloor.recordNotice")),
  );
  return AvalonFloor.of({
    open,
    grantForEdit,
    renew,
    authorize,
    noticeOnly,
    admitNotice,
    admitToPerson,
    recordNotice,
  });
});
export const layer = Layer.effect(AvalonFloor, make);
