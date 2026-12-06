import {
  KIN_WHY_PAGE_SIZE,
  KinChatId,
  KinPersonId,
  KIN_WHY_NO_TURN_CODES,
  KinWhyCode,
  KinWhyEntry,
  KinWhySubject,
  type KinWhyChatInput,
  type KinWhyHealthInput,
  type KinWhyHeldInput,
  type KinWhyTriggersInput,
  type KinWhyTurnsInput,
  type KinWhyPushInput,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

import { ServerSettingsService } from "../../serverSettings.ts";
import { KinBudget } from "../lead/KinBudget.ts";
import { KinPictures } from "../pictures/KinPictures.ts";
import { KinPushSender } from "../push/KinPushSenderService.ts";
import { MINUTE_MS, WEEK_MS } from "../durations.ts";
import { iso } from "../dayText.ts";
import { readHealth } from "./health.ts";
import { heldSources } from "./heldSources.ts";
import { pushSources } from "./pushSources.ts";
import { triggerSources } from "./triggerSources.ts";

type Feed<Input> = (
  input: Input,
) => Effect.Effect<Effect.Success<ReturnType<typeof read>>, Effect.Error<ReturnType<typeof read>>>;

export class KinWhy extends Context.Service<
  KinWhy,
  {
    readonly turns: Feed<KinWhyTurnsInput>;
    readonly held: Feed<KinWhyHeldInput>;
    readonly triggers: Feed<KinWhyTriggersInput>;
    readonly push: Feed<KinWhyPushInput>;
    readonly chat: Feed<KinWhyChatInput>;
    readonly health: (
      input: KinWhyHealthInput,
    ) => Effect.Effect<
      Effect.Success<ReturnType<typeof readHealth>>,
      Effect.Error<ReturnType<typeof readHealth>>
    >;
  }
>()("t3/kin/why/KinWhy") {}

type Kind = KinWhyEntry["kind"];
export type WhyFilter = KinWhyTurnsInput & Pick<KinWhyPushInput, "personId">;
const slowMs = 5 * MINUTE_MS;
const isChatId = Schema.is(KinChatId);
const isPersonId = Schema.is(KinPersonId);
const knownCode = Schema.is(KinWhyCode);
const knownSubject = Schema.is(KinWhySubject);

interface Columns {
  readonly id: Fragment;
  readonly at: Fragment;
  readonly code: Fragment;
  readonly subject?: Fragment;
  readonly platform?: Fragment;
  readonly pushOutcome?: Fragment;
  readonly httpStatus?: Fragment;
  readonly until?: Fragment;
  readonly chatId?: Fragment;
  readonly messageId?: Fragment;
  readonly eventId?: Fragment;
  readonly wakeupId?: Fragment;
  readonly agentId?: Fragment;
  readonly targetAgentId?: Fragment;
  readonly personId?: Fragment;
  readonly attempts?: Fragment;
  readonly startedAt?: Fragment;
  readonly endedAt?: Fragment;
}

interface Row {
  readonly kind: Kind;
  readonly id: string;
  readonly code: string;
  readonly subject: string | null;
  readonly platform: string | null;
  readonly pushOutcome: string | null;
  readonly httpStatus: number | null;
  readonly at: number;
  readonly until: number | null;
  readonly chatId: string | null;
  readonly messageId: string | null;
  readonly eventId: string | null;
  readonly wakeupId: string | null;
  readonly agentId: string | null;
  readonly agentName: string | null;
  readonly targetAgentId: string | null;
  readonly targetAgentName: string | null;
  readonly personId: string | null;
  readonly personName: string | null;
  readonly attempts: number | null;
  readonly startedAt: number | null;
  readonly endedAt: number | null;
}

function windowFor(sql: SqlClient.SqlClient, input: WhyFilter, now: number) {
  const { orgId, chatId, messageId, wakeupId, before } = input;
  const match = (column: Fragment, value: string | undefined) =>
    value === undefined ? sql`` : sql`AND ${column} = ${value}`;
  const since = Math.max(0, now - WEEK_MS);
  const through = Math.min(now, before?.at ?? now);
  const source = (
    kind: Kind,
    c: Columns,
    from: Fragment,
    where: Fragment,
    dateRange?: Fragment,
  ) => {
    const absent = sql`NULL`;
    const beforeRow =
      before === undefined
        ? sql``
        : sql`AND (${c.at}, ${kind}, ${c.id}) < (${before.at}, ${before.kind}, ${before.id})`;
    return sql`SELECT * FROM (
      SELECT ${kind} AS kind, ${c.id} AS id, ${c.at} AS at, ${c.code} AS code,
        ${c.subject ?? absent} AS subject,
        ${c.platform ?? absent} AS platform, ${c.pushOutcome ?? absent} AS pushOutcome,
        ${c.httpStatus ?? absent} AS httpStatus,
        ${c.until ?? absent} AS until, ${c.chatId ?? absent} AS chatId,
        ${c.messageId ?? absent} AS messageId, ${c.eventId ?? absent} AS eventId,
        ${c.wakeupId ?? absent} AS wakeupId, ${c.agentId ?? absent} AS agentId,
        ${c.targetAgentId ?? absent} AS targetAgentId,
        ${c.personId ?? absent} AS personId, ${c.attempts ?? absent} AS attempts,
        ${c.startedAt ?? absent} AS startedAt, ${c.endedAt ?? absent} AS endedAt
      FROM ${from}
      WHERE ${
        dateRange === undefined
          ? sql`${c.at} >= ${since} AND ${c.at} <= ${through}`
          : sql`${dateRange} >= ${iso(since)} AND ${dateRange} <= ${iso(through)}`
      } ${where} ${beforeRow}
      ORDER BY at DESC, id DESC LIMIT ${KIN_WHY_PAGE_SIZE + 1}
    )`;
  };
  return { sql, input, orgId, chatId, messageId, wakeupId, now, since, match, source };
}
export type WhyWindow = ReturnType<typeof windowFor>;

const turnSources = (
  { sql, orgId, chatId, messageId, wakeupId, now, match, source }: WhyWindow,
  heldOnly = false,
) => {
  const eventChat = sql`json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.chatId')`;
  const eventMessage = sql`json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.messageId')`;
  const providerAttempts = sql`FROM orchestration_v2_projection_run_attempts a
    WHERE a.run_id = w.run_id AND a.thread_id = w.thread_id`;
  const retried = sql`EXISTS (SELECT 1 ${providerAttempts} LIMIT 1 OFFSET 1)`;
  const turn = source(
    "turn",
    {
      id: sql`w.wakeup_id`,
      at: sql`w.started_at`,
      chatId: sql`w.why_chat_id`,
      agentId: sql`w.agent_id`,
      personId: sql`(SELECT CASE WHEN COUNT(DISTINCT m.author_person_id) = 1 THEN MIN(m.author_person_id) END
        FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j
        JOIN kin_events e ON e.org_id = w.org_id AND e.event_id = j.value
        JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = ${eventMessage}
          AND m.chat_id = ${eventChat} AND m.author_kind = 'human'
        WHERE e.tag IN ('chat.message', 'widget.action'))`,
      wakeupId: sql`w.wakeup_id`,
      startedAt: sql`COALESCE(w.launched_at, w.started_at)`,
      endedAt: sql`w.ended_at`,
      until: sql`(SELECT MIN(e.not_before) FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j
        JOIN kin_events e ON e.org_id = w.org_id AND e.event_id = j.value
        WHERE e.why_wakeup_id = w.wakeup_id AND e.state = 'queued' AND e.not_before > ${now})`,
      attempts: sql`(SELECT COUNT(*) ${providerAttempts})`,
      code: sql`CASE
        WHEN w.aborted_at IS NOT NULL THEN 'aborted'
        WHEN w.why_code IS NOT NULL THEN w.why_code
        WHEN w.status = 'timed_out' THEN 'timed_out'
        WHEN w.status = 'failed' THEN 'failed'
        WHEN w.status = 'interrupted' THEN 'stopped'
        WHEN w.status = 'released' THEN 'waiting'
        WHEN w.ending = 'skipped' THEN 'skipped_reply'
        WHEN r.status IN ('queued', 'waiting') AND w.status = 'running' THEN r.status
        WHEN COALESCE(w.ended_at, ${now}) - COALESCE(w.launched_at, w.started_at) >= ${slowMs}
          OR w.quiet_since IS NOT NULL THEN 'slow'
        WHEN ${retried} THEN 'turn_retried'
        ELSE 'working' END`,
    },
    sql`kin_wakeups w
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = w.run_id AND r.thread_id = w.thread_id`,
    sql`AND w.org_id = ${orgId}
      ${match(sql`w.wakeup_id`, wakeupId)}
      ${match(sql`w.why_chat_id`, chatId)}
      ${
        messageId === undefined
          ? sql``
          : sql`AND EXISTS (
        SELECT 1 FROM json_each(CASE WHEN json_valid(w.event_ids) THEN w.event_ids END) j JOIN kin_events e
          ON e.org_id = w.org_id AND e.event_id = j.value
        WHERE e.tag IN ('chat.message', 'widget.action') AND ${eventMessage} = ${messageId}
          ${match(eventChat, chatId)})`
      }
      AND (w.status <> 'completed' OR w.ending = 'skipped' OR w.quiet_since IS NOT NULL
        OR w.ended_at - COALESCE(w.launched_at, w.started_at) >= ${slowMs} OR ${retried})`,
  );
  const event = source(
    "event",
    {
      id: sql`e.event_id`,
      at: sql`e.received_at`,
      chatId: sql`COALESCE(${eventChat}, w.why_chat_id)`,
      eventId: sql`e.event_id`,
      messageId: sql`m.message_id`,
      agentId: sql`e.agent_id`,
      personId: sql`COALESCE(m.author_person_id, CASE WHEN e.tag = 'chat.reaction'
        THEN json_extract(CASE WHEN json_valid(e.json) THEN e.json END, '$.provenance.personId') END)`,
      wakeupId: sql`w.wakeup_id`,
      attempts: sql`e.attempts`,
      until: sql`CASE WHEN e.state = 'queued' AND e.not_before > ${now} THEN e.not_before END`,
      startedAt: sql`COALESCE(w.launched_at, w.started_at)`,
      endedAt: sql`w.ended_at`,
      code: sql`CASE
        WHEN ${wakeupId ?? null} IS NOT NULL AND w.wakeup_id IS NOT COALESCE(e.why_wakeup_id, e.wakeup_id)
          THEN COALESCE(w.why_code, CASE w.status
            WHEN 'timed_out' THEN 'timed_out' WHEN 'failed' THEN 'failed'
            WHEN 'interrupted' THEN 'stopped' WHEN 'released' THEN 'waiting' ELSE 'no_reply' END)
        WHEN e.state = 'queued' AND o.paused = 1 THEN 'paused'
        WHEN e.state = 'queued' AND a.paused_at IS NOT NULL THEN 'agent_paused'
        WHEN e.state = 'queued' AND e.budget_deferred = 1 THEN 'budget'
        WHEN e.state = 'queued' AND t.cause IS NOT NULL THEN t.cause
        WHEN e.state = 'queued' AND w.why_code IS NOT NULL THEN w.why_code
        WHEN e.state = 'queued' AND e.attempts > 0 THEN 'retrying'
        WHEN e.state = 'queued' AND e.not_before > ${now} THEN 'waiting'
        WHEN e.state = 'queued' THEN 'queued'
        WHEN e.state = 'claimed' AND r.status IN ('queued', 'waiting') THEN r.status
        WHEN e.state = 'claimed' THEN 'working'
        WHEN e.state = 'expired' AND e.tag = 'chat.message'
          AND m.why_no_turn IN ('reach_restricted', 'person_turn_limit')
          AND json_type(CASE WHEN json_valid(e.json) THEN e.json END, '$._admissionRefusal') = 'text'
          THEN m.why_no_turn
        WHEN e.state = 'expired' THEN 'expired'
        WHEN w.aborted_at IS NOT NULL THEN 'aborted'
        WHEN w.why_code IS NOT NULL THEN w.why_code
        WHEN w.status = 'timed_out' THEN 'timed_out'
        WHEN w.status = 'interrupted' THEN 'stopped'
        WHEN e.state = 'failed' THEN 'failed'
        WHEN w.ending = 'skipped' THEN 'skipped_reply'
        ELSE 'no_reply' END`,
    },
    sql`kin_events e
      LEFT JOIN kin_org_state o ON o.org_id = e.org_id
      LEFT JOIN kin_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
      LEFT JOIN kin_troubles t ON t.org_id = e.org_id AND t.trouble_id = e.held_by AND t.closed_at IS NULL
      LEFT JOIN kin_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = COALESCE(${wakeupId ?? null}, e.why_wakeup_id, e.wakeup_id)
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id = w.run_id AND r.thread_id = w.thread_id
      LEFT JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = ${eventMessage}
        AND m.chat_id = ${eventChat} AND m.author_kind = 'human'`,
    sql`AND e.org_id = ${orgId} AND e.replied_at IS NULL
      AND (e.state IN ('queued', 'claimed', 'failed', 'expired') OR e.tag IN ('chat.message', 'widget.action', 'chat.reaction'))
      ${match(eventChat, chatId)} ${match(sql`m.message_id`, messageId)}
      AND NOT EXISTS (SELECT 1 FROM kin_messages a WHERE a.org_id = m.org_id AND a.chat_id = m.chat_id
        AND a.reply_to = m.message_id AND a.author_kind = 'agent' AND a.author_agent_id = e.agent_id
        AND a.status = 'posted')
      ${heldOnly ? sql`AND e.state = 'queued' AND e.not_before > ${now}` : sql``}
      ${
        wakeupId === undefined
          ? sql``
          : sql`AND EXISTS (
        SELECT 1 FROM kin_wakeups h JOIN json_each(CASE WHEN json_valid(h.event_ids) THEN h.event_ids END) j
        WHERE h.org_id = e.org_id AND h.wakeup_id = ${wakeupId} AND j.value = e.event_id)`
      }`,
  );
  if (heldOnly) return [event];
  if (wakeupId !== undefined) return [turn, event];
  // Across the company only refused messages: a refusal before admission leaves no event to show.
  const companyWide = chatId === undefined && messageId === undefined;
  const message = source(
    "message",
    {
      id: sql`m.message_id`,
      at: sql`CAST(ROUND(unixepoch(m.created_at, 'subsec') * 1000) AS INTEGER)`,
      chatId: sql`m.chat_id`,
      messageId: sql`m.message_id`,
      personId: sql`m.author_person_id`,
      code: sql`COALESCE(m.why_no_turn, 'no_turn')`,
    },
    sql`kin_messages m`,
    sql`AND m.org_id = ${orgId} ${match(sql`m.chat_id`, chatId)}
    AND m.author_kind = 'human' AND m.status = 'posted' AND (m.kind = 'text' OR m.why_no_turn IS NOT NULL)
    ${companyWide ? sql`AND m.why_no_turn IS NOT NULL` : sql``}
    ${match(sql`m.message_id`, messageId)}
    AND EXISTS (SELECT 1 FROM kin_chat_members c
      JOIN kin_leads l ON l.org_id = c.org_id AND l.agent_id = c.agent_id
      WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.left_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM kin_events e WHERE e.org_id = m.org_id AND json_valid(e.json)
      AND ${eventChat} = m.chat_id AND ${eventMessage} = m.message_id)
    AND NOT EXISTS (SELECT 1 FROM kin_messages a WHERE a.org_id = m.org_id
      AND a.chat_id = m.chat_id AND a.reply_to = m.message_id AND a.author_kind = 'agent' AND a.status = 'posted')`,
    sql`m.created_at`,
  );
  return [turn, event, message];
};

const when = (at: number | null) => (at === null ? null : DateTime.makeUnsafe(at));
const decodeEntry = Schema.decodeUnknownEffect(Schema.toType(KinWhyEntry));
type WhySection = "turns" | "triggers" | "chat" | "push" | "held";

// The block record can add a source here once it has stable chat and turn links.
const timelineSources = (window: WhyWindow) => [
  ...turnSources(window),
  ...triggerSources(window),
  ...pushSources(window),
  ...heldSources(window),
];

const read = Effect.fnUntraced(function* (input: WhyFilter, section: WhySection = "turns") {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const window = windowFor(sql, input, now);
  const sources =
    section === "chat"
      ? timelineSources(window)
      : section === "turns"
        ? turnSources(window)
        : section === "push"
          ? pushSources(window)
          : section === "held"
            ? [...turnSources(window, true), ...heldSources(window)]
            : triggerSources(window);
  if (sources.length === 0) return { entries: [], next: null };
  const rows = yield* sql<Row>`WITH entries AS (${sql.join(" UNION ALL ", false)(sources)}),
      page AS (SELECT * FROM entries
        ${input.noTurn === true ? sql`WHERE kind = 'message' OR code IN ${sql.in(KIN_WHY_NO_TURN_CODES)}` : sql``}
        ORDER BY at DESC, kind DESC, id DESC LIMIT ${KIN_WHY_PAGE_SIZE + 1})
    SELECT page.*, a.display_name AS agentName, p.display_name AS personName,
      t.display_name AS targetAgentName
    FROM page
    LEFT JOIN kin_agents a ON a.org_id = ${input.orgId} AND a.agent_id = page.agentId
    LEFT JOIN kin_agents t ON t.org_id = ${input.orgId} AND t.agent_id = page.targetAgentId
    LEFT JOIN kin_people p ON p.org_id = ${input.orgId} AND p.person_id = page.personId
    ORDER BY at DESC, kind DESC, id DESC`;
  const entries = yield* Effect.forEach(rows.slice(0, KIN_WHY_PAGE_SIZE), (row) =>
    decodeEntry({
      ...row,
      chatId: isChatId(row.chatId) ? row.chatId : null,
      personId: isPersonId(row.personId) ? row.personId : null,
      code: knownCode(row.code) ? row.code : "unknown",
      subject: knownSubject(row.subject) ? row.subject : null,
      at: when(row.at),
      until: when(row.until),
      startedAt: when(row.startedAt),
      endedAt: when(row.endedAt),
    }),
  );
  const last = entries.at(-1);
  return {
    entries,
    next:
      rows.length > KIN_WHY_PAGE_SIZE && last !== undefined
        ? { at: DateTime.toEpochMillis(last.at), kind: last.kind, id: last.id }
        : null,
  };
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const health = {
    budget: yield* Effect.serviceOption(KinBudget),
    pictures: yield* Effect.serviceOption(KinPictures),
    sender: yield* Effect.serviceOption(KinPushSender),
  };
  const onReader = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    effect.pipe(Effect.provideService(SqlClient.SqlClient, sql), NodeSqliteClient.readOnly);
  return KinWhy.of({
    turns: Effect.fn("KinWhy.turns")((input) => onReader(read(input, "turns"))),
    held: Effect.fn("KinWhy.held")((input) => onReader(read(input, "held"))),
    triggers: Effect.fn("KinWhy.triggers")((input) => onReader(read(input, "triggers"))),
    chat: Effect.fn("KinWhy.chat")((input) => onReader(read(input, "chat"))),
    push: Effect.fn("KinWhy.push")((input) => onReader(read(input, "push"))),
    health: Effect.fn("KinWhy.health")(function* (input) {
      const current = Option.isNone(settings)
        ? undefined
        : yield* settings.value.getSettings.pipe(Effect.orElseSucceed(() => undefined));
      return yield* onReader(readHealth(input, current, health));
    }),
  });
});

export const layer = Layer.effect(KinWhy, make);
