import { sha256Hex } from "../shortHash.ts";
import {
  type AvalonAgentId,
  AvalonChatId,
  type AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEvent,
  AvalonEventId,
  AvalonPulseOutsideLine,
  type AvalonMemoryItemId,
} from "@t3tools/contracts/avalonLead";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { redactMailSecrets } from "../connections/mailSecretGuard.ts";
import { DAY_MS, MINUTE_MS } from "../durations.ts";
import { recordQualityEvent } from "../host/qualityDaily.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { itemSource, outsideSource, stampEvent, stampReads } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { teammateScheduleSql } from "../scheduled/personal.ts";
import { hasSpaceBriefNews } from "../spaceEngine/brief/index.ts";
import {
  anchorZone,
  everyOf,
  LOOSE_AFTER_MINUTES,
  LOOSE_BEFORE_MINUTES,
  looseSpanMinutes,
  looseWindowStartAt,
  listScheduleStates,
  readSchedule,
  timeOnDayOf,
} from "../triggers/avalonSchedules.ts";
import { agentQuietUntil, personQuietUntil } from "../triggers/quietHold.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";
import { storedWorkHours } from "../triggers/quietHours.ts";
import { workingDays } from "../work/companyProfile.ts";
import { dayIn } from "../work/money.ts";
import { endOfDay } from "../work/recordRows.ts";
import { LATE_MS } from "./checkInCatchUp.ts";
import { openDeclines, reserveDeclines } from "./declines.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { leftOpen, reservedByCheckIn, reserveLeft } from "./leftForCheckIn.ts";
import { markMailLines, matchLines, outsideKey, type OutsideRead } from "./outside.ts";
import { CHECK_IN_CAP } from "./prompt.ts";
import { markTold, toldBy, untold } from "./told.ts";

const sha = sha256Hex;

/**
 * How far into its window a loose slot fires: fixed per schedule and day, so a restart that
 * works it out again lands on the same minute, and the next day lands elsewhere.
 */
export const looseOffsetMs = (
  scheduleId: string,
  slot: string,
  spanMinutes = LOOSE_BEFORE_MINUTES + LOOSE_AFTER_MINUTES,
) =>
  (Number.parseInt(sha(`${scheduleId}\0${slot}`).slice(0, 8), 16) % (spanMinutes + 1)) * MINUTE_MS;

const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);
const decodeLines = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AvalonPulseOutsideLine)),
);
const OUTSIDE_CAP = 60;

const MORNING = "checkin-morning";
const WEEKLY = "checkin-weekly";
const EVENING = "checkin-evening";
const CONVERSATION_HOLD_CAP_MS = 60 * MINUTE_MS;

/**
 * Whether the weekly brief is set to come on the company's day `day`, near `at`. Its days are the
 * host's, so its slot on the host day before or after may be the one that lands on `day`.
 */
const weeklyDue = Effect.fn("AvalonPulse.weeklyDue")(function* (
  orgId: AvalonOrgId,
  day: string,
  at: number,
  zones: { readonly host: string; readonly company: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const [weekly] = yield* listScheduleStates(sql, orgId, WEEKLY);
  if (weekly?.task === undefined || weekly.row.checkIn !== 1 || !weekly.on) return false;
  const every = everyOf(weekly.task, weekly.row.looseAt);
  if (every === undefined) return false;
  return [-1, 0, 1].some((by) => {
    const slot = timeOnDayOf(at + by * DAY_MS, zones.host, every.at);
    const weekDay = DateTime.toParts(
      DateTime.makeZonedUnsafe(slot, { timeZone: zones.host }),
    ).weekDay;
    return every.days.includes(weekDay) && dayIn(slot, zones.company) === day;
  });
});

/** A pulse event of this check-in on the company's day `day`, as the fold reads one. */
const briefOn = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, scheduleId: string, day: string) =>
  sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND tag = 'pulse'
    AND json_extract(json, '$.checkIn.scheduleId') = ${scheduleId} AND state != 'failed'
    AND json_extract(json, '$.checkIn.day') = ${day}
    AND (${scheduleId} = ${WEEKLY} OR json_extract(json, '$.checkIn.figures') = 1)
    ORDER BY event_id LIMIT 1`;

/**
 * Which brief covers this morning or weekly brief today in the company's zone: set for today, its
 * slot passed, it sent nothing of its own and the other one came (the fold in `queueCheckIn`).
 */
export const coveredToday = Effect.fn("AvalonPulse.coveredToday")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly scheduleId: string;
  /** Its days on the company's clock. */
  readonly days: ReadonlyArray<number>;
  readonly on: boolean;
  readonly nextRunAt: string | null;
  readonly zone: string;
  readonly now: number;
}) {
  const { orgId, zone, now } = input;
  if (!input.on || (input.scheduleId !== MORNING && input.scheduleId !== WEEKLY)) return undefined;
  const day = dayIn(now, zone);
  const weekDay = DateTime.toParts(DateTime.makeZonedUnsafe(now, { timeZone: zone })).weekDay;
  const next = input.nextRunAt === null ? Number.NaN : Date.parse(input.nextRunAt);
  if (!input.days.includes(weekDay) || !(next > now) || dayIn(next, zone) <= day) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [own] = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND tag = 'pulse'
    AND json_extract(json, '$.checkIn.scheduleId') = ${input.scheduleId} AND state != 'failed'
    AND json_extract(json, '$.checkIn.day') = ${day} ORDER BY event_id LIMIT 1`;
  if (own !== undefined) return undefined;
  const other = input.scheduleId === MORNING ? WEEKLY : MORNING;
  const [first] = yield* briefOn(sql, orgId, other, day);
  return first === undefined
    ? undefined
    : other === WEEKLY
      ? ("weekly" as const)
      : ("morning" as const);
});

