import { sha256Hex } from "../shortHash.ts";
import {
  AvalonEvent,
  AvalonEventId,
  AvalonPulseOutsideLine,
  AvalonWorkHours,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonPersonId,
  type AvalonMemoryItemId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { recordQualityEvent } from "../host/qualityDaily.ts";
import { redactMailSecrets } from "../connections/mailSecretGuard.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { itemSource, stampEvent } from "../lead/OutsideContent.ts";
import {
  everyOf,
  LOOSE_AFTER_MINUTES,
  LOOSE_BEFORE_MINUTES,
  looseSpanMinutes,
  looseWindowStartAt,
  listScheduleStates,
  readSchedule,
  timeOnDayOf,
  anchorZone,
} from "../triggers/avalonSchedules.ts";
import { dayIn } from "../work/money.ts";
import { endOfDay, startOfDay } from "../work/recordRows.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { markMailLines, matchLines, outsideKey, type OutsideRead } from "./outside.ts";
import { importedSince } from "./personMorning.ts";
import { openDeclines, reserveDeclines } from "./declines.ts";
import { leftOpen, reservedByCheckIn, reserveLeft } from "./leftForCheckIn.ts";
import { markTold, toldBy, untold } from "./told.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import { sectionOfList } from "../shell/sections.ts";
import { agentQuietUntil, personQuietUntil } from "../triggers/quietHold.ts";
import { DAY_MS, MINUTE_MS } from "../durations.ts";
import { LATE_MS } from "./checkInCatchUp.ts";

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
const WEEKDAYS = [1, 2, 3, 4, 5];
const decodeHours = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonWorkHours));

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
  // Its own event: with or without figures, a brief it sent today.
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

const hasDueToday = Effect.fn("AvalonPulse.checkInDueToday")(function* (
  orgId: AvalonOrgId,
  day: string,
  zone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const shell = yield* AvalonShell.getForDisplay(orgId);
  const from = startOfDay(day, zone);
  const through = endOfDay(day, zone);
  const rows = yield* sql<{ listId: string }>`SELECT DISTINCT register_id AS "listId"
    FROM avalon_records WHERE org_id = ${orgId} AND state IN ('open', 'doing', 'waiting')
      AND (due_at BETWEEN ${from} AND ${through}
        OR (register_id = 'work' AND category = 'meeting' AND date_at BETWEEN ${from} AND ${through}))
    ORDER BY register_id`;
  return rows.some(({ listId }) => {
    const section = sectionOfList(listId);
    return section === null || AvalonShell.sectionOn(shell, section);
  });
});

