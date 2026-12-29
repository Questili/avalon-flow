import { agentWorkLimits } from "../agentWorkLimits.ts";
import { ACTIVE_RUN_STATUSES } from "../../orchestration-v2/ThreadManagementService.ts";
import {
  AvalonEvent,
  AvalonEventId,
  AvalonAgentId,
  AvalonChatId,
  type AvalonMailRuleHoldReason,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  NonNegativeInt,
  TrimmedNonEmptyString,
  STORED_ID,
} from "@t3tools/contracts";
import { AvalonWhyCode } from "../agentReasons/schema.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import {
  PersistenceDecodeError,
  PersistenceSqlError,
  toPersistenceSqlError,
} from "../../persistence/Errors.ts";
import { holdUnstartedRuleEvents } from "../arrivals/ruleLifecycle.ts";
import { linkRuleWake, settleRuleWakes } from "../arrivals/ruleRunStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatRepository, latestOwnTextAtSql } from "../chat/AvalonChatRepository.ts";
import { chatSharedSql, historyFloor } from "../chat/sharing.ts";
import { sendClientMessageId } from "../reply/turnVoice.ts";
import { MINUTE_MS } from "../durations.ts";
import { ownerInChatSql } from "../people/AvalonAccess.ts";
import { fillAskedChats, settleReviews, settleTriage } from "../github/askedFor.ts";
import { sendsElsewhere } from "../github/ghPolicy.ts";
import * as Reach from "./Reach.ts";
import { CHAT_ANSWER_TAGS } from "./Audience.ts";
import { passiveAsk } from "./passiveAsk.ts";
import { iso } from "../dayText.ts";

import { rememberTurn } from "../agentReasons/turnWrites.ts";

const EventJson = Schema.fromJsonString(AvalonEvent);
const encodeEvent = Schema.encodeEffect(EventJson);
const decodeEvent = Schema.decodeEffect(EventJson);
const validateEvent = Schema.decodeEffect(Schema.toType(AvalonEvent));
const decodeOrgId = Schema.decodeEffect(AvalonOrgId);
const decodeWakeupId = Schema.decodeEffect(AvalonWakeupId);
const encodeEventIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));

const ClaimInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  wakeupId: AvalonWakeupId,
  model: TrimmedNonEmptyString,
});
type ClaimInput = typeof ClaimInput.Type;
const ReleaseFields = {
  why: Schema.optional(AvalonWhyCode),
  budgetDeferred: Schema.optional(Schema.Boolean),
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
  eventIds: Schema.optional(Schema.Array(AvalonEventId)),
};
const ReleaseInput = Schema.Union([
  Schema.Struct({
    ...ReleaseFields,
    countAttempt: Schema.Literal(false),
    notBefore: NonNegativeInt,
  }),
  Schema.Struct({
    ...ReleaseFields,
    countAttempt: Schema.Literal(true),
    attemptLimit: Schema.optional(Schema.Literals(["run", "read"])),
    notBefore: Schema.optional(NonNegativeInt),
  }),
]);
const FinishInput = Schema.Struct({
  why: Schema.optional(AvalonWhyCode),
  orgId: AvalonOrgId,
  wakeupId: AvalonWakeupId,
  status: Schema.Literals(["completed", "failed", "interrupted", "timed_out"]),
  ending: Schema.optional(Schema.Literal("skipped")),
  retryInterruptedMessages: Schema.optional(Schema.Boolean),
  /**
   * A failure whose cause the server knows and is waiting out (`AvalonHostCare`): a start that showed
   * nothing goes back to the queue until then without spending an attempt, so nothing is lost.
   */
  holdUntil: Schema.optional(NonNegativeInt),
  /** Stopped for certain after it ignored a stop: what it held fails here, never tried again. */
  final: Schema.optional(Schema.Boolean),
});

const SteerInput = Schema.Struct({
  n: Schema.optional(NonNegativeInt),
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  wakeupId: AvalonWakeupId,
});

/**
 * An event's lane, the chat a wake-up answers (asking chat, else the owner chat). Other chats'
 * deferrals, GitHub triggers, approved drafts and bills get their own lanes:
 * nothing else mixes in. A teammate's own check-in takes their chat's lane. Never NULL: an event no
 * branch names is a lane of its own.
 */
const LANE_OF = `COALESCE(CASE WHEN e.tag = 'bills.read' THEN 'bills:' || e.event_id
  WHEN e.tag = 'github' AND json_extract(e.json, '$.trigger.key') IS NOT NULL
  THEN 'github:' || json_extract(e.json, '$.trigger.key')
  WHEN e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.approved') IS NOT NULL
  THEN 'approved:' || json_extract(e.json, '$.subject.questionId')
  WHEN e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type') = 'ask'
  THEN json_extract(e.json, '$.chatId')
  WHEN e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
  THEN json_extract(e.json, '$.chatId')
  WHEN e.tag IN ('record.changed', 'task.finished')
    AND json_extract(e.json, '$.chatId') IS NOT NULL
  THEN json_extract(e.json, '$.chatId')
  WHEN e.tag = 'pulse' AND json_extract(e.json, '$.rule') IS NOT NULL
  THEN 'mail-rule:' || e.event_id
  WHEN e.tag = 'pulse' AND json_extract(e.json, '$.checkIn') IS NOT NULL
    AND json_extract(e.json, '$.chatId') IS NOT NULL
  THEN json_extract(e.json, '$.chatId')
  WHEN e.tag = 'pulse' AND json_extract(e.json, '$.chatId') IS NOT NULL
  THEN 'told:' || json_extract(e.json, '$.chatId') || ':' || COALESCE(json_extract(e.json, '$.factKeys[0]'), '')
  WHEN e.tag = 'deferral.due' AND json_extract(e.json, '$.origin.chatId') IS NOT NULL
  THEN 'origin:' || json_extract(e.json, '$.origin.agentId') || ':' || json_extract(e.json, '$.origin.chatId')
    || ':' || COALESCE(json_extract(e.json, '$.origin.personId'), '')
  ELSE l.owner_chat_id END, 'event:' || e.event_id)`;

/**
 * Event `e` is a scheduled brief, whose turn ends as Avalon's page (`AvalonReplyBridge`): it
 * never shares a turn with someone's message, so its reply is the page and nothing else.
 */
const CHECK_IN_PAGE = `(e.tag = 'pulse'
  AND json_extract(e.json, '$.checkIn.scheduleId') IN ('checkin-morning', 'checkin-weekly', 'checkin-evening'))`;

/** Event `alias` is a person's own message, tap or reaction, not passed on and not background. */
const personAsked = (
  alias: string,
) => `(${alias}.tag IN ('chat.message', 'widget.action', 'chat.reaction')
  AND json_extract(${alias}.json, '$.provenance._tag') = 'human'
  AND json_extract(${alias}.json, '$.origin') IS NULL)`;

type AgentKey = { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId };
const teammateChatSql = (sql: SqlClient.SqlClient, input: AgentKey, chat: Statement.Fragment) => {
  const reader = sql`m.org_id = ${input.orgId} AND m.chat_id = ${chat}
    AND m.principal_kind = 'person' AND m.left_at IS NULL`;
  return sql`(EXISTS (SELECT 1 FROM avalon_chat_members m WHERE ${reader})
    AND NOT EXISTS (SELECT 1 FROM avalon_chat_members m WHERE ${reader}
      AND ${ownerInChatSql(sql, input.orgId, chat, sql`m.person_id`)}))`;
};

/**
 * Someone waits on event `alias`: they wrote, tapped or reacted, or it is a task they asked for,
 * whose run is already going. Anything else is background work.
 */
const waitedOn = (alias: string) =>
  `COALESCE(${personAsked(alias)} OR ${alias}.tag = 'task.finished', 0)`;

/** The chat a turn on event `e` of lead `l` answers in. Built on use: `Audience` imports this file's importers. */
const answerChatOf =
  () => `COALESCE(CASE WHEN e.tag IN (${CHAT_ANSWER_TAGS.map((tag) => `'${tag}'`).join(", ")})
  THEN json_extract(e.json, '$.chatId') END, l.owner_chat_id)`;

/** Who asked by event `e`: its stored message (a tap's own tap row) or the server's reaction. */
const STORED_AUTHOR = `LEFT JOIN avalon_messages m ON m.org_id = e.org_id
  AND e.tag IN ('chat.message', 'widget.action') AND m.message_id = json_extract(e.json, '$.messageId')
  AND m.chat_id = json_extract(e.json, '$.chatId') AND m.author_kind = 'human'
  AND (m.kind = 'widget_action') = (e.tag = 'widget.action')`;
const AUTHOR_OF = `COALESCE(m.author_person_id,
  CASE WHEN e.tag = 'chat.reaction' THEN json_extract(e.json, '$.provenance.personId') END)`;

/**
 * The row aliased `lead` has a turn going on its thread (a queued or active run, or an
 * unfinished provider turn) that no wake-up may claim into yet: the run T3 started for a finished
 * task is the one exception, and waits for the wake-up that takes it over. A provider turn a crash
 * left unfinished under an ended run is never closed, but its session is: then nothing is going.
 */
const leadThreadBusy = (sql: SqlClient.SqlClient, lead: string) => {
  const thread = sql.literal(`${lead}.thread_id`);
  return sql`(EXISTS (SELECT 1 FROM orchestration_v2_projection_runs r
        WHERE r.thread_id = ${thread} AND r.status IN ${sql.in(["queued", ...ACTIVE_RUN_STATUSES])})
      OR EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_turns t
        JOIN orchestration_v2_projection_provider_threads p
          ON p.provider_thread_id = t.provider_thread_id
        JOIN orchestration_v2_projection_provider_sessions s
          ON s.provider_session_id = p.provider_session_id
        WHERE t.thread_id = ${thread} AND t.completed_at IS NULL
          AND s.status NOT IN ('stopped', 'error')))
    AND NOT EXISTS (SELECT 1 FROM avalon_events f WHERE f.org_id = ${sql.literal(`${lead}.org_id`)}
      AND f.agent_id = ${sql.literal(`${lead}.agent_id`)} AND f.tag = 'task.finished'
      AND f.state = 'queued' AND json_extract(f.json, '$.threadId') = ${thread})`;
};

/**
 * How many turns someone waits on one agent may run at once, each in a chat of its own. Above 1,
 * one background turn may run besides them, so it never takes a person's place. Each turn is a
 * provider process: see docs/avalon/specs/lead.md for the memory this was sized by.
 */
export const AvalonTurnOverlap = Context.Reference<number>("avalon/lead/AvalonTurnOverlap", {
  defaultValue: () => 4,
});

/**
 * Whether one more turn of the agent may start: `person` for one somebody waits on, `background`
 * for the rest, and the chats where none may, since a turn or its leftover run still goes there.
 * Turns share no words across chats: events, thread, folder and audience are each turn's own.
 */
export const turnRoomSql = (
  sql: SqlClient.SqlClient,
  { orgId, agentId }: AgentKey,
  maxActive: number,
) => {
  const running = sql`FROM avalon_wakeups w WHERE w.org_id = ${orgId} AND w.agent_id = ${agentId}
    AND w.status = 'running'`;
  const waited = sql`EXISTS (SELECT 1 FROM avalon_events y WHERE y.org_id = w.org_id
    AND y.wakeup_id = w.wakeup_id AND ${sql.literal(waitedOn("y"))})`;
  const alone = sql`NOT EXISTS (SELECT 1 ${running})`;
  return {
    person: maxActive <= 1 ? alone : sql`(SELECT COUNT(*) ${running} AND ${waited}) < ${maxActive}`,
    background: maxActive <= 1 ? alone : sql`NOT EXISTS (SELECT 1 ${running} AND NOT ${waited})`,
    busyChats: sql`SELECT COALESCE(w.reply_chat_id, '') ${running}
      UNION SELECT COALESCE(x.chat_id, l.owner_chat_id) FROM avalon_agent_threads x
      JOIN avalon_leads l ON l.org_id = x.org_id AND l.agent_id = x.agent_id
      WHERE x.org_id = ${orgId} AND x.agent_id = ${agentId} AND x.ended_at IS NULL
        AND ${leadThreadBusy(sql, "x")}`,
  };
};
const OWNER_BURST_MS = 300;
const CONVERSATION_QUIET_MS = 10 * MINUTE_MS;
const OWNER_WINDOW_MS = 2_000;

const decodeClaimInput = Schema.decodeEffect(ClaimInput);
const decodeSteerInput = Schema.decodeEffect(SteerInput);
const decodeReleaseInput = Schema.decodeEffect(ReleaseInput);
const decodeFinishInput = Schema.decodeEffect(FinishInput);

type EnqueueOptions = {
  readonly refusal?: string;
  readonly notBefore?: number;
  readonly checkInPause?: {
    readonly until: number;
    readonly dayEndsAt?: number;
    /** From here on it no longer goes by itself: the next check-in takes what it held. */
    readonly overAt?: number;
  };
};