/**
 * Whether `personId` has yet to read, in `chatId`, the last check-in `agentId` posted there: its
 * read mark is behind that post.
 */
const unreadCheckIn = Effect.fn("AvalonPulse.unreadCheckIn")(function* (
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  personId: string,
  chatId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number | null; read: number | null }>`SELECT
      (SELECT MAX(m.seq) FROM avalon_messages m WHERE m.org_id = ${orgId} AND m.chat_id = ${chatId}
        AND m.author_kind = 'agent' AND m.author_agent_id = ${agentId} AND m.status = 'posted'
        AND m.posting_wakeup_id IN (SELECT e.wakeup_id FROM avalon_events e
          WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.tag = 'pulse'
            AND e.wakeup_id IS NOT NULL AND json_extract(e.json, '$.checkIn') IS NOT NULL)) AS seq,
      (SELECT MAX(r.last_read_seq) FROM avalon_read_state r JOIN avalon_chat_members c
        ON c.org_id = r.org_id AND c.member_id = r.member_id
        WHERE r.org_id = ${orgId} AND r.chat_id = ${chatId} AND c.principal_kind = 'person'
          AND c.person_id = ${personId} AND c.left_at IS NULL) AS read`;
  return row?.seq != null && (row.read ?? 0) < row.seq;
});

/**
 * From when a check-in still waiting to go is old news: its day's end, or the person's next one from
 * this agent. A host that slept past that sends the next alone, with what this one held.
 */
const overAt = Effect.fn("AvalonPulse.checkInOverAt")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly personId: string;
  readonly scheduleId: string;
  readonly goesAt: number;
  readonly zone: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  // The morning and weekly briefs fold into each other, so neither takes the other's place.
  const pages = [MORNING, WEEKLY];
  const same = pages.includes(input.scheduleId) ? pages : [input.scheduleId];
  const [next] = yield* sql<{ at: string | null }>`SELECT MIN(s.next_run_at) AS at
    FROM (${scheduleState(sql)}) s
    WHERE s.org_id = ${input.orgId} AND s.agent_id = ${input.agentId} AND s.check_in = 1
      AND s.schedule_id NOT IN ${sql.in(same)}
      AND s.next_run_at > ${DateTime.formatIso(DateTime.makeUnsafe(input.goesAt))}
      AND CASE WHEN ${teammateScheduleSql(sql)} THEN s.said_by ELSE s.owner_person_id END
        = ${input.personId}`;
  const dayEnds = endOfDay(dayIn(input.goesAt, input.zone), input.zone);
  return next?.at == null ? dayEnds : Math.min(dayEnds, Date.parse(next.at));
});

