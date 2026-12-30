import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonPulseFact } from "@t3tools/contracts/avalonPulse";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { dayIn } from "../work/money.ts";
import { isDeclineKey } from "./declines.ts";
import { checkInOver, isLeftKey, LEFT, settleLeft } from "./leftForCheckIn.ts";
import { HOUR_MS, DAY_MS } from "../durations.ts";

const MAX_FAILED_ATTEMPTS = 3;

const lateReminder = (fact: AvalonPulseFact, zone: string) =>
  `Still open since ${dayIn(DateTime.toEpochMillis(fact.since), zone)}.`;

const unitMs = (unit: string) => (unit === "hours" ? HOUR_MS : unit === "days" ? DAY_MS : 0);

/** An item coming due (`*:soon=<day>`), told once on its day. */
const entryDueSoon = (fact: Pick<AvalonPulseFact, "sense" | "key">) =>
  fact.sense === "entry_late" && fact.key.includes(":soon=");
const comingDue = (fact: AvalonPulseFact) => entryDueSoon(fact) || fact.key.includes(":soon=");

/** The band `hours` late falls in, in days, told again at each: 0, then 3 days, 7, then weekly. */
const lateBandDays = (hours: number) => {
  const days = Math.floor(hours / 24);
  return days < 3 ? 0 : days < 7 ? 3 : Math.floor(days / 7) * 7;
};

/** How late an overdue wait is, in bands it is told again at: 3 days, 7, then weekly. */
const lateBand = (fact: AvalonPulseFact) => {
  const late = fact.sense === "entry_late" && !entryDueSoon(fact);
  if (!late || fact.measure?.unit !== "hours") return 0;
  return lateBandDays(fact.measure.value);
};

/** Whether a coming-due fact falls due on `at`'s day in `zone`. */
const dueToday = (fact: AvalonPulseFact, at: number, zone: string) => {
  if (!comingDue(fact) || fact.measure === undefined) return false;
  const ms = unitMs(fact.measure.unit);
  return ms > 0 && dayIn(at + Math.max(0, fact.measure.value) * ms, zone) === dayIn(at, zone);
};

export const SHELL_QUIET_EVENT_PREFIX = "shell:quiet:";

/** A told row's party: a person by id, an agent as `agent:<id>`. */
export const agentParty = (agentId: AvalonAgentId) => `agent:${agentId}`;

/**
 * What a told fact is compared on, from its own fields: its late band, stage, threshold crossings,
 * and due day. Only open facts are told, so who has one in hand is never part of it.
 */
export const factSig = (fact: AvalonPulseFact, at: number, zone: string) => {
  const m = fact.measure;
  if (fact.sense === "sense_overflow" && m !== undefined) return `count:${m.value}`;
  const age = lateBand(fact);
  const band =
    age > 0
      ? `late:${age}`
      : fact.stage !== undefined
        ? fact.stage
        : m === undefined ||
            comingDue(fact) ||
            fact.sense === "entry_late" ||
            fact.sense === "entry_check" ||
            m.threshold <= 0
          ? ""
          : String(Math.floor(m.value / m.threshold));
  // "open" stays so rows told before holds left the signature still match.
  return `${band}|open|${dueToday(fact, at, zone) ? `due:${dayIn(at, zone)}` : ""}`;
};

/**
 * How many of the facts check-in `eventId` was given its failures now reserve (`untold`), so no
 * later check-in tells them: three failed check-ins in a row on the same signature.
 */