export class AvalonEventQueueConflict extends Schema.TaggedError<AvalonEventQueueConflict>()(
  "AvalonEventQueueConflict",
  { orgId: AvalonOrgId, eventId: AvalonEventId },
) {}
export class AvalonEventQueueUnknownEvent extends Schema.TaggedError<AvalonEventQueueUnknownEvent>()(
  "AvalonEventQueueUnknownEvent",
  { orgId: AvalonOrgId, eventId: AvalonEventId },
) {}
export class AvalonEventQueueUnknownAgent extends Schema.TaggedError<AvalonEventQueueUnknownAgent>()(
  "AvalonEventQueueUnknownAgent",
  { orgId: AvalonOrgId, agentId: AvalonAgentId },
) {}
export class AvalonEventQueueRetiredAgent extends Schema.TaggedError<AvalonEventQueueRetiredAgent>()(
  "AvalonEventQueueRetiredAgent",
  { orgId: AvalonOrgId, agentId: AvalonAgentId },
) {}
const isRetiredAgent = Schema.is(AvalonEventQueueRetiredAgent);
export class AvalonEventQueueWakeupConflict extends Schema.TaggedError<AvalonEventQueueWakeupConflict>()(
  "AvalonEventQueueWakeupConflict",
  { orgId: AvalonOrgId, wakeupId: AvalonWakeupId },
) {}
export class AvalonEventQueueBusy extends Schema.TaggedError<AvalonEventQueueBusy>()(
  "AvalonEventQueueBusy",
  { orgId: AvalonOrgId, agentId: AvalonAgentId },
) {}
const isUnknownAgent = Schema.is(AvalonEventQueueUnknownAgent);
const isWakeupConflict = Schema.is(AvalonEventQueueWakeupConflict);
const isConflict = Schema.is(AvalonEventQueueConflict);
const isUnknownEvent = Schema.is(AvalonEventQueueUnknownEvent);
const isBusy = Schema.is(AvalonEventQueueBusy);

function toQueuePersistenceError(operation: string) {
  return (cause: unknown) =>
    Schema.isSchemaError(cause)
      ? PersistenceDecodeError.fromSchemaError(operation, cause)
      : toPersistenceSqlError(operation)(cause);
}
class NoClaimableEvents extends Schema.TaggedError<NoClaimableEvents>()("NoClaimableEvents", {}) {}
/** Ready work whose head no claim takes: passed over for this claim, so what waits behind it runs. */
class HeadUnclaimable extends Schema.TaggedError<HeadUnclaimable>()("HeadUnclaimable", {
  eventId: Schema.NullOr(Schema.String),
}) {}
/** Another of the agent's turns holds this one back; a finish or new work ends the wait. */
class TurnWaits extends Schema.TaggedError<TurnWaits>()("TurnWaits", {}) {}

export class AvalonEventQueue extends Context.Service<
  AvalonEventQueue,
  {
    /** `notBefore` holds a new event until then (a loose check-in's minute); a duplicate keeps its own. */
    readonly enqueue: (
      event: AvalonEvent,
      options?: EnqueueOptions,
    ) => Effect.Effect<
      { readonly event: AvalonEvent; readonly duplicate: boolean },
      | PersistenceSqlError
      | PersistenceDecodeError
      | AvalonEventQueueConflict
      | AvalonEventQueueUnknownEvent
      | AvalonEventQueueUnknownAgent
      | AvalonEventQueueRetiredAgent
    >;
    readonly reconsiderBudget: (orgId: AvalonOrgId) => Effect.Effect<void, PersistenceSqlError>;
    /** Wakes the runner to look again, such as after an agent is resumed. */
    readonly retryFailedChatRequest: (input: {
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly eventId: AvalonEventId;
      readonly wakeupId: AvalonWakeupId;
    }) => Effect.Effect<boolean, PersistenceSqlError>;
    readonly nudge: (orgId: AvalonOrgId) => Effect.Effect<void>;
    /**
     * Failed events whose stored form no claim or steer could read, by agent, until `hold` ties
     * them to the trouble that tells someone. Stored, so a restart in between loses none.
     */
    readonly unreadable: (orgId: AvalonOrgId) => Effect.Effect<
      ReadonlyArray<{
        readonly agentId: AvalonAgentId;
        readonly events: ReadonlyArray<{ readonly eventId: AvalonEventId; readonly tag: string }>;
      }>,
      PersistenceSqlError
    >;
    readonly changes: (orgId: AvalonOrgId) => Effect.Effect<Effect.Effect<void>>;
    /** Ends when work is queued for an org no one awaits `changes` of yet: a brand-new company. */
    readonly unwatched: Effect.Effect<Effect.Effect<void>>;
    /** Every lead with queued events, earliest first; a lead is claimable once `readyAt` passes. */
    readonly readyLeads: (
      orgId: AvalonOrgId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly agentId: AvalonAgentId; readonly readyAt: number }>,
      PersistenceSqlError | PersistenceDecodeError
    >;
    readonly expireAgent: (
      orgId: AvalonOrgId,
      agentId: AvalonAgentId,
    ) => Effect.Effect<
      void,
      PersistenceSqlError | PersistenceDecodeError | AvalonEventQueueUnknownAgent
    >;
    /**
     * The one place that decides a turn may start. `beside` is asked, with whose limit pays, only
     * when the turn would run beside another of the agent's. The runner owns wake-up finalization.
     */
    readonly claim: (
      input: ClaimInput,
      beside?: (asker: "owner" | "teammate") => Effect.Effect<boolean>,
      /** Run once work is first found to wait for the budget's say, so its line can tell. */
      heldBack?: Effect.Effect<void>,
    ) => Effect.Effect<
      ReadonlyArray<AvalonEvent & { readonly priority: "P0" | "P1" | "P2" | "P3" }>,
      | PersistenceSqlError
      | PersistenceDecodeError
      | AvalonEventQueueBusy
      | AvalonEventQueueWakeupConflict
    >;
    /**
     * Claims queued human messages, card taps and soft reactions in a running wake-up's lane into that
     * wake-up, unchanged, so the runner can steer them into its live session.
     */
    readonly steer: (
      input: typeof SteerInput.Type,
    ) => Effect.Effect<
      ReadonlyArray<AvalonEvent & { readonly priority: "P0" | "P1" | "P2" | "P3" }>,
      PersistenceSqlError | PersistenceDecodeError
    >;
    readonly release: (
      input: typeof ReleaseInput.Type,
    ) => Effect.Effect<
      { readonly released: number; readonly failedEventIds: ReadonlyArray<AvalonEventId> },
      PersistenceSqlError | PersistenceDecodeError
    >;
    /**
     * A failed wake-up's events retry only when it showed nothing. Of the rest, `stranded`
     * had no reply (the chat is owed a notice) and `replied` were already answered; `retried`
     * counts requeued events, `retryInMs` the longest wait before one runs again, and
     * `failedEventIds` those that used their last try. `heldEventIds` are those `holdUntil` kept.
     */
    readonly finish: (input: typeof FinishInput.Type) => Effect.Effect<
      {
        readonly failedEventIds: ReadonlyArray<AvalonEventId>;
        readonly heldEventIds?: ReadonlyArray<AvalonEventId>;
        readonly stranded: number;
        readonly replied: number;
        readonly retried: number;
        readonly retryInMs: number;
      },
      PersistenceSqlError | PersistenceDecodeError
    >;
    readonly hold: (
      orgId: AvalonOrgId,
      agentId: AvalonAgentId,
      troubleId: string,
      eventIds: ReadonlyArray<AvalonEventId>,
    ) => Effect.Effect<ReadonlyArray<AvalonEventId>, PersistenceSqlError | PersistenceDecodeError>;
    /**
     * Runs these events now: held ones at once, and ones that used their last try with their tries
     * back (a person's Try again). Claimed or done ones are left alone. Returns how many moved.
     */
    readonly wake: (
      orgId: AvalonOrgId,
      eventIds: ReadonlyArray<AvalonEventId>,
    ) => Effect.Effect<number, PersistenceSqlError | PersistenceDecodeError>;
    /**
     * A person's Stop on a turn a trouble holds (`finish` with `holdUntil`): what that wake-up
     * handed back to wait never runs, and its trouble lets go of it. Returns how many.
     */
    readonly dropHeld: (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
    ) => Effect.Effect<number, PersistenceSqlError | PersistenceDecodeError>;
    // LEAD-5 startup recovery calls this only after confirming the provider run stopped.
    readonly requeueUnfinished: (
      orgId: AvalonOrgId,
      wakeupId: AvalonWakeupId,
    ) => Effect.Effect<number, PersistenceSqlError | PersistenceDecodeError>;
  }
>()("t3/avalon/lead/AvalonEventQueue") {}

// Whether running wake-up `w` posted, carded or wrote anything; every subquery stays in its org.
const DID_VISIBLE_WORK = `(
  EXISTS (SELECT 1 FROM avalon_messages m WHERE m.org_id = w.org_id
    AND m.posting_wakeup_id = w.wakeup_id)
  OR EXISTS (SELECT 1 FROM avalon_lead_tool_calls c WHERE c.org_id = w.org_id
    AND c.wakeup_id = w.wakeup_id AND c.call_key != 'end'))`;

// A skip carries the last answer ordinal to retain (-1 for silence) on the events it covers.
// It is not a tool write, a posted reply, or evidence of a non-repeatable action.
const terminalReply = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, wakeupId: AvalonWakeupId) =>
  sql`(EXISTS (SELECT 1 FROM avalon_events r WHERE r.org_id = ${orgId}
    AND r.wakeup_id = ${wakeupId} AND json_extract(r.json, '$._reply.skip') IS NOT NULL)
    OR EXISTS (SELECT 1 FROM avalon_lead_tool_calls c WHERE c.org_id = ${orgId}
      AND c.wakeup_id = ${wakeupId} AND c.call_key GLOB ${`${sendClientMessageId(wakeupId)}:*`}))`;

export const hasTerminalReplyReceipt = Effect.fnUntraced(function* ({ orgId, wakeupId }: Wake) {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql`SELECT 1 WHERE ${terminalReply(sql, orgId, wakeupId)}`).length > 0;
});

// The bridge supplies the confirmed steer numbers when it records the ending. With no
// transcript, only a saved answer, refusal or skip can establish delivery.
export const returnUnheard = (sql: SqlClient.SqlClient, wake: Wake, heard: number[] = []) =>
  sql`UPDATE avalon_events SET state = CASE WHEN tag = 'chat.message' AND NOT EXISTS (
      SELECT 1 FROM avalon_messages m WHERE m.org_id = avalon_events.org_id
        AND m.message_id = json_extract(avalon_events.json, '$.messageId') AND m.status = 'posted'
    ) THEN 'expired' ELSE 'queued' END, wakeup_id = NULL, not_before = NULL,
      json = json_set(json_remove(json, '$._orgPaused', '$._reply'), '$._retryAlone', 1)
    WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'
      AND json_extract(json, '$._reply.steer') NOT IN ${sql.in([-1, ...heard])}
      AND replied_at IS NULL AND json_extract(json, '$._reply.refusal') IS NULL
      AND json_extract(json, '$._reply.skip') IS NULL AND json_extract(json, '$._personStopped') IS NOT 1`;

// What `alias` (a run's task or item) belongs to turn `w`: its own run, or one it adopted since.
const ofTurn = (alias: string, startedAt: string) => `(${alias}.run_id = w.run_id
  OR ${startedAt} >= strftime('%Y-%m-%dT%H:%M:%fZ', w.started_at / 1000.0, 'unixepoch'))`;
// Whether turn `w` changed something on a connected service (or may have: no clear answer came),
// saved a record, or started a worker. A research helper only reads.
const ACTED = `(
  EXISTS (SELECT 1 FROM avalon_operations o WHERE o.org_id = w.org_id
    AND o.via = 'turn:' || w.wakeup_id AND o.mark != 'read' AND o.status IN ('ok', 'error'))
  OR EXISTS (SELECT 1 FROM avalon_engine_changes c WHERE c.org_id = w.org_id
    AND c.via = 'turn:' || w.wakeup_id)
  OR EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents s WHERE s.thread_id = w.thread_id
    AND s.origin = 'app_owned' AND ${ofTurn("s", "s.started_at")}
    AND NOT EXISTS (SELECT 1 FROM avalon_helpers h WHERE h.child_thread_id = s.child_thread_id)))`;

type Wake = { readonly orgId: AvalonOrgId; readonly wakeupId: AvalonWakeupId };
/**
 * Whether a turn did something running it again would do twice. What it held is then never put back
 * to run by itself, whatever cut it off: it ends, and the chat hears it stopped partway.
 */