/** Resolves the exact human audience of a check-in chat so a group chat never receives hidden items. */
const checkInAudience = Effect.fn("AvalonPulse.checkInAudience")(function* (
  orgId: AvalonOrgId,
  chatId: string,
  fallbackPerson: AvalonPersonId,
) {
  if (chatId === "") {
    return [{ personId: fallbackPerson, owner: yield* ownerLevel(orgId, fallbackPerson) }];
  }
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`;
  const ids = rows.length > 0 ? rows.map((row) => row.personId) : [fallbackPerson];
  const audience: Array<{ readonly personId: AvalonPersonId; readonly owner: boolean }> = [];
  for (const personId of ids) {
    audience.push({ personId, owner: yield* ownerLevel(orgId, personId) });
  }
  return audience;
});

/**
 * One check-in at the slot's minute: what waits in live Spaces for this chat's audience, what
 * hasn't been told yet, and (for owner-only chats) Space brief figures and outside lines.
 * Quiet when there is nothing to say; never leaks a hidden record into a group chat; once per slot.
 */
export const queueCheckIn = Effect.fn("AvalonPulse.checkIn")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly scheduleId: AvalonMemoryItemId;
  readonly title: string;
  readonly what: string;
  /** When the native task's run started: the window's start when on time, or a catch-up. */
  readonly dueAt: number;
  /** The time a loose check-in is around ("09:00"); null when it is exact. */
  readonly looseAt: string | null;
  /** A Run now tap: its own slot, at once. */
  readonly manualId?: string | undefined;
  /** The host's zone, which native slots are in. */
  readonly zone: string;
  readonly at: number;
  readonly outside: OutsideRead;
  readonly sumUp?: boolean;
  /** A teammate's own check-in: what they see, told to them, answered in their chat. */
  readonly forPerson?:
    | { readonly personId: AvalonPersonId; readonly chatId: AvalonChatId }
    | undefined;
}) {
  const queue = yield* AvalonEventQueue.AvalonEventQueue;
  const { orgId, at } = input;
  // A teammate's own check-in keeps their clock; the company's, its agent owner's.
  const company = yield* anchorZone(orgId, {
    agentId: input.agentId,
    scheduleId: input.scheduleId,
    personId: input.forPerson?.personId,
  });
  const slot = input.manualId ?? dayIn(input.dueAt, company);
  const eventIdOf = (key: string) =>
    AvalonEventId.make(`pulse-${sha(`${orgId}\0${key}`).slice(0, 32)}`);
  const dedupeKey = `checkin:${input.scheduleId}:${slot}`;
  const eventId = eventIdOf(dedupeKey);
  const sql = yield* SqlClient.SqlClient;
  const minute =
    input.looseAt !== null && input.manualId === undefined
      ? Math.max(
          at,
          looseWindowStartAt(input.dueAt, input.zone, input.looseAt) +
            looseOffsetMs(input.scheduleId, slot, looseSpanMinutes(input.looseAt)),
        )
      : undefined;
  const day = input.manualId === undefined ? dayIn(minute ?? at, company) : undefined;
  const page = day !== undefined && (input.scheduleId === MORNING || input.scheduleId === WEEKLY);
  if (page) {
    const other = input.scheduleId === MORNING ? WEEKLY : MORNING;
    const [first] = yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${orgId} AND tag = 'pulse'
      AND json_extract(json, '$.checkIn.scheduleId') = ${other} AND state != 'failed'
      AND (json_extract(json, '$.checkIn.day') = ${day}
        OR (json_extract(json, '$.checkIn.day') IS NULL AND dedupe_key = ${`checkin:${other}:${slot}`}))
      AND (${other} = ${WEEKLY} OR json_extract(json, '$.checkIn.figures') = 1)
      ORDER BY event_id LIMIT 1`;
    if (first !== undefined) return { _tag: "folded", into: other } as const;
  }
  const legacy =
    input.manualId === undefined && dayIn(input.dueAt, input.zone) !== slot
      ? eventIdOf(`checkin:${input.scheduleId}:${dayIn(input.dueAt, input.zone)}`)
      : undefined;
  const [stored] = yield* sql<{ eventId: string; notBefore: number | null; queuedAt: number }>`
    SELECT event_id AS "eventId", not_before AS "notBefore", queued_at AS "queuedAt"
    FROM avalon_events WHERE org_id = ${orgId} AND (event_id = ${eventId}
      OR (event_id = ${legacy ?? null} AND json_extract(json, '$.checkIn.day') = ${day ?? null}))
    ORDER BY event_id = ${eventId} DESC LIMIT 1`;
  if (stored !== undefined) {
    yield* recordQualityEvent(orgId, "checkin_duplicate", false);
    return {
      _tag: "duplicate",
      facts: (yield* toldBy(orgId, [stored.eventId])).size,
      outside: input.forPerson === undefined ? input.outside.lines.length : 0,
      notBefore: stored.notBefore ?? stored.queuedAt,
      zone: company,
    } as const;
  }
  if (input.manualId === undefined && (at - input.dueAt >= LATE_MS || dayIn(at, company) !== slot))
    return { _tag: "past_its_day" } as const;
  const [agent] = yield* sql<{
    owner: AvalonPersonId;
    hours: string | null;
    shared: number;
    chat: string | null;
  }>`
    SELECT a.owner_person_id AS owner, l.owner_chat_id AS chat,
      (SELECT p.work_hours_json FROM avalon_people p
        WHERE p.org_id = a.org_id AND p.person_id = a.owner_person_id) AS hours,
      EXISTS (SELECT 1 FROM avalon_chat_members m
        WHERE m.org_id = l.org_id AND m.chat_id = l.owner_chat_id AND m.left_at IS NULL
          AND m.principal_kind = 'person' AND m.person_id <> a.owner_person_id) AS shared
    FROM avalon_agents a
      LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${input.agentId} ORDER BY a.agent_id`;
  if (agent === undefined) return { _tag: "nothing_new", advanceOutsideCursor: false } as const;

  const chat =
    input.forPerson === undefined
      ? { chatId: agent.chat ?? "", shared: agent.shared === 1 }
      : { chatId: input.forPerson.chatId, shared: false };
  const audience =
    input.forPerson !== undefined
      ? [
          {
            personId: input.forPerson.personId,
            owner: yield* ownerLevel(orgId, input.forPerson.personId),
          },
        ]
      : yield* checkInAudience(orgId, chat.chatId, agent.owner);
  const owners = audience.length > 0 && audience.every((one) => one.owner);
  const ownerOnlyChat = input.forPerson === undefined && owners;

  // Connected company sources are owner-only: never posted into a teammate or mixed group chat.
  const given: OutsideRead = ownerOnlyChat ? input.outside : { lines: [], seen: [] };
  const viewer: AvalonPulse.Viewer = owners
    ? { _tag: "owner" }
    : { _tag: "people", people: audience.map((one) => one.personId) };

  const { facts } = yield* AvalonPulse.read({
    orgId,
    at,
    personId: input.forPerson?.personId ?? (chat.shared ? undefined : agent.owner),
    viewer,
    limit: "all",
  });
  const told = { orgId, personId: input.forPerson?.personId ?? agent.owner, at, zone: company };
  const heldPast =
    day === undefined
      ? []
      : yield* sql<{
          eventId: string;
          outside: string | null;
          notListed: number | null;
        }>`
          SELECT e.event_id AS "eventId", json_extract(e.json, '$.outside') AS outside,
            json_extract(e.json, '$.outsideNotListed') AS "notListed"
          FROM avalon_events e
            LEFT JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
            LEFT JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
          WHERE e.org_id = ${orgId} AND e.tag = 'pulse' AND e.state = 'queued'
            AND e.event_id <> ${eventId} AND json_extract(e.json, '$.checkIn') IS NOT NULL
            AND COALESCE(json_extract(e.json, '$.origin.personId'), a.owner_person_id)
              = ${told.personId}
            AND COALESCE(json_extract(e.json, '$.chatId'), l.owner_chat_id) = ${chat.chatId}
          ORDER BY e.event_id`;
  const outside = ownerOnlyChat
    ? [
        ...heldPast.flatMap((row) => Option.getOrElse(decodeLines(row.outside), () => [])),
        ...given.lines,
      ]
    : [];
  const mailKeys = [...new Set(outside.filter((line) => line.source === "mail").map(outsideKey))];
  const handled = new Set<string>();
  if (mailKeys.length > 0) {
    const [previous] = yield* sql<{ at: number | null }>`
      SELECT MAX(received_at) AS at FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'pulse' AND received_at <= ${at}
        AND event_id != ${eventId} AND json_extract(json, '$.checkIn') IS NOT NULL
        AND json_extract(json, '$.origin.personId') IS NULL
        AND json_extract(json, '$._outsideHeld') IS NULL`;
    for (let start = 0; start < mailKeys.length; start += 500) {
      const done = yield* sql<{ key: string }>`
        SELECT e.dedupe_key AS key FROM avalon_events e JOIN avalon_wakeups w
          ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
        WHERE e.org_id = ${orgId} AND e.tag = 'pulse' AND e.state = 'done'
          AND e.dedupe_key IN ${sql.in(mailKeys.slice(start, start + 500))}
          AND w.ended_at >= ${previous?.at ?? 0} AND w.ended_at <= ${at}
        ORDER BY e.dedupe_key`;
      for (const row of done) handled.add(row.key);
    }
  }
  const remaining = outside.filter(
    (line) => line.source !== "mail" || !handled.has(outsideKey(line)),
  );
  const matched = yield* matchLines(orgId, agent.owner, remaining);
  const byId = new Map(remaining.map((line) => [outsideKey(line), line]));
  for (const { line } of matched) byId.set(outsideKey(line), line);
  const marked = yield* markMailLines(orgId, byId.values(), given.mailThreads);
  for (const line of marked) byId.set(outsideKey(line), line);
  const sent = [...byId.values()]
    .toSorted((a, b) => Number(b.matched !== undefined) - Number(a.matched !== undefined))
    .slice(0, OUTSIDE_CAP)
    .map((line) =>
      line.source === "mail" && line.subject !== null
        ? { ...line, subject: redactMailSecrets(line.subject, { subjectMode: true }).text }
        : line,
    );
  const notListed =
    byId.size - sent.length + heldPast.reduce((sum, row) => sum + (row.notListed ?? 0), 0);
  const replacing = heldPast.map(({ eventId }) => eventId);
  const news = input.manualId !== undefined ? facts : yield* untold({ ...told, facts, replacing });
  const tell = news.slice(0, CHECK_IN_CAP);
  const candidates = yield* leftOpen(orgId, told.personId, chat, replacing);
  // What someone already heard is no reason to write again, except in a brief of the whole day.
  const wholeDay =
    input.scheduleId === WEEKLY ||
    (input.scheduleId === MORNING &&
      (storedWorkHours(agent.hours)?.days ?? (yield* workingDays(orgId))).includes(
        DateTime.toParts(DateTime.makeZonedUnsafe(minute ?? at, { timeZone: company })).weekDay,
      ));

  const commit = Effect.gen(function* () {
    const open =
      candidates.length === 0
        ? []
        : (yield* sql<{ holdId: string }>`SELECT hold_id AS "holdId" FROM avalon_held_posts
            WHERE org_id=${orgId} AND hold_id IN ${sql.in(candidates)}
              AND delivered_at IS NULL AND NOT ${reservedByCheckIn(sql, at, replacing)}`).map(
            (row) => row.holdId,
          );
    // Shared turns don't get the owner's briefing: each held message is posted in its own chat at
    // check-in time instead of counting an unrelated reply as delivery.
    const left = ownerOnlyChat ? open : [];
    const posting = ownerOnlyChat ? [] : open;
    const declines = { ...told, replacing };
    let nothingNew = false;
    if (
      tell.length === 0 &&
      sent.length === 0 &&
      left.length === 0 &&
      (yield* openDeclines(declines)).length === 0
    ) {
      const manualBrief =
        input.manualId !== undefined &&
        (input.scheduleId === MORNING ||
          input.scheduleId === WEEKLY ||
          input.scheduleId === EVENING);
      if (!manualBrief) {
        const spaceNews =
          (wholeDay || input.scheduleId === MORNING || input.scheduleId === EVENING) &&
          (yield* hasSpaceBriefNews({
            orgId,
            viewers: audience,
            at: minute ?? at,
            zone: company,
            includeFigures: ownerOnlyChat && wholeDay,
            todayOnly: !wholeDay,
            chatId: AvalonChatId.make(chat.chatId),
          }));
        nothingNew = !spaceNews && input.sumUp !== true;
      }
    }
    const quiet = { _tag: "nothing_new", advanceOutsideCursor: ownerOnlyChat } as const;
    if (nothingNew && posting.length === 0) return quiet;
    if (
      input.manualId === undefined &&
      (yield* unreadCheckIn(orgId, input.agentId, told.personId, chat.chatId))
    )
      return { _tag: "unread" } as const;
    const quietUntil =
      input.manualId !== undefined
        ? undefined
        : input.forPerson === undefined
          ? yield* agentQuietUntil(orgId, input.agentId, minute ?? at)
          : yield* personQuietUntil(orgId, input.forPerson.personId, minute ?? at);
    const notBefore = quietUntil ?? minute;
    if (
      input.scheduleId === EVENING &&
      day !== undefined &&
      notBefore !== undefined &&
      dayIn(notBefore, company) !== day
    )
      return { _tag: "past_its_day" } as const;
    if (posting.length > 0)
      yield* sql`UPDATE avalon_held_posts SET deliver_at = MIN(deliver_at, ${minute ?? at})
        WHERE org_id = ${orgId} AND hold_id IN ${sql.in(posting)}`;
    if (nothingNew) return quiet;
    const figures =
      input.scheduleId === WEEKLY ||
      (input.scheduleId === MORNING &&
        day !== undefined &&
        (yield* weeklyDue(orgId, day, minute ?? at, { host: input.zone, company })));
    const queued = yield* queue
      .enqueue(
        yield* decodeEvent({
          _tag: "pulse",
          orgId,
          eventId,
          agentId: input.agentId,
          receivedAt: DateTime.formatIso(DateTime.makeUnsafe(at)),
          dedupeKey,
          provenance: { _tag: "system" },
          factKeys: [],
          ...(input.forPerson === undefined
            ? {}
            : {
                chatId: input.forPerson.chatId,
                origin: {
                  agentId: input.agentId,
                  chatId: input.forPerson.chatId,
                  personId: input.forPerson.personId,
                },
              }),
          checkIn: {
            scheduleId: input.scheduleId,
            title: input.title.slice(0, 200),
            what: input.what.slice(0, 2000),
            slot: slot.slice(0, 200),
            ...(figures ? { figures: true } : {}),
            ...(day === undefined ? {} : { day }),
          },
          ...(sent.length === 0 ? {} : { outside: sent }),
          ...(notListed > 0 ? { outsideNotListed: notListed } : {}),
        }),
        {
          ...(notBefore === undefined ? {} : { notBefore }),
          ...(day === undefined
            ? {}
            : {
                checkInPause: {
                  until: (notBefore ?? at) + CONVERSATION_HOLD_CAP_MS,
                  overAt: yield* overAt({
                    orgId,
                    agentId: input.agentId,
                    personId: told.personId,
                    scheduleId: input.scheduleId,
                    goesAt: notBefore ?? at,
                    zone: company,
                  }),
                  ...(input.scheduleId === EVENING ? { dayEndsAt: endOfDay(day, company) } : {}),
                },
              }),
        },
      )
      .pipe(
        Effect.tap((result) =>
          result.duplicate
            ? Effect.void
            : Effect.gen(function* () {
                const schedule = yield* readSchedule(sql, orgId, input.scheduleId);
                const own = yield* itemSource(orgId, input.scheduleId, schedule?.sourceEvent);
                const held =
                  left.length === 0
                    ? []
                    : (yield* sql<{ source: string }>`SELECT r.source
                        FROM avalon_held_posts h
                        JOIN avalon_wakeup_outside_reads r
                          ON r.org_id = h.org_id AND r.wakeup_id = h.why_wakeup_id
                        WHERE h.org_id = ${orgId} AND h.hold_id IN ${sql.in(left)}
                        ORDER BY h.held_at, h.hold_id`).map((row) => row.source);
                const sources = [...(own === undefined ? [] : [own]), ...held];
                const merged =
                  sources.length <= 1
                    ? sources[0]
                    : outsideSource(sources[0]!, sources.flatMap(stampReads));
                yield* stampEvent(orgId, eventId, merged);
              }).pipe(
                Effect.andThen(markTold({ ...told, eventId, facts: tell })),
                Effect.andThen(reserveLeft({ ...told, eventId, holdIds: left })),
                Effect.andThen(reserveDeclines({ ...declines, eventId })),
                Effect.andThen(
                  heldPast.length === 0
                    ? Effect.void
                    : sql`UPDATE avalon_events SET state = 'expired' WHERE org_id = ${orgId}
                        AND event_id IN ${sql.in(heldPast.map((row) => row.eventId))}
                        AND state = 'queued'`,
                ),
              ),
        ),
        Effect.map((result) => (result.duplicate ? "duplicate" : "queued")),
        Effect.catchTags({
          AvalonEventQueueUnknownAgent: () => Effect.succeed("no_agent" as const),
          AvalonEventQueueRetiredAgent: () => Effect.succeed("no_agent" as const),
        }),
      );
    // A mixed chat didn't consume the company feed. It must not shorten the next mail lookup
    // even if everyone in that chat has owner access by then.
    if (queued === "queued" && !ownerOnlyChat && input.forPerson === undefined)
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$._outsideHeld', 1)
        WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    return {
      _tag: queued,
      advanceOutsideCursor: queued === "queued" && ownerOnlyChat,
      facts: tell.length,
      outside: sent.length,
      notBefore: notBefore ?? at,
      zone: company,
    } as const;
  });
  const result = yield* sql.withTransaction(commit);
  if (result._tag === "duplicate") yield* recordQualityEvent(orgId, "checkin_duplicate", false);
  if (result._tag === "unread") yield* recordQualityEvent(orgId, "unread_checkin_backoff", true);
  return result;
});