export const reservedByFailures = Effect.fn("AvalonPulse.reservedByFailures")(function* (
  orgId: AvalonOrgId,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT t.fact_key AS key FROM avalon_pulse_told t
    WHERE t.org_id = ${orgId} AND t.event_id = ${eventId}
      AND (SELECT COUNT(*) FROM avalon_pulse_told u
        JOIN avalon_events e ON e.org_id = u.org_id AND e.event_id = u.event_id
        WHERE u.org_id = t.org_id AND u.person_id = t.person_id AND u.fact_key = t.fact_key
          AND u.sig = t.sig AND e.state = 'failed') >= ${MAX_FAILED_ATTEMPTS}
    ORDER BY t.fact_key`;
  // A line left for the check-in is no fact: a later check-in takes it again (`leftOpen`).
  return rows.filter((row) => !isLeftKey(row.key)).length;
});

/**
 * A fact a notice only counted ("and 6 more"): not told, so it is named later, but not posted
 * again the day it was counted (`untold`).
 */
const countedSig = (at: number, zone: string) => `counted:${dayIn(at, zone)}`;

/**
 * Delivered events, and pending ones that can still go, reserve their signature. Three terminal
 * failures reserve it too.
 */
export const untold = Effect.fn("AvalonPulse.untold")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly facts: ReadonlyArray<AvalonPulseFact>;
  readonly at: number;
  readonly zone: string;
  readonly anyState?: boolean | undefined;
  /** A pending or failed event does not stand in for a quiet delivery marker. */
  readonly deliveredOnly?: true;
  /** Waiting events the one asking takes the place of: what only they reserve is untold. */
  readonly replacing?: ReadonlyArray<string>;
}) {
  if (input.facts.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const replacing = input.replacing ?? [];
  const told = new Map<string, Set<string>>();
  const heardLate = new Set<string>();
  const delivered = sql`(e.state = 'done' OR (e.event_id IS NULL
    AND t.event_id NOT LIKE ${`${SHELL_QUIET_EVENT_PREFIX}%`}))`;
  const counted = input.deliveredOnly
    ? sql`(e.event_id IS NULL OR e.state = 'done')`
    : input.anyState
      ? sql`(e.state IS NULL OR e.state != 'failed')`
      : sql`(t.event_id LIKE ${`${SHELL_QUIET_EVENT_PREFIX}%`}
          OR (e.state IN ('queued', 'claimed', 'done') AND NOT ${checkInOver(sql, input.at)}))`;
  const keys = input.facts.map((fact) => fact.key);
  const countedToday = countedSig(input.at, input.zone);
  for (let start = 0; start < keys.length; start += 500) {
    const rows = yield* sql<{ key: string; sig: string; delivered: number }>`
      SELECT key, sig, delivered FROM (
        SELECT t.fact_key AS key, t.sig, t.told_at, t.rowid AS seq,
          ${delivered} AS delivered, ${counted} AS counted,
          COUNT(CASE WHEN e.state = 'failed' THEN 1 END)
            OVER (PARTITION BY t.fact_key, t.sig) AS failures
        FROM avalon_pulse_told t LEFT JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
        WHERE t.org_id = ${input.orgId} AND t.person_id = ${input.personId}
          AND t.fact_key IN ${sql.in(keys.slice(start, start + 500))}
          ${replacing.length === 0 ? sql`` : sql`AND t.event_id NOT IN ${sql.in(replacing)}`}
      ) WHERE counted OR (${input.deliveredOnly !== true} AND failures >= ${MAX_FAILED_ATTEMPTS})
      ORDER BY key, told_at DESC, seq DESC`;
    for (const row of rows) {
      if (row.sig.startsWith("counted:")) {
        if (row.sig === countedToday)
          told.set(row.key, (told.get(row.key) ?? new Set()).add(row.sig));
        continue;
      }
      if (row.delivered === 1 && !row.sig.startsWith("handled:")) heardLate.add(row.key);
      // The count can go down and back up while the same fact stays open.
      if (row.key.startsWith("sense_overflow:") && told.has(row.key)) continue;
      told.set(row.key, (told.get(row.key) ?? new Set()).add(row.sig));
    }
  }
  return input.facts.flatMap((fact) => {
    const signatures = told.get(fact.key);
    if (fact.sense === "sense_overflow" && fact.measure !== undefined) {
      const last = signatures?.values().next().value;
      if (last?.startsWith("count:") && Math.abs(Number(last.slice(6)) - fact.measure.value) < 10)
        return [];
    } else if (
      signatures?.has(factSig(fact, input.at, input.zone)) ||
      signatures?.has(countedToday)
    )
      return [];
    return [
      lateBand(fact) > 0 && heardLate.has(fact.key)
        ? { ...fact, lateReminder: lateReminder(fact, input.zone) }
        : fact,
    ];
  });
});

/**
 * Which of `keys` this person was told, whatever it was worded on, or had counted for them today:
 * what a reminder that comes once must not say again.
 */
export const toldKeys = Effect.fn("AvalonPulse.toldKeys")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly keys: ReadonlyArray<string>;
  readonly at: number;
  readonly zone: string;
}) {
  const told = new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  for (let start = 0; start < input.keys.length; start += 500)
    for (const { key } of yield* sql<{ key: string }>`SELECT DISTINCT t.fact_key AS key
      FROM avalon_pulse_told t
        LEFT JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
      WHERE t.org_id = ${input.orgId} AND t.person_id = ${input.personId}
        AND t.fact_key IN ${sql.in(input.keys.slice(start, start + 500))}
        AND (e.state IS NULL OR e.state <> 'failed')
        AND (t.sig NOT GLOB 'counted:*' OR t.sig = ${countedSig(input.at, input.zone)})`)
      told.add(key);
  return told;
});

/** A wake's late-task facts that entered a new band after an earlier delivery. */
export const lateReminders = Effect.fn("AvalonPulse.lateReminders")(function* (
  orgId: AvalonOrgId,
  events: ReadonlyArray<string>,
  facts: ReadonlyArray<AvalonPulseFact>,
  zone: string,
) {
  const late = new Map(facts.filter((fact) => lateBand(fact) > 0).map((fact) => [fact.key, fact]));
  if (events.length === 0 || late.size === 0) return new Map<string, string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT DISTINCT t.fact_key AS key
    FROM avalon_pulse_told t
    WHERE t.org_id = ${orgId} AND t.event_id IN ${sql.in(events)} AND t.sig GLOB 'late:*'
      AND t.fact_key IN ${sql.in([...late.keys()])}
      AND (SELECT previous.sig
        FROM avalon_pulse_told previous
        LEFT JOIN avalon_events e ON e.org_id = previous.org_id AND e.event_id = previous.event_id
        WHERE previous.org_id = t.org_id AND previous.person_id = t.person_id
          AND previous.fact_key = t.fact_key AND previous.rowid < t.rowid
          AND previous.sig NOT GLOB 'handled:*' AND previous.sig NOT GLOB 'counted:*'
          AND (e.state = 'done' OR (e.event_id IS NULL
            AND previous.event_id NOT LIKE ${`${SHELL_QUIET_EVENT_PREFIX}%`}))
        ORDER BY previous.told_at DESC, previous.rowid DESC LIMIT 1) != t.sig
    ORDER BY t.fact_key`;
  return new Map(rows.map(({ key }) => [key, lateReminder(late.get(key)!, zone)]));
});