export const actedAlready = Effect.fn("AvalonEventQueue.actedAlready")(function* (wake: Wake) {
  const sql = yield* SqlClient.SqlClient;
  const [turn] = yield* sql<{ acted: number }>`SELECT ${sql.literal(ACTED)} AS acted
    FROM avalon_wakeups w WHERE w.org_id = ${wake.orgId} AND w.wakeup_id = ${wake.wakeupId}`;
  if (turn === undefined || turn.acted === 1) return turn !== undefined;
  const commands = yield* sql<{ command: string | null }>`SELECT
      json_extract(i.payload_json, '$.input') AS command
    FROM avalon_wakeups w JOIN orchestration_v2_projection_turn_items i ON i.thread_id = w.thread_id
    WHERE w.org_id = ${wake.orgId} AND w.wakeup_id = ${wake.wakeupId}
      AND i.type = 'command_execution' AND ${sql.literal(
        ofTurn("i", "COALESCE(json_extract(i.payload_json, '$.startedAt'), i.updated_at)"),
      )}`;
  return commands.some(({ command }) => command !== null && sendsElsewhere(command));
});

export const didVisibleWork = Effect.fn("AvalonEventQueue.didVisibleWork")(function* (wake: Wake) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_wakeups w
    WHERE w.org_id = ${wake.orgId} AND w.wakeup_id = ${wake.wakeupId}
      AND ${sql.literal(DID_VISIBLE_WORK)}
    ORDER BY w.wakeup_id LIMIT 1`;
  return rows.length > 0 || (yield* actedAlready(wake));
});

/**
 * Marks a running wake-up that did nothing visible aborted, so `finish` hands its events to a fresh
 * one: once per event and `mark`, and only `when`. False when it stays as it is.
 */
const requeueOnce = Effect.fn("AvalonEventQueue.requeueOnce")(function* (
  wake: Wake,
  mark: "_audienceMoved" | "_gaveWay",
  when: Statement.Fragment,
) {
  const sql = yield* SqlClient.SqlClient;
  const path = `$.${mark}`;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const fits = yield* sql`SELECT 1 FROM avalon_wakeups w WHERE w.org_id = ${wake.orgId}
        AND w.wakeup_id = ${wake.wakeupId} AND ${when}`;
      if (fits.length === 0 || (yield* didVisibleWork(wake))) return false;
      const now = yield* Clock.currentTimeMillis;
      const marked = yield* sql`UPDATE avalon_wakeups AS w SET aborted_at = ${now}
        WHERE w.org_id = ${wake.orgId} AND w.wakeup_id = ${wake.wakeupId} AND w.status = 'running'
          AND w.aborted_at IS NULL
          AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id
            AND e.wakeup_id = w.wakeup_id AND e.state = 'claimed')
          AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id
            AND e.wakeup_id = w.wakeup_id AND e.state = 'claimed'
            AND json_extract(e.json, ${path}) IS 1)
        RETURNING wakeup_id`;
      if (marked.length === 0) return false;
      yield* sql`UPDATE avalon_events SET json = json_set(json, ${path}, 1)
        WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'`;
      return true;
    }),
  );
});

/**
 * A reply refused because someone joined (`AUDIENCE_MOVED`) goes to a fresh wake-up for the chat as
 * it now stands. False when the caller must tell the chat instead.
 */
export const requeueForAudience = Effect.fn("AvalonEventQueue.requeueForAudience")(function* (
  wake: Wake,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* requeueOnce(wake, "_audienceMoved", sql`TRUE`);
});

/** Background work steps aside for someone who wrote in its chat and can't be steered into it. */
export const giveWay = Effect.fn("AvalonEventQueue.giveWay")(function* (wake: Wake) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  return yield* requeueOnce(
    wake,
    "_gaveWay",
    sql`w.settled_at IS NULL AND NOT ${terminalReply(sql, wake.orgId, wake.wakeupId)}
      AND NOT EXISTS (SELECT 1 FROM avalon_events y WHERE y.org_id = w.org_id
        AND y.wakeup_id = w.wakeup_id AND ${sql.literal(waitedOn("y"))})
      AND EXISTS (SELECT 1 FROM avalon_events q WHERE q.org_id = w.org_id AND q.agent_id = w.agent_id
        AND q.state = 'queued' AND ${sql.literal(personAsked("q"))}
        AND (q.not_before IS NULL OR q.not_before <= ${now})
        AND json_extract(q.json, '$.chatId') = w.reply_chat_id)`,
  );
});

/**
 * On human edit: expire/abort removed agents (`retainedAgentIds`), abort+requeue unacted
 * retained wake-ups, and return already-acted running wake-ups to steer.
 */
export const handleEditedMessageWakeups = Effect.fn("AvalonEventQueue.handleEditedMessageWakeups")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly messageId: AvalonMessageId;
    readonly retainedAgentIds?: ReadonlySet<AvalonAgentId> | undefined;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const cancelledAgents = new Set<AvalonAgentId>();
    if (input.retainedAgentIds !== undefined) {
      const queued = yield* sql<{ eventId: string; agentId: AvalonAgentId }>`
        SELECT event_id AS "eventId", agent_id AS "agentId"
        FROM avalon_events
        WHERE org_id = ${input.orgId} AND state = 'queued' AND tag = 'chat.message'
          AND json_extract(json, '$.chatId') = ${input.chatId}
          AND json_extract(json, '$.messageId') = ${input.messageId}`;
      const removedEventIds = queued
        .filter((row) => !input.retainedAgentIds!.has(row.agentId))
        .map((row) => {
          cancelledAgents.add(row.agentId);
          return row.eventId;
        });
      if (removedEventIds.length > 0) {
        yield* sql`UPDATE avalon_events
          SET state = 'expired', json = json_set(json, '$._messageEditedRemoved', 1)
          WHERE org_id = ${input.orgId} AND state = 'queued'
            AND event_id IN ${sql.in(removedEventIds)}`;
      }
    }
    const running = yield* sql<{ wakeupId: AvalonWakeupId; agentId: AvalonAgentId }>`
      SELECT DISTINCT w.wakeup_id AS "wakeupId", w.agent_id AS "agentId"
      FROM avalon_wakeups w
      JOIN avalon_events e ON e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
      WHERE w.org_id = ${input.orgId} AND w.status = 'running' AND w.settled_at IS NULL
        AND e.state = 'claimed' AND e.replied_at IS NULL AND e.tag = 'chat.message'
        AND json_extract(e.json, '$.chatId') = ${input.chatId}
        AND json_extract(e.json, '$.messageId') = ${input.messageId}
      ORDER BY w.started_at, w.wakeup_id`;
    const aborted: Array<AvalonWakeupId> = [];
    const steer: Array<AvalonWakeupId> = [];
    for (const { wakeupId, agentId } of running) {
      const wake = { orgId: input.orgId, wakeupId };
      const visible = yield* didVisibleWork(wake);
      const removed = input.retainedAgentIds !== undefined && !input.retainedAgentIds.has(agentId);
      if (removed) {
        yield* sql`UPDATE avalon_events
          SET state = 'expired', json = json_set(json, '$._messageEditedRemoved', 1)
          WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
            AND (NOT ${visible} OR json_extract(json, '$._reply.steer') IS NOT NULL)
            AND tag = 'chat.message'
            AND json_extract(json, '$.chatId') = ${input.chatId}
            AND json_extract(json, '$.messageId') = ${input.messageId}`;
        cancelledAgents.add(agentId);
      }
      if (visible) {
        if (!(yield* hasTerminalReplyReceipt(wake))) steer.push(wakeupId);
        continue;
      }
      const marked = yield* sql`UPDATE avalon_wakeups
        SET aborted_at = ${now}
        WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId}
          AND status = 'running' AND aborted_at IS NULL AND settled_at IS NULL
        RETURNING wakeup_id`;
      if (marked.length > 0) {
        if (!removed) {
          yield* sql`UPDATE avalon_events
            SET json = json_set(json_remove(json, '$._reply'), '$._messageEdited', 1)
            WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
              AND tag = 'chat.message'
              AND json_extract(json, '$.chatId') = ${input.chatId}
              AND json_extract(json, '$.messageId') = ${input.messageId}`;
        }
        aborted.push(wakeupId);
      }
    }
    return { aborted, steer, cancelledAgents: [...cancelledAgents] };
  },
);

/**
 * When a human deletes a message: cancel queued wake-up events for it, abort any running wake-up
 * holding it that has not yet done visible work or committed side effects (leaving other messages
 * in the same batch intact to requeue), and return already-acted running wake-ups to steer.
 */
export const handleDeletedMessageWakeups = Effect.fn(
  "AvalonEventQueue.handleDeletedMessageWakeups",
)(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly messageId: AvalonMessageId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const expiredQueued = yield* sql<{ agentId: AvalonAgentId }>`
    UPDATE avalon_events
    SET state = 'expired', json = json_set(json, '$._messageDeleted', 1)
    WHERE org_id = ${input.orgId} AND state = 'queued' AND tag = 'chat.message'
      AND json_extract(json, '$.chatId') = ${input.chatId}
      AND json_extract(json, '$.messageId') = ${input.messageId}
    RETURNING agent_id AS "agentId"`;
  const running = yield* sql<{ wakeupId: AvalonWakeupId }>`
    SELECT DISTINCT w.wakeup_id AS "wakeupId"
    FROM avalon_wakeups w
    JOIN avalon_events e ON e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
    WHERE w.org_id = ${input.orgId} AND w.status = 'running' AND w.settled_at IS NULL
      AND e.state = 'claimed' AND e.replied_at IS NULL AND e.tag = 'chat.message'
      AND json_extract(e.json, '$.chatId') = ${input.chatId}
      AND json_extract(e.json, '$.messageId') = ${input.messageId}
    ORDER BY w.started_at, w.wakeup_id`;
  const aborted: Array<AvalonWakeupId> = [];
  const steer: Array<AvalonWakeupId> = [];
  for (const { wakeupId } of running) {
    const wake = { orgId: input.orgId, wakeupId };
    const visible = yield* didVisibleWork(wake);
    yield* sql`UPDATE avalon_events
      SET state = 'expired', json = json_set(json, '$._messageDeleted', 1)
      WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
          AND (NOT ${visible} OR json_extract(json, '$._reply.steer') IS NOT NULL)
        AND tag = 'chat.message'
        AND json_extract(json, '$.chatId') = ${input.chatId}
        AND json_extract(json, '$.messageId') = ${input.messageId}`;
    if (visible) {
      if (!(yield* hasTerminalReplyReceipt(wake))) steer.push(wakeupId);
      continue;
    }
    const marked = yield* sql`UPDATE avalon_wakeups
      SET aborted_at = ${now}
      WHERE org_id = ${input.orgId} AND wakeup_id = ${wakeupId}
        AND status = 'running' AND aborted_at IS NULL AND settled_at IS NULL
      RETURNING wakeup_id`;
    if (marked.length > 0) aborted.push(wakeupId);
  }
  return {
    aborted,
    steer,
    cancelledQueued: expiredQueued.length,
    cancelledAgents: [...new Set(expiredQueued.map((row) => row.agentId))],
  };
});

const personStopExists = (
  sql: SqlClient.SqlClient,
  wake: { readonly orgId: AvalonOrgId; readonly wakeupId: AvalonWakeupId },
) => sql`EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = ${wake.orgId}
  AND e.wakeup_id = ${wake.wakeupId} AND e.state = 'done'
  AND json_extract(e.json, '$._personStopped') = 1)`;

export const wasPersonStopped = Effect.fn("AvalonEventQueue.wasPersonStopped")(function* (wake: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ stopped: number }>`SELECT ${personStopExists(sql, wake)} AS stopped`;
  return row?.stopped === 1;
});

/**
 * In the step that tells the chat a join lost this wake-up's reply: its unreplied asks there are
 * over, so neither a failed run, its retry nor a restart answers or tells them again.
 */