/**
 * One check-in at the slot's minute: what its person hasn't been told and what is new outside.
 * With nothing untold a slot can skip; Run now tells every open fact. `slot`, the day it came
 * due on its person's clock (`anchorZone`), keys the event; `day`, the day it fires on that clock,
 * is what the fold and the evening go by.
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
  // The company's connected sources are the owner level's: never in a teammate's check-in.
  const given: OutsideRead =
    input.forPerson === undefined ? input.outside : { lines: [], seen: [] };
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
  // The minute is picked in the window as it stands that day, never from a late start: a run
  // that starts after its minute fires at once.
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
  // The same slot fired again, as after a restart: its stored event and minute stand. One keyed
  // by the host's day before slots were its person's stands too, for the same day.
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
      outside: given.lines.length,
      notBefore: stored.notBefore ?? stored.queuedAt,
      zone: company,
    } as const;
  }
  // A slot caught up too late, or once its own day is over on its person's clock, isn't sent.
  if (input.manualId === undefined && (at - input.dueAt >= LATE_MS || dayIn(at, company) !== slot))
    return { _tag: "past_its_day" } as const;
  const [agent] = yield* sql<{
    owner: AvalonPersonId;
    hours: string | null;
    shared: number;
    chat: string | null;
  }>`
    SELECT a.owner_person_id AS owner, p.work_hours_json AS hours, l.owner_chat_id AS chat,
      EXISTS (SELECT 1 FROM avalon_chat_members m
        WHERE m.org_id = l.org_id AND m.chat_id = l.owner_chat_id AND m.left_at IS NULL
          AND m.principal_kind = 'person' AND m.person_id <> a.owner_person_id) AS shared
    FROM avalon_agents a LEFT JOIN avalon_people p ON p.org_id = a.org_id AND p.person_id = a.owner_person_id
      LEFT JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${input.agentId} ORDER BY a.agent_id`;
  if (agent === undefined) return { _tag: "nothing_new" } as const;
  // Where it is told: a teammate's own in their chat, the company's in its agent owner's.
  const chat =
    input.forPerson === undefined
      ? { chatId: agent.chat ?? "", shared: agent.shared === 1 }
      : { chatId: input.forPerson.chatId, shared: false };
  // Only open facts: one in hand or set aside is not news, and comes back as news when it ends.
  const read = yield* AvalonPulse.read({
    orgId,
    at,
    personId: input.forPerson?.personId ?? (agent.shared ? undefined : agent.owner),
    viewer:
      input.forPerson === undefined
        ? { _tag: "owner" }
        : { _tag: "people", people: [input.forPerson.personId] },
    limit: 200,
  });
  const facts = read.facts;
  const told = { orgId, personId: input.forPerson?.personId ?? agent.owner, at, zone: company };
  // Check-ins still waiting to be told to the same person in the same chat, whichever slot: this
  // one goes instead, with their news, so they never come one after another.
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
  const theirs = yield* toldBy(
    orgId,
    heldPast.map((row) => row.eventId),
  );
  const outside = [
    ...heldPast.flatMap((row) => Option.getOrElse(decodeLines(row.outside), () => [])),
    ...given.lines,
  ];
  const mailKeys = [...new Set(outside.filter((line) => line.source === "mail").map(outsideKey))];
  const handled = new Set<string>();
  if (mailKeys.length > 0) {
    const [previous] = yield* sql<{ at: number | null }>`
      SELECT MAX(received_at) AS at FROM avalon_events
      WHERE org_id = ${orgId} AND tag = 'pulse' AND received_at <= ${at}
        AND event_id != ${eventId} AND json_extract(json, '$.checkIn') IS NOT NULL
        -- The company's check-ins only: a teammate's own never moves the owner's mail window.
        AND json_extract(json, '$.origin.personId') IS NULL`;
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
  const matched = yield* matchLines(
    orgId,
    remaining.filter((line) => line.source === "calendar"),
  );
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
  const open =
    input.manualId !== undefined
      ? undefined
      : new Set((yield* untold({ ...told, facts })).map((fact) => fact.key));
  const fresh = facts.filter(
    (fact) => open === undefined || open.has(fact.key) || theirs.has(fact.key),
  );
  // An imported deal's facts wait for the next morning's page: an import is not news by itself.
  const imported =
    input.scheduleId === MORNING || input.manualId !== undefined
      ? new Set<string>()
      : yield* importedSince(orgId, fresh, startOfDay(dayIn(at, company), company));
  const tell = fresh.filter(
    (fact) => fact.subject.recordId === undefined || !imported.has(fact.subject.recordId),
  );
  const candidates = yield* leftOpen(orgId, told.personId, chat);
  // The fallback can post while we prepare. Recheck the selected lines in the same
  // transaction as the empty-check, enqueue and reservation so we never wake for a lost race.
  const commit = Effect.gen(function* () {
    const left =
      candidates.length === 0
        ? []
        : (yield* sql<{ holdId: string }>`SELECT hold_id AS "holdId" FROM avalon_held_posts
            WHERE org_id=${orgId} AND hold_id IN ${sql.in(candidates)}
              AND delivered_at IS NULL AND NOT ${reservedByCheckIn(sql)}`).map((row) => row.holdId);
    const declines = { ...told, replacing: heldPast.map(({ eventId }) => eventId) };
    if (
      tell.length === 0 &&
      sent.length === 0 &&
      left.length === 0 &&
      input.scheduleId !== WEEKLY &&
      (yield* openDeclines(declines)).length === 0
    ) {
      const weekDay = DateTime.toParts(
        DateTime.makeZonedUnsafe(minute ?? at, { timeZone: company }),
      ).weekDay;
      const workingMorning =
        input.scheduleId === MORNING &&
        (Option.getOrUndefined(decodeHours(agent.hours))?.days ?? WEEKDAYS).includes(weekDay);
      const manualBrief =
        day === undefined && (input.scheduleId === MORNING || input.scheduleId === EVENING);
      if (!workingMorning && !manualBrief) {
        const due =
          day !== undefined && (input.scheduleId === MORNING || input.scheduleId === EVENING)
            ? yield* hasDueToday(orgId, day, company)
            : false;
        if (!due && input.sumUp !== true) return { _tag: "nothing_new" } as const;
      }
    }
    // Its person hasn't read this agent's last check-in there: nothing more piles on until they do,
    // and what this one would tell stays untold for the next one after they have.
    if (
      input.manualId === undefined &&
      (yield* unreadCheckIn(orgId, input.agentId, told.personId, chat.chatId))
    )
      return { _tag: "unread" } as const;
    // Nobody asked for it: one that lands in the owner's quiet hours waits for them to end.
    const quietUntil =
      input.manualId !== undefined
        ? undefined
        : input.forPerson === undefined
          ? yield* agentQuietUntil(orgId, input.agentId, minute ?? at)
          : yield* personQuietUntil(orgId, input.forPerson.personId, minute ?? at);
    const notBefore = quietUntil ?? minute;
    // The evening summary sums up its own day; held past it, it isn't sent.
    if (
      input.scheduleId === EVENING &&
      day !== undefined &&
      notBefore !== undefined &&
      dayIn(notBefore, company) !== day
    )
      return { _tag: "past_its_day" } as const;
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
                // From when it first comes due: its minute, or the end of the quiet hours it waits out.
                checkInPause: {
                  until: (notBefore ?? at) + CONVERSATION_HOLD_CAP_MS,
                  ...(input.scheduleId === EVENING ? { dayEndsAt: endOfDay(day, company) } : {}),
                },
              }),
        },
      )
      .pipe(
        Effect.tap((result) =>
          result.duplicate
            ? Effect.void
            : readSchedule(sql, orgId, input.scheduleId).pipe(
                Effect.flatMap((schedule) =>
                  itemSource(orgId, input.scheduleId, schedule?.sourceEvent),
                ),
                Effect.flatMap((source) => stampEvent(orgId, eventId, source)),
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
    return {
      _tag: queued,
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