/** Marks `facts` told to `personId` (or `agentParty`) by the event `eventId`. */
export const markTold = Effect.fn("AvalonPulse.markTold")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly eventId: string;
  readonly facts: ReadonlyArray<AvalonPulseFact>;
  readonly at: number;
  readonly zone: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const fact of input.facts)
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${input.orgId}, ${input.personId}, ${fact.key}, ${input.eventId},
        ${factSig(fact, input.at, input.zone)}, ${input.at})
      ON CONFLICT DO NOTHING`;
});

/** Facts notice `eventId` only counted: untold, and quiet for the rest of the day. */
export const markCounted = Effect.fn("AvalonPulse.markCounted")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly eventId: string;
  readonly facts: ReadonlyArray<AvalonPulseFact>;
  readonly at: number;
  readonly zone: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const fact of input.facts)
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${input.orgId}, ${input.personId}, ${fact.key}, ${input.eventId},
        ${countedSig(input.at, input.zone)}, ${input.at})
      ON CONFLICT DO NOTHING`;
});

/** The facts a check-in event was given to tell. */
export const toldBy = Effect.fn("AvalonPulse.toldBy")(function* (
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<string>,
) {
  if (eventIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ key: string }>`SELECT DISTINCT fact_key AS key FROM avalon_pulse_told
    WHERE org_id = ${orgId} AND event_id IN ${sql.in(eventIds)} ORDER BY fact_key`;
  return new Set(rows.map((row) => row.key));
});