export const endLostToJoin = Effect.fn("AvalonEventQueue.endLostToJoin")(function* (wake: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly chatId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_events SET state = 'done'
    WHERE org_id = ${wake.orgId} AND wakeup_id = ${wake.wakeupId} AND state = 'claimed'
      AND replied_at IS NULL AND json_extract(json, '$.chatId') = ${wake.chatId}`;
});

/**
 * A failed start that showed nothing retries soon, so the owner's "trying again" is true, and
 * once more a quarter of an hour on, so a provider down for minutes doesn't lose the request.
 */
export const FIRST_RETRY_MS = 15_000;
const LATER_RETRY_MS = 60_000;
export const LAST_RETRY_MS = 900_000;
const RUN_ATTEMPTS = 4;
/** Failed starts retried within a minute or so; the next waits `LAST_RETRY_MS`. */
export const QUICK_TRIES = 2;

/** `held_by` of an unreadable event no trouble holds yet. */
const UNTOLD = "unreadable";
/** Event `alias` was once set aside because its stored form couldn't be read. */
export const unreadableEvent = (alias: string) => `(CASE WHEN json_valid(${alias}.json)
  THEN json_extract(${alias}.json, '$._unreadable') END IS NOT NULL)`;

/**
 * Every passed route to this agent whose wake-up expired, for any reason, settles as stale, and
 * the teammate is told once in the chat they asked it in. Claim and revoke both call it in their
 * own transaction, and the notice id is the event's, so together they still tell once.
 */
export const tellStaleRoutes = Effect.fn("AvalonEventQueue.tellStaleRoutes")(function* (
  deps: {
    readonly repo: Option.Option<AvalonChatRepository["Service"]>;
    readonly hub: Option.Option<AvalonChatHub["Service"]>;
  },
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
) {
  const sql = yield* SqlClient.SqlClient;
  const told = yield* sql<{ eventId: string; messageId: string }>`UPDATE avalon_handoffs
    SET route_state = 'stale'
    WHERE org_id = ${orgId} AND to_agent_id = ${agentId} AND route_state = 'passed'
      AND EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = avalon_handoffs.org_id
        AND e.event_id = avalon_handoffs.event_id AND e.state = 'expired')
    RETURNING event_id AS "eventId", message_id AS "messageId"`;
  if (Option.isNone(deps.repo)) return;
  for (const row of told.toSorted((a, b) => (a.eventId < b.eventId ? -1 : 1))) {
    const [where] = yield* sql<{ chatId: string; name: string | null }>`SELECT
        m.chat_id AS "chatId", l.name FROM avalon_messages m
      LEFT JOIN avalon_leads l ON l.org_id = m.org_id AND l.agent_id = ${agentId}
      WHERE m.org_id = ${orgId} AND m.message_id = ${row.messageId}`;
    if (where === undefined) continue;
    const notice = yield* deps.repo.value
      .insertMessage({
        orgId,
        chatId: AvalonChatId.make(where.chatId),
        // Fixed words about their own request, said where they asked it.
        audience: "chat",
        messageId: AvalonMessageId.make(`${STORED_ID.forwardStale}${row.eventId}`),
        author: { _tag: "system" },
        kind: "system",
        body: `The request passed on to ${where.name ?? "that agent"} was cancelled, so ${where.name ?? "that agent"} won't answer it.`,
        intent: null,
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        clientMessageId: null,
        createdAt: DateTime.formatIso(yield* DateTime.now),
        editedAt: null,
      })
      .pipe(
        // The route is already stale, so no later claim tells them; at least say who wasn't told.
        Effect.tapError((error) =>
          Effect.logWarning(
            "Avalon couldn't tell a teammate their passed-on request was cancelled",
            {
              orgId,
              agentId,
              eventId: row.eventId,
              chatId: where.chatId,
              reason: error._tag,
            },
          ),
        ),
        Effect.option,
      );
    if (Option.isSome(notice) && Option.isSome(deps.hub))
      yield* sql.afterCommit(
        deps.hub.value.publish({ type: "message.posted", orgId, message: notice.value }),
      );
  }
});