/** Retain a check-in's reservation while recording which wake-up handled the fact. */
export const checkInHandling = Effect.fn("AvalonPulse.checkInHandling")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly agentId: AvalonAgentId;
  readonly factKey: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ event_id: string }>`UPDATE avalon_events AS e
    SET json = json_set(json, '$._handledPulse', json_patch(
      COALESCE(json_extract(json, '$._handledPulse'), '{}'),
      json_object(${input.factKey}, ${input.wakeupId})))
    WHERE e.org_id = ${input.orgId} AND e.agent_id = ${input.agentId}
      AND e.wakeup_id = ${input.wakeupId} AND e.state = 'claimed' AND e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NOT NULL
      AND EXISTS (SELECT 1 FROM avalon_pulse_told t WHERE t.org_id = e.org_id
        AND t.event_id = e.event_id AND t.fact_key = ${input.factKey})
    RETURNING event_id`;
});

/** What a check-in's turn said in its own chat: the posts that tell what it was offered. */
const checkInSaid = (
  sql: SqlClient.SqlClient,
  input: { readonly orgId: AvalonOrgId; readonly wakeupId: string; readonly chatId: string },
) =>
  sql<{ text: string; automated: number }>`WITH posts AS (
      SELECT m.message_id, m.widget_id, m.body,
        (COALESCE(m.client_message_id, '') GLOB ${`*${STORED_ID.page}`} || w.wakeup_id
          OR COALESCE(m.client_message_id, '') GLOB '*avalon-spaces:' || w.wakeup_id) AS automated
      FROM avalon_wakeups w JOIN avalon_messages m ON m.org_id = w.org_id AND m.author_agent_id = w.agent_id
      WHERE w.org_id = ${input.orgId} AND w.wakeup_id = ${input.wakeupId}
        AND m.chat_id = ${input.chatId} AND m.author_kind = 'agent' AND m.status = 'posted'
        AND m.posting_wakeup_id = w.wakeup_id
        AND COALESCE(m.client_message_id, '') NOT GLOB ${`*${STORED_ID.week}`} || w.wakeup_id || ':*'
      ) SELECT body AS text, automated FROM posts WHERE trim(body) <> ''
      UNION ALL
      SELECT part.value AS text, p.automated FROM posts p JOIN avalon_widgets g
        ON g.org_id = ${input.orgId} AND g.chat_id = ${input.chatId}
        AND (g.message_id = p.message_id OR g.widget_id = p.widget_id)
      CROSS JOIN json_tree(g.state_json) part WHERE part.type = 'text' AND trim(part.value) <> ''
      UNION ALL
      SELECT json_extract(name.value, '$.key') AS text, p.automated FROM posts p JOIN avalon_message_names n
        ON n.org_id = ${input.orgId} AND n.message_id = p.message_id
      CROSS JOIN json_each(n.names_json) name
      ORDER BY text`;

/** Which of `facts` a turn's posts name: by key, or a title of four letters or more. */
const namedIn = (
  facts: ReadonlyArray<AvalonPulseFact>,
  texts: ReadonlyArray<{ readonly text: string; readonly automated: number }>,
) => {
  const spoken = texts
    .filter((post) => !post.automated)
    .map(({ text }) => text.toLowerCase())
    .join("\n");
  const named = new Set<string>();
  for (const fact of facts) {
    const key = RegExp.escape(fact.subject.key.toLowerCase());
    const mentioned = new RegExp(`(?<![\\p{L}\\p{N}_])${key}(?![\\p{L}\\p{N}_])`, "u");
    const title = fact.subject.title.trim().toLowerCase();
    if (mentioned.test(spoken) || (title.length >= 4 && spoken.includes(title)))
      named.add(fact.key);
  }
  return named;
};