export const settleEndedEvents = Effect.fn("AvalonEventQueue.settleEnded")(function* (
  deps: {
    readonly repo: Option.Option<AvalonChatRepository["Service"]>;
    readonly hub: Option.Option<AvalonChatHub["Service"]>;
  },
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<string>,
  holdReason?: AvalonMailRuleHoldReason,
) {
  if (eventIds.length === 0) return;
  if (holdReason !== undefined)
    yield* holdUnstartedRuleEvents(orgId, eventIds, holdReason, yield* Clock.currentTimeMillis);
  yield* settleReviews(deps, orgId, eventIds);
  yield* settleTriage(deps, orgId, eventIds);
  yield* settleRuleWakes(orgId, eventIds);
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const maxActive = yield* AvalonTurnOverlap;
  const repo = yield* Effect.serviceOption(AvalonChatRepository);
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  // A mail rule's run starting or ending shows in Settings; a caller's context has only the no-op.
  const refresh = yield* AvalonRefreshObserver;
  const settled = (
    orgId: AvalonOrgId,
    eventIds: ReadonlyArray<string>,
    holdReason?: AvalonMailRuleHoldReason,
  ) =>
    settleEndedEvents({ repo, hub }, orgId, eventIds, holdReason).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
    );
  const laneOf = sql.literal(LANE_OF);
  const answerChat = sql.literal(answerChatOf());
  const retryAlone = sql.literal("json_extract(e.json, '$._retryAlone') IS 1");
  const storedAuthor = sql.literal(STORED_AUTHOR);
  const authorOf = sql.literal(AUTHOR_OF);
  const canRetry = sql`EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = e.org_id
      AND a.agent_id = e.agent_id AND a.retired_at IS NULL)
    AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT json_extract(e.json, '$.provenance.personId') AS person_id,
          json_extract(e.json, '$.chatId') AS chat_id
        WHERE json_extract(e.json, '$.provenance._tag') = 'human'
        UNION ALL
        SELECT json_extract(e.json, '$.origin.personId'), json_extract(e.json, '$.origin.chatId')
        UNION ALL
        SELECT json_extract(e.json, '$.askedBy'), NULL WHERE e.tag = 'github'
        UNION ALL
        SELECT m.author_person_id, m.chat_id FROM avalon_messages m WHERE m.org_id = e.org_id
          AND e.tag IN ('chat.message', 'widget.action') AND m.author_kind = 'human'
          AND m.message_id = json_extract(e.json, '$.messageId')
        UNION ALL
        SELECT cm.person_id, cm.chat_id FROM avalon_chat_members cm JOIN avalon_chats c
          ON c.org_id = cm.org_id AND c.chat_id = cm.chat_id AND c.kind = 'direct'
        WHERE cm.org_id = e.org_id AND cm.chat_id = json_extract(e.json, '$.chatId')
          AND cm.principal_kind = 'person'
      ) request
      WHERE request.person_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM avalon_people p WHERE p.org_id = e.org_id
          AND p.person_id = request.person_id AND p.removed_at IS NULL
          AND (request.chat_id IS NULL OR EXISTS (
            SELECT 1 FROM avalon_chat_members cm WHERE cm.org_id = p.org_id
              AND cm.chat_id = request.chat_id AND cm.principal_kind = 'person'
              AND cm.person_id = p.person_id AND cm.left_at IS NULL
          ))
      )
    )
    AND NOT (
      e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
      AND EXISTS (
        SELECT 1 FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        WHERE m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
          AND ${sql.literal(chatSharedSql("c"))}
          AND m.seq < COALESCE(${historyFloor(sql, sql`e.org_id`, sql`m.chat_id`)}, 0)
      )
    )`;
  /**
   * Fails events whose stored form can't be read, so one never holds up the rest. One that is
   * still unreadable after someone asked to try it again is let go.
   */
  const setAside = Effect.fn("AvalonEventQueue.setAside")(function* (
    orgId: AvalonOrgId,
    eventIds: ReadonlyArray<string>,
  ) {
    if (eventIds.length === 0) return;
    const again = sql.literal(unreadableEvent("e"));
    yield* sql`UPDATE avalon_events AS e SET attempts = attempts + 1, wakeup_id = NULL,
        state = CASE WHEN ${again} THEN 'expired' ELSE 'failed' END,
        held_by = CASE WHEN ${again} THEN held_by ELSE ${UNTOLD} END,
        json = CASE WHEN json_valid(json) THEN json_set(json, '$._unreadable', 1)
          ELSE json_object('_unreadable', json) END
      WHERE org_id = ${orgId} AND event_id IN ${sql.in(eventIds)}`;
    yield* settled(orgId, eventIds);
    yield* Effect.logError("Avalon set aside events it can't read", { orgId, eventIds });
    yield* sql.afterCommit(notify(orgId));
  });
  /** The rows a claim or steer just took, decoded one by one; the unreadable are set aside. */
  const readRows = Effect.fn("AvalonEventQueue.readRows")(function* (
    orgId: AvalonOrgId,
    rows: ReadonlyArray<{
      readonly json: string;
      readonly priority: "P0" | "P1" | "P2" | "P3";
      readonly event_id: string;
    }>,
  ) {
    const events: Array<AvalonEvent & { readonly priority: "P0" | "P1" | "P2" | "P3" }> = [];
    const bad: Array<string> = [];
    for (const row of rows) {
      const event = yield* decodeEvent(row.json).pipe(Effect.option);
      if (Option.isSome(event)) events.push({ ...event.value, priority: row.priority });
      else bad.push(row.event_id);
    }
    yield* setAside(orgId, bad);
    return events;
  });
  const expireStaleHolds = (orgId: AvalonOrgId, agentId: AvalonAgentId) =>
    sql`UPDATE avalon_events AS e SET state = 'expired'
      WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId}
        AND e.state = 'queued' AND e.held_by IS NOT NULL AND NOT (${canRetry})`;
  /**
   * A person's own words take the owner's place (P0) only while their sender is owner level now,
   * still in the chat as the member who sent them, with the agent there too; otherwise a
   * teammate's (P2). Set as they arrive and again before every claim, so a level changed while
   * they wait counts. A read that fails gives every such message the teammate's place.
   */
  const placeBySender = (orgId: AvalonOrgId, agentId: AvalonAgentId, eventId?: AvalonEventId) => {
    const which = sql`e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.state = 'queued'
      AND ${sql.literal(personAsked("e"))} AND e.priority IN ('P0', 'P2')
      ${eventId === undefined ? sql`` : sql`AND e.event_id = ${eventId}`}`;
    const chat = sql`json_extract(e.json, '$.chatId')`;
    const sender = sql`json_extract(e.json, '$.provenance.personId')`;
    const place = sql`CASE WHEN ${ownerInChatSql(sql, sql`e.org_id`, chat, sender)}
        AND EXISTS (SELECT 1 FROM avalon_chat_members s WHERE s.org_id = e.org_id
          AND s.chat_id = ${chat} AND s.member_id = json_extract(e.json, '$.provenance.memberId')
          AND s.person_id = ${sender} AND s.left_at IS NULL)
        AND EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = e.org_id
          AND a.agent_id = e.agent_id AND a.retired_at IS NULL)
        AND EXISTS (SELECT 1 FROM avalon_chat_members g WHERE g.org_id = e.org_id
          AND g.chat_id = ${chat} AND g.principal_kind = 'agent' AND g.agent_id = e.agent_id
          AND g.left_at IS NULL)
      THEN 'P0' ELSE 'P2' END`;
    // Only rows whose place changes are written.
    return sql`UPDATE avalon_events AS e SET priority = ${place}
      WHERE ${which} AND e.priority <> ${place}`.pipe(
      Effect.catch(
        () =>
          sql`UPDATE avalon_events AS e SET priority = 'P2' WHERE ${which} AND e.priority <> 'P2'`,
      ),
    );
  };
  const organizations = new Map<AvalonOrgId, { changed: Deferred.Deferred<void> }>();

  const organization = (orgId: AvalonOrgId) => {
    const existing = organizations.get(orgId);
    if (existing !== undefined) return existing;
    const entry = { changed: Deferred.makeUnsafe<void>() };
    organizations.set(orgId, entry);
    return entry;
  };

  let unwatchedWork = Deferred.makeUnsafe<void>();
  const notify = Effect.fn("AvalonEventQueue.notify")(function* (orgId: AvalonOrgId) {
    const entry = organizations.get(orgId);
    if (entry === undefined) {
      const signal = unwatchedWork;
      unwatchedWork = Deferred.makeUnsafe<void>();
      return yield* Deferred.succeed(signal, undefined);
    }
    const changed = entry.changed;
    entry.changed = Deferred.makeUnsafe<void>();
    yield* Deferred.succeed(changed, undefined);
  });

  const retryFailedChatRequest = Effect.fn("AvalonEventQueue.retryFailedChatRequest")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly eventId: AvalonEventId;
      readonly wakeupId: AvalonWakeupId;
    }) {
      const { orgId, chatId, eventId, wakeupId } = input;
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* sql`UPDATE avalon_events AS e
        SET state = 'queued', wakeup_id = NULL, not_before = NULL, queued_at = ${now},
          held_by = NULL, budget_deferred = 0, attempts = MAX(attempts, ${RUN_ATTEMPTS}),
          json = json_set(json, '$._retryAlone', 1)
        WHERE e.org_id = ${orgId} AND e.event_id = ${eventId} AND e.why_wakeup_id = ${wakeupId}
          AND e.tag = 'chat.message' AND e.state = 'failed' AND e.replied_at IS NULL
          AND json_extract(e.json, '$.chatId') = ${chatId}
          AND ${canRetry}
          AND EXISTS (SELECT 1 FROM avalon_chat_members a WHERE a.org_id = e.org_id
            AND a.chat_id = ${chatId} AND a.principal_kind = 'agent' AND a.agent_id = e.agent_id
            AND a.left_at IS NULL)
        RETURNING event_id`;
      if (rows.length === 0) return false;
      yield* sql.afterCommit(notify(orgId));
      return true;
    },
    Effect.mapError(toPersistenceSqlError("AvalonEventQueue.retryFailedChatRequest")),
  );

  const enqueue = Effect.fn("AvalonEventQueue.enqueue")(
    function* (input: AvalonEvent, options?: EnqueueOptions) {
      yield* validateEvent(input);
      if (
        input._tag === "github" &&
        input.dedupeKey !== null &&
        input.dedupeKey !== input.deliveryId
      ) {
        return yield* new AvalonEventQueueConflict({ orgId: input.orgId, eventId: input.eventId });
      }
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          const agents = yield* sql<{
            retired_at: string | null;
          }>`SELECT a.retired_at FROM avalon_leads l
            JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
            WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}`;
          if (agents.length === 0)
            return yield* new AvalonEventQueueUnknownAgent({
              orgId: input.orgId,
              agentId: input.agentId,
            });
          if (agents[0]?.retired_at !== null)
            return yield* new AvalonEventQueueRetiredAgent({
              orgId: input.orgId,
              agentId: input.agentId,
            });
          const event = input._tag === "github" ? { ...input, dedupeKey: input.deliveryId } : input;
          let priority: "P0" | "P1" | "P2" | "P3" = "P2";
          switch (event._tag) {
            case "deferral.due":
            case "action.resolved":
            case "task.finished":
              priority = "P1";
              break;
            case "routine":
              if (event.routine === "owner_check") priority = "P3";
              break;
            // Bills read in the background wait for anyone's message to that agent.
            case "bills.read":
            case "watchdog":
              priority = "P3";
              break;
            case "chat.message":
            case "widget.action":
            case "chat.reaction":
              // The owner's request, passed on by another lead: it waits its turn as a due
              // reminder does, and never jumps the budget as the owner's own message would.
              if (event._tag === "chat.message" && event.origin !== undefined) priority = "P1";
              // Anyone else's own words wait as a teammate's; `placeBySender` gives the owner's place.
              break;
          }
          const json = yield* encodeEvent(event);
          const now = yield* Clock.currentTimeMillis;
          const inserted = yield* sql`
      INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, dedupe_key, received_at, queued_at, not_before, state)
      VALUES (${event.eventId}, ${event.orgId}, ${event.agentId}, ${event._tag}, ${priority},
        ${
          options?.refusal !== undefined
            ? sql`json_set(${json}, '$._admissionRefusal', ${options.refusal})`
            : options?.checkInPause === undefined
              ? json
              : sql`json_set(${json}, '$._checkInPause', json_object(
                'until', ${options.checkInPause.until}, 'dayEndsAt', ${options.checkInPause.dayEndsAt ?? null},
                'overAt', ${options.checkInPause.overAt ?? null}))`
        },
        ${event.dedupeKey}, ${DateTime.toEpochMillis(event.receivedAt)}, ${now},
        ${options?.notBefore !== undefined && options.notBefore > now ? options.notBefore : null},
        ${options?.refusal === undefined ? "queued" : "expired"})
      ON CONFLICT DO NOTHING
      RETURNING event_id
    `;
          if (inserted.length > 0) {
            if (options?.refusal !== undefined) return { event, duplicate: false };
            yield* placeBySender(event.orgId, event.agentId, event.eventId);
            // A new message brings forward a failed start still backing off in this chat.
            if (
              (event._tag === "chat.message" || event._tag === "widget.action") &&
              event.provenance._tag === "human"
            )
              yield* sql`UPDATE avalon_events AS e SET not_before = NULL
                WHERE org_id = ${event.orgId} AND agent_id = ${event.agentId} AND state = 'queued'
                  AND (attempts > 0 OR ${retryAlone}) AND budget_deferred = 0 AND not_before > ${now}
                  AND tag IN ('chat.message', 'widget.action', 'chat.reaction')
                  AND json_extract(json, '$.chatId') = ${event.chatId}`;
            if (!(
              event._tag === "deferral.due" &&
              event.subject.type === "ask" &&
              (event.subject.receipt === true ||
                event.subject.ending === "withdrawn" ||
                event.subject.ending === "replaced")
            ))
              yield* sql.afterCommit(notify(event.orgId));
            return { event, duplicate: false };
          }
          const rows = yield* sql<{ json: string }>`SELECT json FROM avalon_events
        WHERE org_id = ${event.orgId} AND (event_id = ${event.eventId}
          OR (dedupe_key IS NOT NULL AND dedupe_key = ${event.dedupeKey}))
        ORDER BY event_id`;
          let stored: AvalonEvent | undefined;
          for (const row of rows) {
            const candidate = yield* decodeEvent(row.json);
            if (
              candidate.eventId === event.eventId
                ? (yield* encodeEvent(candidate)) !== json
                : candidate.agentId !== event.agentId || candidate._tag !== event._tag
            ) {
              return yield* new AvalonEventQueueConflict({
                orgId: event.orgId,
                eventId: event.eventId,
              });
            }
            stored = candidate;
          }
          if (stored === undefined) {
            return yield* new AvalonEventQueueUnknownEvent({
              orgId: event.orgId,
              eventId: event.eventId,
            });
          }
          return { event: stored, duplicate: true };
        }),
      );
    },
    Effect.mapError((cause) =>
      isConflict(cause) || isUnknownEvent(cause) || isUnknownAgent(cause) || isRetiredAgent(cause)
        ? cause
        : toQueuePersistenceError("AvalonEventQueue.enqueue")(cause),
    ),
    Effect.uninterruptible,
  );

  const movedAccount = (event: string) => {
    const e = sql.literal(event);
    return sql`${e}.held_by IS NOT NULL AND ${e}.budget_deferred = 0 AND EXISTS (
      SELECT 1 FROM avalon_trouble_agents ta
      JOIN avalon_troubles t ON t.org_id = ta.org_id AND t.trouble_id = ta.trouble_id AND t.cause <> 'space'
      JOIN avalon_leads l ON l.org_id = ta.org_id AND l.agent_id = ta.agent_id
      WHERE ta.org_id = ${e}.org_id AND ta.trouble_id = ${e}.held_by AND ta.agent_id = ${e}.agent_id
        AND ta.instance_id IS NOT NULL
        AND COALESCE(json_extract(l.models_json, '$.instanceId'), json_extract(l.models_json, '$.provider')) <> ta.instance_id
    )`;
  };

  // `not_before` also moves for quiet hours and retries. The original conversation cap does not.
  const dueEvents = (
    input: Pick<ClaimInput, "orgId" | "agentId">,
    now: number,
    { limited, includeRelease }: { readonly limited: boolean; readonly includeRelease: boolean },
  ) => {
    const original = sql`CASE WHEN ${movedAccount("e")} THEN e.queued_at
      WHEN ${limited ? 1 : 0} = 0 AND e.budget_deferred = 1 THEN e.queued_at
      ELSE COALESCE(e.not_before, e.queued_at) END`;
    const until = sql`json_extract(e.json, '$._checkInPause.until')`;
    const dayEnd = sql`COALESCE(json_extract(e.json, '$._checkInPause.dayEndsAt'), ${Number.MAX_SAFE_INTEGER})`;
    const quietAt = (since: string | Statement.Fragment) => {
      const last = latestOwnTextAtSql(
        sql,
        // A teammate's own check-in waits on their own chat, the company's on the owner's.
        {
          orgId: sql`e.org_id`,
          chatId: sql`COALESCE(json_extract(e.json, '$.origin.chatId'), l.owner_chat_id)`,
          personId: sql`COALESCE(json_extract(e.json, '$.origin.personId'), a.owner_person_id)`,
        },
        since,
        iso(now),
      );
      return sql`SELECT quiet_at FROM (
        SELECT MIN(${until}, CAST(ROUND(unixepoch((${last}), 'subsec') * 1000) AS INTEGER)
          + ${CONVERSATION_QUIET_MS}) AS quiet_at
      ) WHERE quiet_at <= ${dayEnd}`;
    };
    return sql`
      SELECT e.*, CASE WHEN ${original} <= ${now} AND e.tag = 'pulse' AND ${until} > ${now}
        THEN COALESCE((${quietAt(iso(now - CONVERSATION_QUIET_MS))}), ${original})
        ELSE ${original} END AS due_at,
        ${
          includeRelease
            ? sql`CASE WHEN ${original} <= ${now} AND e.tag = 'pulse' AND ${until} > ${original}
                THEN MAX(${original}, COALESCE((${quietAt(sql`strftime(
                  '%Y-%m-%dT%H:%M:%fZ', (${original} - ${CONVERSATION_QUIET_MS}) / 1000.0, 'unixepoch'
                )`)}), ${original}))
                ELSE ${original} END AS released_at,`
            : sql``
        }
        ${laneOf} AS lane, ${answerChat} AS chat
      FROM avalon_events e
      JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
      JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
        AND a.retired_at IS NULL AND a.paused_at IS NULL
      WHERE e.org_id = ${input.orgId} AND e.agent_id = ${input.agentId} AND e.state = 'queued'
        AND COALESCE(json_extract(e.json, '$._checkInPause.overAt') > ${now}, 1)`;
  };

  /**
   * The queued events, each with whether a turn on it may start now (`open`). Background work in a
   * chat where someone waits goes with their message or after it, never ahead of it.
   */
  const openEvents = (
    input: Pick<ClaimInput, "orgId" | "agentId">,
    now: number,
    {
      passed,
      ...due
    }: {
      readonly limited: boolean;
      readonly includeRelease: boolean;
      readonly passed: ReadonlyArray<string>;
    },
  ) => {
    const room = turnRoomSql(sql, input, maxActive);
    return sql`SELECT s.*, s.chat NOT IN (${room.busyChats})
        AND CASE WHEN s.waited OR s.with_person THEN ${room.person}
          ELSE NOT s.person_here AND ${room.background} END AS open
      FROM (
        SELECT e.*, ${sql.literal(waitedOn("e"))} AS waited,
          MAX(${sql.literal(waitedOn("e"))} AND e.due_at <= ${now}) OVER (PARTITION BY e.lane) AS with_person,
          MAX(${sql.literal(waitedOn("e"))} AND e.due_at <= ${now}) OVER (PARTITION BY e.chat) AS person_here
        FROM (${dueEvents(input, now, due)}) e
        ${passed.length === 0 ? sql`` : sql`WHERE e.event_id NOT IN ${sql.in(passed)}`}
      ) s`;
  };

  const readiness = Effect.fn("AvalonEventQueue.readiness")(function* (
    input: Pick<ClaimInput, "orgId" | "agentId">,
    now: number,
    passed: ReadonlyArray<string> = [],
  ) {
    const limited = yield* agentWorkLimits;
    const [window] = yield* sql<{
      first_at: number | null;
      last_at: number | null;
      urgent_at: number | null;
      deferred_at: number | null;
      waits: number | null;
    }>`
      SELECT
        MAX(due_at <= ${now} AND NOT open) AS waits,
        MIN(CASE WHEN open AND due_at <= ${now} THEN queued_at END) AS first_at,
        MAX(CASE WHEN open AND due_at <= ${now} THEN queued_at END) AS last_at,
        -- A finished task's run is already going, and a person is waiting on what they wrote:
        -- neither waits out the batch window. A person's place in the budget stays their priority.
        MIN(CASE WHEN (priority = 'P0' OR tag = 'task.finished'
            OR (tag IN ('chat.message', 'widget.action')
              AND json_extract(json, '$.provenance._tag') = 'human'))
          AND open AND due_at <= ${now} THEN queued_at END) AS urgent_at,
        MIN(CASE WHEN due_at > ${now} THEN due_at END) AS deferred_at
      FROM (${openEvents(input, now, { limited, includeRelease: false, passed })}) e WHERE NOT ${sql.literal(passiveAsk("e"))}
    `;
    const readyAt =
      window?.first_at != null && window.last_at !== null
        ? Math.min(
            window.last_at + 20_000,
            window.first_at + 120_000,
            window.urgent_at === null
              ? Infinity
              : Math.min(window.urgent_at + OWNER_WINDOW_MS, window.last_at + OWNER_BURST_MS),
          )
        : Infinity;
    return {
      readyAt,
      next: Math.min(readyAt, window?.deferred_at ?? Infinity),
      /** Due work another of the agent's turns, or a run left on its thread, holds back. */
      waits: window?.waits === 1,
    };
  });

  /**
   * A teammate's request Avalon passed on (`routeCard.forward`) starts only while they may still
   * message the agent (`Reach`) and their own message still stands; otherwise it expires. One that expired
   * for any reason is told once, in the chat they asked it in.
   */
  const expireStaleRoutes = Effect.fn("AvalonEventQueue.expireStaleRoutes")(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
  ) {
    const queued = yield* sql<{ eventId: string; personId: string; live: number | null }>`SELECT
        e.event_id AS "eventId", json_extract(e.json, '$.origin.personId') AS "personId",
        (SELECT 1 FROM avalon_messages o WHERE o.org_id = c.org_id
          AND o.message_id = json_extract(c.origin_json, '$.messageId')
          AND o.chat_id = json_extract(c.origin_json, '$.chatId') AND o.status = 'posted') AS live
      FROM avalon_events e
      JOIN avalon_messages c ON c.org_id = e.org_id
        AND c.message_id = json_extract(e.json, '$.messageId') AND c.origin_json IS NOT NULL
      WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.state = 'queued'
        AND e.tag = 'chat.message' AND json_extract(e.json, '$.origin.personId') IS NOT NULL
      ORDER BY e.event_id`;
    for (const row of queued) {
      const personId = AvalonPersonId.make(row.personId);
      if (
        row.live !== 1 ||
        !(yield* Reach.reaches(orgId, Reach.person(personId), Reach.agent(agentId)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        yield* sql`UPDATE avalon_events SET state = 'expired'
          WHERE org_id = ${orgId} AND event_id = ${row.eventId} AND state = 'queued'`;
    }
    yield* tellStaleRoutes({ repo, hub }, orgId, agentId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  });

  const claimableEvents = (
    input: Pick<ClaimInput, "orgId" | "agentId">,
    now: number,
    limited: boolean,
    passed: ReadonlyArray<string> = [],
    only: "events" | "head" = "events",
  ) => sql`
      WITH eligible AS (
        SELECT e.event_id, e.priority, e.received_at, e.lane,
          ${sql.literal(passiveAsk("e"))} AS passive,
          ${retryAlone} AS solo, ${sql.literal(CHECK_IN_PAGE)} AS page,
          e.tag IN ('chat.message', 'widget.action', 'chat.reaction') AS asked,
          -- What someone asked to be done now. Beside a check-in or a mail digest it would read
          -- outside text first, and then wait for a tap instead of reaching the person it is for.
          (e.tag = 'deferral.due' AND json_extract(e.json, '$.subject.type') IS 'deferral') AS timed,
          ${sql.literal(personAsked("e"))} AS person_asked,
          e.waited, MAX(e.queued_at, e.released_at) AS due
        FROM (${openEvents(input, now, { limited, includeRelease: true, passed })}) e
        WHERE e.due_at <= ${now} AND e.open
      ), ranked AS (
        -- A person's priority applies against background work and to budget admission.
        -- Among people it breaks ties at the same arrival time.
        SELECT *, CASE WHEN person_asked THEN MIN(priority) FILTER (WHERE person_asked) OVER ()
          ELSE priority END AS turn_priority FROM eligible
      ), first AS (
        SELECT event_id, lane, solo, timed FROM ranked WHERE NOT passive
        ORDER BY waited DESC, turn_priority, received_at, priority, event_id LIMIT 1
      ), selected AS (
        SELECT e.* FROM ranked e JOIN first f
          ON CASE WHEN f.solo THEN e.event_id = f.event_id ELSE e.lane IS f.lane AND NOT e.solo AND e.timed = f.timed END
      ), brief AS (
        -- The check-in page is a turn of its own. It waits for one turn on the messages
        -- waiting as it came due or its hold released; then it runs, and later ones wait.
        SELECT EXISTS (SELECT 1 FROM selected p WHERE p.page = 1
          AND NOT EXISTS (SELECT 1 FROM selected h
            WHERE h.asked = 1 AND h.received_at <= p.due)) AS alone
      )
        ${
          only === "head"
            ? sql`SELECT event_id FROM first`
            : sql`SELECT event_id FROM selected o
        WHERE CASE WHEN (SELECT alone FROM brief) THEN o.asked = 0 ELSE o.page IS NOT 1 END
        ORDER BY passive, turn_priority, received_at, priority, event_id
        LIMIT 50`
        }
  `;

  const replyChat = (
    input: Pick<ClaimInput, "orgId" | "agentId">,
    now: number,
    limited: boolean,
    passed: ReadonlyArray<string> = [],
  ) => sql`
    SELECT COALESCE((
      SELECT json_extract(e.json, '$.chatId') FROM avalon_events e
      WHERE e.org_id = ${input.orgId} AND e.agent_id = ${input.agentId} AND e.state = 'queued'
        AND e.event_id IN (${claimableEvents(input, now, limited, passed)})
        AND e.tag IN ${sql.in(CHAT_ANSWER_TAGS)} AND json_extract(e.json, '$.chatId') IS NOT NULL
      ORDER BY e.priority, e.received_at, e.event_id LIMIT 1
    ), l.owner_chat_id) FROM avalon_leads l
    WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}
  `;

  const anyRunning = ({ orgId, agentId }: AgentKey) =>
    sql`SELECT 1 FROM avalon_wakeups WHERE org_id = ${orgId} AND agent_id = ${agentId}
      AND status = 'running' LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0));

  const claim = Effect.fn("AvalonEventQueue.claim")(
    function* (
      input: ClaimInput,
      beside?: (asker: "owner" | "teammate") => Effect.Effect<boolean>,
      heldBack: Effect.Effect<void> = Effect.void,
    ) {
      yield* decodeClaimInput(input);
      const entry = organization(input.orgId);
      return yield* Effect.interruptible(
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const passed: Array<string> = [];
            while (true) {
              const changed = entry.changed;
              yield* sql.withTransaction(
                expireStaleHolds(input.orgId, input.agentId).pipe(
                  Effect.andThen(placeBySender(input.orgId, input.agentId)),
                  Effect.andThen(expireStaleRoutes(input.orgId, input.agentId)),
                  Effect.andThen(
                    fillAskedChats(input.orgId, input.agentId).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                    ),
                  ),
                ),
              );
              const now = yield* Clock.currentTimeMillis;
              const { readyAt, next, waits } = yield* readiness(input, now);
              if (readyAt > now) {
                // Only a run left going on a thread holds it: the runner waits for that thread.
                if (waits && !Number.isFinite(next) && !(yield* anyRunning(input)))
                  return yield* new AvalonEventQueueBusy({
                    orgId: input.orgId,
                    agentId: input.agentId,
                  });
                const until = waits ? Math.min(next, now + 5_000) : next;
                yield* restore(
                  Number.isFinite(until)
                    ? Deferred.await(changed).pipe(
                        Effect.timeoutOrElse({ duration: until - now, orElse: () => Effect.void }),
                      )
                    : Deferred.await(changed),
                );
                continue;
              }
              let refused: ReadonlyArray<string> = [];
              const tellHeldBack = Effect.suspend(() =>
                refused.length === 0
                  ? Effect.void
                  : sql`UPDATE avalon_events SET json = json_set(json, '$._noRoom', 1)
                      WHERE org_id = ${input.orgId} AND state = 'queued'
                        AND event_id IN ${sql.in(refused)} AND json_extract(json, '$._noRoom') IS NOT 1
                      RETURNING event_id`.pipe(
                      Effect.flatMap((marked) => (marked.length > 0 ? heldBack : Effect.void)),
                    ),
              );
              const events = yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    yield* expireStaleHolds(input.orgId, input.agentId);
                    yield* placeBySender(input.orgId, input.agentId);
                    const now = yield* Clock.currentTimeMillis;
                    const limited = yield* agentWorkLimits;
                    if ((yield* readiness(input, now)).readyAt > now)
                      return yield* new NoClaimableEvents({});
                    const collision =
                      yield* sql`SELECT 1 FROM avalon_wakeups WHERE wakeup_id = ${input.wakeupId}`;
                    if (collision.length > 0)
                      return yield* new AvalonEventQueueWakeupConflict({
                        orgId: input.orgId,
                        wakeupId: input.wakeupId,
                      });
                    const skipped = [...passed];
                    const says = new Map<"owner" | "teammate", boolean>();
                    const nextChat = Effect.suspend(
                      () => sql<{ chatId: string | null }>`
                        SELECT (${replyChat(input, now, limited, skipped)}) AS "chatId"`,
                    ).pipe(Effect.map(([scope]) => scope?.chatId ?? null));
                    let chatId = yield* nextChat;
                    let mayStart = beside === undefined || !(yield* anyRunning(input));
                    while (beside !== undefined && !mayStart) {
                      // Only teammates read the chat, so its turn is shared.
                      const [shared] = yield* sql<{ teammate: number }>`
                        SELECT ${teammateChatSql(sql, input, sql`${chatId}`)} AS teammate`;
                      const asker = shared?.teammate === 1 ? "teammate" : "owner";
                      mayStart = says.get(asker) ?? (yield* beside(asker));
                      says.set(asker, mayStart);
                      if (mayStart) break;
                      // One limit reached holds only the work it pays for; the rest may start.
                      const held = yield* sql<{ event_id: string }>`${claimableEvents(
                        input,
                        now,
                        limited,
                        skipped,
                      )}`;
                      if (held.length === 0) break;
                      skipped.push(...held.map((row) => row.event_id));
                      refused = skipped.slice(passed.length);
                      if ((yield* readiness(input, now, skipped)).readyAt > now)
                        return yield* new TurnWaits({});
                      chatId = yield* nextChat;
                    }
                    // Chosen before this turn's own row, which would count as one already running.
                    const chosen = yield* sql<{ event_id: string }>`${claimableEvents(
                      input,
                      now,
                      limited,
                      skipped,
                    )}`;
                    if (chosen.length === 0) {
                      const [head] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId"
                        FROM (${claimableEvents(input, now, limited, skipped, "head")})`;
                      return yield* new HeadUnclaimable({ eventId: head?.eventId ?? null });
                    }
                    const started = yield* sql`
                INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, reply_chat_id, model, started_at, status, event_ids)
                VALUES (${input.orgId}, ${input.wakeupId}, ${input.agentId}, ${chatId}, ${input.model}, ${now}, 'running', '[]')
                ON CONFLICT DO NOTHING RETURNING wakeup_id`;
                    // Another process started a turn between the count and here.
                    if (started.length === 0) return yield* new TurnWaits({});
                    const rows = yield* sql<{
                      json: string;
                      priority: "P0" | "P1" | "P2" | "P3";
                      received_at: number;
                      queued_at: number;
                      event_id: string;
                    }>`
                UPDATE avalon_events SET state = 'claimed', why_wakeup_id = ${input.wakeupId}, wakeup_id = ${input.wakeupId}, budget_deferred = 0,
                  held_by = CASE WHEN ${movedAccount("avalon_events")} THEN NULL ELSE held_by END,
                  json = json_remove(json, '$._noRoom', '$._reply')
                WHERE org_id = ${input.orgId} AND state = 'queued'
                  AND event_id IN ${sql.in(chosen.map((row) => row.event_id))}
                RETURNING json, priority, received_at, queued_at, event_id`;
                    if (rows.length === 0)
                      return yield* new HeadUnclaimable({ eventId: chosen[0]?.event_id ?? null });
                    const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
                    const ordered = rows.toSorted(
                      (a, b) =>
                        compare(a.priority, b.priority) ||
                        a.received_at - b.received_at ||
                        compare(a.event_id, b.event_id),
                    );
                    const events = yield* readRows(input.orgId, ordered);
                    if (events.length === 0) {
                      yield* sql`DELETE FROM avalon_wakeups
                        WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
                      return undefined;
                    }
                    const eventIds = yield* encodeEventIds(events.map((event) => event.eventId));
                    const enqueuedAt = Math.min(...rows.map((row) => row.queued_at));
                    yield* sql`UPDATE avalon_wakeups SET event_ids = ${eventIds}, enqueued_at = ${enqueuedAt}
                WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId}`;
                    yield* rememberTurn(input).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                    );
                    yield* linkRuleWake(
                      input.orgId,
                      events.flatMap((event) =>
                        event._tag === "pulse" && event.rule !== undefined ? [event.eventId] : [],
                      ),
                      input.wakeupId,
                    ).pipe(
                      Effect.provideService(SqlClient.SqlClient, sql),
                      Effect.provideService(AvalonRefreshObserver, refresh),
                    );
                    return events;
                  }),
                )
                .pipe(
                  Effect.catchTags({
                    NoClaimableEvents: () => Effect.undefined,
                    // Never spin on it: pass that head over for this claim, or wait when none is named.
                    HeadUnclaimable: ({ eventId }) =>
                      eventId !== null && !passed.includes(eventId)
                        ? Effect.logWarning("Avalon queue passed over an event it can't claim", {
                            orgId: input.orgId,
                            agentId: input.agentId,
                            eventId,
                          }).pipe(
                            Effect.andThen(Effect.sync(() => passed.push(eventId))),
                            Effect.as(undefined),
                          )
                        : restore(
                            Deferred.await(changed).pipe(
                              Effect.timeoutOrElse({ duration: 5_000, orElse: () => Effect.void }),
                            ),
                          ).pipe(Effect.as(undefined)),
                    // A finish here ends the wait; another process's, the next look.
                    TurnWaits: () =>
                      tellHeldBack.pipe(
                        Effect.andThen(
                          restore(
                            Deferred.await(changed).pipe(
                              Effect.timeoutOrElse({ duration: 5_000, orElse: () => Effect.void }),
                            ),
                          ),
                        ),
                        Effect.as(undefined),
                      ),
                  }),
                );
              if (events !== undefined) {
                yield* tellHeldBack;
                return events;
              }
            }
          }),
        ),
      );
    },
    Effect.mapError((cause) =>
      isBusy(cause) || isWakeupConflict(cause)
        ? cause
        : toQueuePersistenceError("AvalonEventQueue.claim")(cause),
    ),
  );

  const steer = Effect.fn("AvalonEventQueue.steer")(
    function* (input: typeof SteerInput.Type) {
      yield* decodeSteerInput(input);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* expireStaleHolds(input.orgId, input.agentId);
          const now = yield* Clock.currentTimeMillis;
          // Human messages in the claimed lane join, authors read from stored rows. Owner level now,
          // in the chat, joins any turn; a teammate joins only a turn with their own words and no
          // owner-level person's, so it already runs at their level. Passed-on requests and
          // messages no longer stored never join.
          const rows = yield* sql<{
            json: string;
            priority: "P0" | "P1" | "P2" | "P3";
            received_at: number;
            event_id: string;
          }>`
          WITH wakeup AS (
            SELECT w.org_id, w.agent_id, w.wakeup_id FROM avalon_wakeups w
            WHERE w.org_id = ${input.orgId} AND w.agent_id = ${input.agentId}
              AND w.wakeup_id = ${input.wakeupId} AND w.status = 'running' AND w.run_id IS NOT NULL
              AND w.aborted_at IS NULL AND NOT ${personStopExists(sql, input)}
              AND w.ending IS NULL AND NOT ${terminalReply(sql, input.orgId, input.wakeupId)}
              AND EXISTS (SELECT 1 FROM avalon_agents a WHERE a.org_id = w.org_id
                AND a.agent_id = w.agent_id AND a.retired_at IS NULL AND a.paused_at IS NULL)
              AND NOT EXISTS (SELECT 1 FROM avalon_org_state s WHERE s.org_id = w.org_id
                AND s.paused = 1)
              AND NOT EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = w.org_id
                AND e.wakeup_id = w.wakeup_id AND (${sql.literal(CHECK_IN_PAGE)} OR ${retryAlone}))
          ), lane AS (
            SELECT ${laneOf} AS chat_id FROM wakeup w
            JOIN avalon_events e ON e.org_id = w.org_id AND e.agent_id = w.agent_id AND e.wakeup_id = w.wakeup_id
            JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
            ORDER BY e.priority, e.received_at, e.event_id LIMIT 1
          ), asked AS (
            SELECT DISTINCT ${authorOf} AS person_id FROM avalon_events e ${storedAuthor}
            WHERE e.org_id = ${input.orgId} AND e.wakeup_id = ${input.wakeupId}
              AND e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
              AND ${authorOf} IS NOT NULL
          ), owner_asked AS (
            SELECT 1 FROM asked k
            WHERE ${ownerInChatSql(sql, input.orgId, sql`(SELECT chat_id FROM lane)`, sql`k.person_id`)}
            LIMIT 1
          ), pending AS (
            SELECT e.event_id, e.received_at, e.priority, ${authorOf} AS person_id,
              (NOT (${retryAlone}) AND json_extract(e.json, '$.chatId') = (SELECT chat_id FROM lane)
                AND (${ownerInChatSql(sql, input.orgId, sql`(SELECT chat_id FROM lane)`, authorOf)}
                  OR (${authorOf} IN (SELECT person_id FROM asked)
                    AND NOT EXISTS (SELECT 1 FROM owner_asked)))) AS can_steer
            FROM avalon_events e JOIN wakeup w ON w.org_id = e.org_id AND w.agent_id = e.agent_id
            ${storedAuthor}
            WHERE e.org_id = ${input.orgId} AND e.state = 'queued'
              AND e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
              AND json_extract(e.json, '$.provenance._tag') = 'human'
              AND json_extract(e.json, '$.origin') IS NULL
              AND (e.not_before IS NULL OR e.not_before <= ${now})
              AND ${authorOf} IS NOT NULL
          )
          UPDATE avalon_events SET state = 'claimed', why_wakeup_id = ${input.wakeupId}, wakeup_id = ${input.wakeupId}, budget_deferred = 0,
            json = ${input.n === undefined ? sql`json` : sql`json_set(json, '$._reply', json_object('steer', ${input.n}))`}
          WHERE org_id = ${input.orgId} AND event_id IN (
            SELECT next.event_id FROM pending next
            -- A steer cannot pass someone else already waiting for the next turn.
            WHERE next.can_steer AND NOT EXISTS (
              SELECT 1 FROM pending older WHERE older.can_steer IS NOT TRUE
                AND older.person_id <> next.person_id AND older.received_at < next.received_at
            )
            ORDER BY next.received_at, next.priority, next.event_id LIMIT 50
          ) RETURNING json, priority, received_at, event_id`;
          if (rows.length === 0) return [];
          const ordered = rows.toSorted(
            (a, b) => a.received_at - b.received_at || (a.event_id < b.event_id ? -1 : 1),
          );
          const events = yield* readRows(input.orgId, ordered);
          if (events.length === 0) return [];
          const added = yield* encodeEventIds(events.map((event) => event.eventId));
          yield* sql`UPDATE avalon_wakeups SET event_ids = (
              SELECT json_group_array(value) FROM (
                SELECT value FROM json_each(event_ids) UNION ALL SELECT value FROM json_each(${added})))
            WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'running'`;
          yield* rememberTurn(input).pipe(Effect.provideService(SqlClient.SqlClient, sql));
          return events;
        }),
      );
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.steer")),
    Effect.uninterruptible,
  );

  const settleSkips = Effect.fnUntraced(function* ({ orgId, wakeupId }: Wake) {
    const ended = yield* sql<{ event_id: string }>`UPDATE avalon_events SET state = 'done'
      WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND state = 'claimed'
        AND json_extract(json, '$._reply.skip') = -1 RETURNING event_id`;
    const ids = ended.map((row) => row.event_id);
    if (ids.length) yield* settled(orgId, ids);
  });

  const release = Effect.fn("AvalonEventQueue.release")(
    function* (input: typeof ReleaseInput.Type) {
      yield* decodeReleaseInput(input);
      const result = yield* sql.withTransaction(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const notBefore = input.notBefore ?? now + 300_000;
          if (input.eventIds === undefined) yield* settleSkips(input);
          const attempts = input.countAttempt ? 1 : 0;
          const attemptLimit =
            input.countAttempt && input.attemptLimit === "run" ? RUN_ATTEMPTS : 3;
          const readRetry = input.countAttempt && input.attemptLimit === "read";
          const exhausted = readRetry
            ? sql`json_extract(json, '$._readRetried') IS 1`
            : sql`attempts + ${attempts} >= ${attemptLimit}`;
          const ids =
            input.eventIds === undefined ? undefined : yield* encodeEventIds(input.eventIds);
          const rows = yield* sql<{ event_id: string; state: string }>`
          UPDATE avalon_events SET attempts = attempts + ${attempts},
            state = CASE WHEN replied_at IS NOT NULL THEN 'done'
              WHEN ${exhausted} THEN 'failed' ELSE 'queued' END,
            json = CASE WHEN ${readRetry}
              THEN json_set(json_remove(json, '$._orgPaused', '$._reply'), '$._readRetried', 1)
              ELSE json_remove(json, '$._orgPaused', '$._reply') END,
            wakeup_id = CASE WHEN replied_at IS NULL THEN NULL ELSE wakeup_id END,
            not_before = ${notBefore}, budget_deferred = ${input.budgetDeferred === true ? 1 : 0}
          WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'
            AND (${ids ?? null} IS NULL OR event_id IN (SELECT value FROM json_each(${ids ?? null})))
            AND EXISTS (SELECT 1 FROM avalon_wakeups WHERE org_id = ${input.orgId}
              AND wakeup_id = ${input.wakeupId} AND status = 'running')
          RETURNING event_id, state`;
          if (ids !== undefined)
            yield* sql`UPDATE avalon_wakeups SET event_ids = (
            SELECT json_group_array(value) FROM json_each(event_ids)
            WHERE value NOT IN (SELECT value FROM json_each(${ids})))
            WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'running'`;
          yield* settled(
            input.orgId,
            rows.filter((row) => row.state !== "queued").map((row) => row.event_id),
          );
          yield* sql`UPDATE avalon_wakeups SET status = ${input.countAttempt ? "failed" : "released"}, ended_at = ${now},
            why_code = ${input.why ?? (input.budgetDeferred === true ? "budget" : input.countAttempt ? "retrying" : "waiting")}
          WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'running'
            AND NOT EXISTS (SELECT 1 FROM avalon_events WHERE org_id = ${input.orgId}
              AND wakeup_id = ${input.wakeupId} AND state = 'claimed')`;
          return {
            released: rows.filter((row) => row.state !== "done").length,
            failedEventIds: rows
              .filter((row) => row.state === "failed")
              .map((row) => AvalonEventId.make(row.event_id))
              .sort(),
          };
        }),
      );
      if (result.released > 0) yield* sql.afterCommit(notify(input.orgId));
      return result;
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.release")),
    Effect.uninterruptible,
  );

  const finish = Effect.fn("AvalonEventQueue.finish")(
    function* (input: typeof FinishInput.Type) {
      yield* decodeFinishInput(input);
      const result = yield* sql.withTransaction(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const none = { failedEventIds: [], stranded: 0, replied: 0, retried: 0, retryInMs: 0 };
          yield* settleSkips(input);
          // Aborted for its audience (`abortChatTurns`): a replied message is done.
          // A fresh wake-up answers the rest without spending an attempt or telling anyone.
          const acted = yield* actedAlready(input).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          const requeued = acted
            ? []
            : yield* sql`UPDATE avalon_wakeups SET status = 'released', ended_at = ${now},
              why_code = CASE WHEN EXISTS (SELECT 1 FROM avalon_events e WHERE e.org_id = avalon_wakeups.org_id
                AND e.wakeup_id = avalon_wakeups.wakeup_id AND json_extract(e.json, '$._gaveWay') IS 1)
                AND shared_since IS NULL THEN 'waiting' ELSE 'aborted' END
            WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'running'
              AND aborted_at IS NOT NULL
            RETURNING wakeup_id`;
          if (requeued.length > 0) {
            yield* settled(
              input.orgId,
              (yield* sql<{ event_id: string }>`UPDATE avalon_events SET state = 'done'
                WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'
                  AND replied_at IS NOT NULL RETURNING event_id`).map((row) => row.event_id),
            );
            yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, not_before = ${now}
              WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'`;
            return none;
          }
          // Read before the row closes; every subquery stays inside this wake-up's org.
          const visible =
            input.status !== "completed" &&
            (acted ||
              (yield* didVisibleWork(input).pipe(Effect.provideService(SqlClient.SqlClient, sql))));
          const skipped = input.status === "completed" && input.ending === "skipped";
          const [closed] = yield* sql<{
            ending: string | null;
          }>`UPDATE avalon_wakeups SET status = ${input.status}, ended_at = ${now},
              why_code = ${input.why ?? null}${
                skipped ? sql`, ending = 'skipped', settled_at = ${now}` : sql``
              }
          WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'running'
          RETURNING ending`;
          if (closed === undefined) return none;
          // A review someone asked for is told how it ended, in this same step.
          const settle = (ended: ReadonlyArray<{ readonly event_id: string }>) =>
            settled(
              input.orgId,
              ended.map((row) => row.event_id),
            );
          if (!acted && closed.ending === null) yield* returnUnheard(sql, input);
          // Recovery can find a provider run interrupted before Avalon could handle its claim.
          if (input.retryInterruptedMessages === true && !acted) {
            const recovered = yield* sql<{ event_id: string; state: string }>`
              UPDATE avalon_events AS e
              SET state = CASE WHEN replied_at IS NULL THEN 'queued' ELSE 'done' END,
                wakeup_id = CASE WHEN replied_at IS NULL THEN NULL ELSE wakeup_id END
              WHERE e.org_id = ${input.orgId} AND e.wakeup_id = ${input.wakeupId} AND e.state = 'claimed'
                AND e.tag IN ('chat.message', 'widget.action')
                AND json_extract(e.json, '$.provenance._tag') = 'human'
                AND json_extract(e.json, '$.origin') IS NULL AND (e.replied_at IS NOT NULL OR ${canRetry})
              RETURNING event_id, state`;
            yield* settle(recovered.filter((event) => event.state === "done"));
          }
          // A reaction answers only the original batch. Unanswered steers wait for a fresh turn,
          // and unanswered events from an org-paused run finalizing after Resume return to the queue
          // instead of being dropped as done (unless the turn took a non-repeatable action).
          if (input.status === "completed" || input.status === "interrupted") {
            const requeueOrgPaused = input.status === "interrupted" && !acted;
            const waiting = sql`(${input.status === "completed" && closed.ending === "reacted"} AND replied_at IS NULL)
              OR (${requeueOrgPaused ? 1 : 0} = 1 AND replied_at IS NULL
                AND json_extract(json, '$._orgPaused') IS 1
                AND json_extract(json, '$._personStopped') IS NOT 1)`;
            const ended = yield* sql<{ event_id: string; state: string }>`UPDATE avalon_events
              SET state = CASE WHEN ${waiting} THEN 'queued' ELSE 'done' END,
                wakeup_id = CASE WHEN ${waiting} THEN NULL ELSE wakeup_id END,
                not_before = CASE WHEN ${waiting} AND ${requeueOrgPaused ? 1 : 0} = 1 THEN ${now} ELSE not_before END,
                json = json_remove(json, '$._orgPaused')
              WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'
              RETURNING event_id, state`;
            if (
              requeueOrgPaused &&
              ended.length > 0 &&
              ended.every((row) => row.state === "queued")
            )
              yield* sql`UPDATE avalon_wakeups SET status = 'released'
                WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND status = 'interrupted'`;
            yield* settle(ended.filter((row) => row.state === "done"));
            return none;
          }
          if (visible) {
            // A message whose reply posted is answered, whatever failed after.
            const rows = yield* sql<{
              event_id: string;
              replied: number;
            }>`UPDATE avalon_events SET attempts = attempts + 1,
              state = CASE WHEN replied_at IS NULL THEN 'failed' ELSE 'done' END
            WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'
            RETURNING event_id, replied_at IS NOT NULL AS replied`;
            yield* settle(rows);
            const replied = rows.filter((row) => row.replied === 1).length;
            return {
              failedEventIds: [],
              stranded: rows.length - replied,
              replied,
              retried: 0,
              retryInMs: 0,
            };
          }
          if (input.holdUntil !== undefined) {
            const held = yield* sql<{ event_id: string }>`UPDATE avalon_events
              SET state = 'queued', wakeup_id = NULL, not_before = ${input.holdUntil},
                json = json_set(json, '$._heldFrom', ${input.wakeupId})
              WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed'
              RETURNING event_id`;
            return {
              failedEventIds: [],
              heldEventIds: held.map((row) => AvalonEventId.make(row.event_id)).sort(),
              stranded: 0,
              replied: 0,
              retried: held.length,
              retryInMs: Math.max(0, input.holdUntil - now),
            };
          }
          // A silent batch failure cannot be attributed until each event runs on its own.
          const [batch] = yield* sql<{ split: number }>`SELECT EXISTS (
            SELECT 1 FROM avalon_events WHERE org_id = ${input.orgId}
              AND wakeup_id = ${input.wakeupId} AND state = 'claimed' LIMIT 1 OFFSET 1
          ) AS split`;
          const split = batch?.split === 1 && input.final !== true;
          const ends = input.final === true;
          const rows = yield* sql<{
            event_id: string;
            state: string;
            not_before: number;
          }>`UPDATE avalon_events SET attempts = attempts + ${split ? 0 : 1},
            state = CASE WHEN ${ends} OR (NOT ${split} AND attempts + 1 >= ${RUN_ATTEMPTS}) THEN 'failed'
              ELSE 'queued' END,
            json = CASE WHEN ${split} THEN json_set(json, '$._retryAlone', 1) ELSE json END,
            wakeup_id = NULL,
            not_before = ${now} + CASE WHEN ${split} OR attempts = 0 THEN ${FIRST_RETRY_MS}
              WHEN attempts = 1 THEN ${LATER_RETRY_MS} ELSE ${LAST_RETRY_MS} END
            WHERE org_id = ${input.orgId} AND wakeup_id = ${input.wakeupId} AND state = 'claimed' RETURNING event_id, state, not_before`;
          yield* settle(rows.filter((row) => row.state === "failed"));
          return {
            failedEventIds: rows
              .filter((row) => row.state === "failed")
              .map((row) => AvalonEventId.make(row.event_id))
              .sort(),
            stranded: 0,
            replied: 0,
            retried: rows.filter((row) => row.state === "queued").length,
            retryInMs: Math.max(
              0,
              ...rows.filter((row) => row.state === "queued").map((row) => row.not_before - now),
            ),
          };
        }),
      );
      yield* sql.afterCommit(notify(input.orgId));
      return result;
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.finish")),
    Effect.uninterruptible,
  );

  const requeueUnfinished = Effect.fn("AvalonEventQueue.requeueUnfinished")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
      yield* decodeOrgId(orgId);
      yield* decodeWakeupId(wakeupId);
      const count = yield* sql.withTransaction(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const unfinished = yield* sql`
        UPDATE avalon_wakeups SET status = 'interrupted', ended_at = ${now}, why_code = 'restart'
        WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND status = 'running' AND ended_at IS NULL
        RETURNING wakeup_id
      `;
          if (unfinished.length === 0) return 0;
          yield* settleSkips({ orgId, wakeupId });
          // A message whose reply already posted is done: it is never answered twice.
          yield* settled(
            orgId,
            (yield* sql<{ event_id: string }>`UPDATE avalon_events SET state = 'done'
        WHERE wakeup_id = ${wakeupId} AND org_id = ${orgId} AND state = 'claimed'
          AND replied_at IS NOT NULL RETURNING event_id`).map((row) => row.event_id),
          );
          const rows = yield* sql`
        UPDATE avalon_events SET state = 'queued', wakeup_id = NULL, json = json_remove(json, '$._reply')
        WHERE wakeup_id = ${wakeupId} AND org_id = ${orgId} AND state = 'claimed'
        RETURNING event_id
      `;
          return rows.length;
        }),
      );
      if (count > 0) yield* notify(orgId);
      return count;
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.requeueUnfinished")),
  );

  const changes = Effect.fn("AvalonEventQueue.changes")((orgId: AvalonOrgId) =>
    Effect.sync(() => Deferred.await(organization(orgId).changed)),
  );
  const unwatched = Effect.sync(() => Deferred.await(unwatchedWork));
  const expireAgent = Effect.fn("AvalonEventQueue.expireAgent")(
    function* (orgId: AvalonOrgId, agentId: AvalonAgentId) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const leads =
            yield* sql`SELECT 1 FROM avalon_leads WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
          if (leads.length === 0)
            return yield* new AvalonEventQueueUnknownAgent({ orgId, agentId });
          const expired = yield* sql<{
            event_id: string;
          }>`UPDATE avalon_events SET state = 'expired'
            WHERE org_id = ${orgId} AND agent_id = ${agentId} AND state = 'queued'
            RETURNING event_id`;
          yield* settled(
            orgId,
            expired.map((row) => row.event_id),
            "destination_unavailable",
          );
        }),
      );
      yield* notify(orgId);
    },
    Effect.mapError((cause) =>
      isUnknownAgent(cause)
        ? cause
        : toQueuePersistenceError("AvalonEventQueue.expireAgent")(cause),
    ),
  );
  const readyLeads = Effect.fn("AvalonEventQueue.readyLeads")(
    function* (orgId: AvalonOrgId) {
      const now = yield* Clock.currentTimeMillis;
      // SQLite refuses every query that looks inside text that isn't JSON, for the whole company.
      const broken = yield* sql<{ eventId: string }>`SELECT e.event_id AS "eventId"
        FROM avalon_agents a CROSS JOIN avalon_events e ON e.org_id = a.org_id AND e.agent_id = a.agent_id
        WHERE a.org_id = ${orgId} AND e.state = 'queued' AND NOT json_valid(e.json)
        ORDER BY e.event_id`;
      if (broken.length > 0)
        yield* sql.withTransaction(
          setAside(
            orgId,
            broken.map((row) => row.eventId),
          ),
        );
      const rows = yield* sql<{ agent_id: string }>`SELECT e.agent_id
        FROM avalon_events e JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
        WHERE e.org_id = ${orgId} AND e.state = 'queued' AND a.retired_at IS NULL
          AND NOT ${sql.literal(passiveAsk("e"))} AND a.paused_at IS NULL
        GROUP BY e.agent_id ORDER BY e.agent_id`;
      const candidates = yield* Effect.forEach(rows, (row) =>
        Effect.gen(function* () {
          const input = {
            orgId,
            agentId: AvalonAgentId.make(row.agent_id),
          };
          const window = yield* readiness(input, now);
          const readyAt = Math.min(window.readyAt, window.next > now ? window.next : Infinity);
          return Number.isFinite(readyAt) ? { agentId: input.agentId, readyAt } : undefined;
        }),
      );
      return candidates
        .filter((candidate) => candidate !== undefined)
        .toSorted((a, b) => a.readyAt - b.readyAt || a.agentId.localeCompare(b.agentId));
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.readyLeads")),
  );
  const unreadable = Effect.fn("AvalonEventQueue.unreadable")(
    function* (orgId: AvalonOrgId) {
      const rows = yield* sql<{
        agentId: string;
        eventId: string;
        tag: string;
      }>`SELECT agent_id AS "agentId", event_id AS "eventId", tag FROM avalon_events
        WHERE org_id = ${orgId} AND held_by = ${UNTOLD} AND state = 'failed'
        ORDER BY agent_id, event_id`;
      return [...Map.groupBy(rows, (row) => row.agentId)].map(([agentId, events]) => ({
        agentId: AvalonAgentId.make(agentId),
        events: events.map((row) => ({ eventId: AvalonEventId.make(row.eventId), tag: row.tag })),
      }));
    },
    Effect.mapError(toPersistenceSqlError("AvalonEventQueue.unreadable")),
  );

  const hold = Effect.fn("AvalonEventQueue.hold")(
    function* (
      orgId: AvalonOrgId,
      agentId: AvalonAgentId,
      troubleId: string,
      eventIds: ReadonlyArray<AvalonEventId>,
    ) {
      if (eventIds.length === 0) return [];
      const ids = yield* encodeEventIds(eventIds);
      const rows = yield* sql<{ event_id: string; state: string }>`UPDATE avalon_events AS e
        SET held_by = CASE WHEN ${canRetry} THEN ${troubleId} ELSE held_by END,
          state = CASE WHEN ${canRetry} THEN state ELSE 'expired' END
        WHERE org_id = ${orgId} AND agent_id = ${agentId} AND state IN ('queued', 'failed')
          AND event_id IN (SELECT value FROM json_each(${ids}))
        RETURNING event_id, state`;
      return rows
        .filter((row) => row.state !== "expired")
        .map((row) => AvalonEventId.make(row.event_id));
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.hold")),
  );

  const wake = Effect.fn("AvalonEventQueue.wake")(
    function* (orgId: AvalonOrgId, eventIds: ReadonlyArray<AvalonEventId>) {
      if (eventIds.length === 0) return 0;
      const ids = yield* encodeEventIds(eventIds);
      const now = yield* Clock.currentTimeMillis;
      const rows = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`UPDATE avalon_events AS e SET state = 'expired'
            WHERE org_id = ${orgId} AND state IN ('queued', 'failed')
              AND event_id IN (SELECT value FROM json_each(${ids})) AND NOT (${canRetry})`;
          const rows = yield* sql`UPDATE avalon_events SET state = 'queued', wakeup_id = NULL,
              not_before = ${now}, attempts = CASE WHEN state = 'failed' THEN 0 ELSE attempts END
            WHERE org_id = ${orgId} AND state IN ('queued', 'failed') AND budget_deferred = 0
              -- Already due: waking it again changes nothing, and counts nothing.
              AND (state = 'failed' OR not_before > ${now})
              AND event_id IN (SELECT value FROM json_each(${ids}))
            RETURNING event_id`;
          if (rows.length > 0) yield* sql.afterCommit(notify(orgId));
          return rows;
        }),
      );
      return rows.length;
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.wake")),
  );

  const dropHeld = Effect.fn("AvalonEventQueue.dropHeld")(
    function* (orgId: AvalonOrgId, wakeupId: AvalonWakeupId) {
      yield* decodeOrgId(orgId);
      yield* decodeWakeupId(wakeupId);
      const dropped = yield* sql.withTransaction(
        Effect.gen(function* () {
          const rows = yield* sql<{ event_id: string }>`UPDATE avalon_events
            SET state = 'done', held_by = NULL
            WHERE org_id = ${orgId} AND state = 'queued'
              AND json_extract(json, '$._heldFrom') = ${wakeupId}
            RETURNING event_id`;
          yield* settled(
            orgId,
            rows.map((row) => row.event_id),
          );
          // A held check-in told nothing: what it was given to tell is the next one's.
          if (rows.length > 0)
            yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId} AND event_id IN (
              SELECT event_id FROM avalon_events WHERE org_id = ${orgId} AND tag = 'pulse'
                AND event_id IN ${sql.in(rows.map((row) => row.event_id))}
                AND json_extract(json, '$.checkIn') IS NOT NULL)`;
          return rows.length;
        }),
      );
      if (dropped > 0) yield* notify(orgId);
      return dropped;
    },
    Effect.mapError(toQueuePersistenceError("AvalonEventQueue.dropHeld")),
  );

  return AvalonEventQueue.of({
    unreadable,
    hold,
    wake,
    dropHeld,
    reconsiderBudget: Effect.fn("AvalonEventQueue.reconsiderBudget")(function* (orgId) {
      yield* sql`UPDATE avalon_events SET not_before = NULL, budget_deferred = 0
        WHERE org_id = ${orgId} AND state = 'queued' AND budget_deferred = 1`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonEventQueue.reconsiderBudget")),
      );
      yield* sql.afterCommit(notify(orgId));
    }),
    nudge: Effect.fn("AvalonEventQueue.nudge")(function* (orgId) {
      yield* notify(orgId);
    }),
    enqueue,
    retryFailedChatRequest,
    claim,
    steer,
    release,
    finish,
    requeueUnfinished,
    changes,
    unwatched,
    expireAgent,
    readyLeads,
  });
});

export const layer = Layer.effect(AvalonEventQueue, make);