export const settleCheckInTold = Effect.fn("AvalonPulse.settleCheckInTold")(function* <E>(input: {
  readonly orgId: AvalonOrgId;
  readonly wakeupId: AvalonWakeupId;
  readonly chatId: AvalonChatId;
  readonly completed: boolean;
  readonly readFacts: (
    keys: ReadonlySet<string>,
  ) => Effect.Effect<ReadonlyArray<AvalonPulseFact>, E, SqlClient.SqlClient>;
}) {
  if (!input.completed) return;
  const { orgId, wakeupId, chatId } = input;
  const sql = yield* SqlClient.SqlClient;
  // An agent woken for a fact also marks it told to its owner (`AvalonPulse`): what its posts never
  // named goes back to the owner's check-ins, while the agent's own row keeps it from waking again.
  const mirrored = yield* sql<{ key: string }>`SELECT DISTINCT t.fact_key AS key
    FROM avalon_events e JOIN avalon_pulse_told t ON t.org_id = e.org_id AND t.event_id = e.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NULL AND t.person_id NOT GLOB 'agent:*'
      AND EXISTS (SELECT 1 FROM avalon_pulse_told a WHERE a.org_id = t.org_id
        AND a.event_id = t.event_id AND a.fact_key = t.fact_key AND a.person_id GLOB 'agent:*')
    ORDER BY t.fact_key`;
  if (mirrored.length > 0) {
    const named = namedIn(
      yield* input.readFacts(new Set(mirrored.map((row) => row.key))),
      yield* checkInSaid(sql, { orgId, wakeupId, chatId }),
    );
    const unnamed = mirrored.map((row) => row.key).filter((key) => !named.has(key));
    if (unnamed.length > 0)
      yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId}
        AND person_id NOT GLOB 'agent:*' AND fact_key IN ${sql.in(unnamed)}
        AND event_id IN (SELECT e.event_id FROM avalon_events e WHERE e.org_id = ${orgId}
          AND e.wakeup_id = ${wakeupId} AND e.tag = 'pulse'
          AND json_extract(e.json, '$.checkIn') IS NULL)`;
  }
  const offered = yield* sql<{ key: string; handled: number }>`SELECT DISTINCT t.fact_key AS key,
      EXISTS (SELECT 1 FROM json_each(e.json, '$._handledPulse')
        WHERE key = t.fact_key AND value = ${wakeupId}) AS handled
    FROM avalon_events e JOIN avalon_pulse_told t ON t.org_id = e.org_id AND t.event_id = e.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId} AND e.tag = 'pulse'
      AND json_extract(e.json, '$.checkIn') IS NOT NULL
    ORDER BY t.fact_key`;
  if (offered.length === 0) return;
  const texts = yield* checkInSaid(sql, { orgId, wakeupId, chatId });
  const said = texts.filter((post) => !post.automated);
  const keys = new Set(offered.map((row) => row.key));
  const factKeys = new Set([...keys].filter((key) => !isLeftKey(key) && !isDeclineKey(key)));
  // Left for this check-in by someone (`leftForCheckIn.ts`): told when it posted at all.
  const left = texts.length > 0 ? [...keys].filter(isLeftKey) : [];
  const named = new Set<string>([
    ...left,
    ...(texts.length === 0 ? [] : [...keys].filter(isDeclineKey)),
    ...(texts.length > 0 && factKeys.size > 0
      ? namedIn(yield* input.readFacts(factKeys), texts)
      : []),
  ]);
  const handled =
    said.length > 0
      ? offered.filter((row) => row.handled === 1 && !named.has(row.key)).map((row) => row.key)
      : [];
  const kept = new Set([...named, ...handled]);
  const omitted = [...keys].filter((key) => !kept.has(key));
  const rows = sql`org_id = ${orgId} AND event_id IN (
    SELECT e.event_id FROM avalon_events e WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId}
      AND e.tag = 'pulse' AND json_extract(e.json, '$.checkIn') IS NOT NULL)`;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (omitted.length > 0)
        yield* sql`DELETE FROM avalon_pulse_told WHERE ${rows} AND fact_key IN ${sql.in(omitted)}`;
      // A fact taken in hand is news again when its hold expires, unless it was also named.
      if (handled.length > 0)
        yield* sql`UPDATE avalon_pulse_told SET sig = 'handled:' || sig WHERE ${rows}
        AND fact_key IN ${sql.in(handled)} AND sig NOT GLOB 'handled:*'`;
      yield* settleLeft({ orgId, keys: left });
    }),
  );
});

/**
 * What a check-in reserved but never settled: its turn ended without settling (a restart after it
 * posted, a stopped turn). Once that turn has truly ended, as settling would: told if it said so in
 * its chat, else given back for the sweep or the next check-in.
 */
export const settleStranded = Effect.fn("AvalonPulse.settleStranded")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const cut = yield* sql<{ wakeupId: AvalonWakeupId; chatId: AvalonChatId }>`SELECT DISTINCT
      w.wakeup_id AS "wakeupId", COALESCE(w.reply_chat_id, l.owner_chat_id) AS "chatId"
    FROM avalon_wakeups w
      -- Swept every minute: CROSS JOIN and the + start at the week's turns, not at every event or turn.
      CROSS JOIN avalon_events e ON e.org_id = w.org_id AND e.wakeup_id = w.wakeup_id
      JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id
    WHERE w.org_id = ${orgId} AND w.status NOT IN ('running', 'completed')
      AND w.started_at > ${now - 30 * DAY_MS} AND e.tag = 'pulse' AND e.state = 'done'
      AND json_extract(e.json, '$.checkIn') IS NOT NULL AND json_extract(e.json, '$._settled') IS NULL
    ORDER BY +w.wakeup_id`;
  for (const turn of cut)
    yield* Effect.gen(function* () {
      // AvalonPulse imports this file.
      const { read } = yield* Effect.promise(() => import("./AvalonPulse.ts"));
      yield* settleCheckInTold({
        orgId,
        ...turn,
        completed: true,
        readFacts: (factKeys) =>
          read({
            orgId,
            at: now,
            viewer: { _tag: "owner" },
            includeHandled: true,
            factKeys,
            limit: 200,
          }).pipe(Effect.map(({ facts }) => facts)),
      });
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$._settled', 1)
        WHERE org_id = ${orgId} AND wakeup_id = ${turn.wakeupId} AND tag = 'pulse' AND state = 'done'`;
    }).pipe(
      // One turn that can't be read now is tried again; the lines after it still go out.
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("Avalon couldn't settle a check-in that was cut off", {
              wakeupId: turn.wakeupId,
              cause,
            }),
      ),
    );
  // A stop marks its events done before the interrupt, which can fail and give the turn back.
  const ended = sql`e.state = 'done' AND NOT EXISTS (SELECT 1 FROM avalon_wakeups w
    WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id AND w.status = 'running')`;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      const rows = yield* sql<{
        holdId: string;
        eventId: string;
        wakeupId: string | null;
        chatId: string | null;
      }>`SELECT h.hold_id AS "holdId", e.event_id AS "eventId", e.wakeup_id AS "wakeupId",
          COALESCE(w.reply_chat_id, l.owner_chat_id) AS "chatId"
        FROM avalon_held_posts h
        JOIN avalon_pulse_told t ON t.org_id = h.org_id AND t.fact_key = ${LEFT} || h.hold_id
        JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
        LEFT JOIN avalon_wakeups w ON w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id
        LEFT JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
        WHERE h.org_id = ${orgId} AND h.delivered_at IS NULL AND ${ended}
        ORDER BY h.hold_id, e.event_id`;
      const told = new Set<string>();
      for (const row of rows)
        if (
          row.wakeupId !== null &&
          row.chatId !== null &&
          (yield* checkInSaid(sql, { orgId, wakeupId: row.wakeupId, chatId: row.chatId })).length >
            0
        )
          told.add(row.holdId);
      if (told.size > 0)
        yield* sql`UPDATE avalon_held_posts SET delivered_at = ${now}
          WHERE org_id = ${orgId} AND hold_id IN ${sql.in([...told])} AND delivered_at IS NULL`;
      for (const row of rows)
        if (!told.has(row.holdId))
          yield* sql`DELETE FROM avalon_pulse_told WHERE org_id = ${orgId} AND event_id = ${row.eventId}
            AND fact_key = ${`${LEFT}${row.holdId}`}`;
    }),
  );
});
