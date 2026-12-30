import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { relayPrefix } from "../reply/promises.ts";
import { ownerZone } from "../work/recordRows.ts";
import { validZone } from "../runtime/NotificationPolicy.ts";
import { DAY_MS } from "../durations.ts";
import { scheduleState } from "../triggers/scheduleLive.ts";
import { teammateScheduleSql } from "../scheduled/personal.ts";

/**
 * A relay left for its person's next check-in instead of sent (`avalon_relay` with checkIn): a held
 * line (`avalon_held_posts`) that the check-in reserves in its told ledger, is given to tell, and
 * closes once it posted. Untold a day after the check-in it waited for, it posts as the relay.
 */

/** The told key a check-in reserves a left line by. */
export const LEFT = "left:";
export const isLeftKey = (key: string) => key.startsWith(LEFT);
const holdOf = (key: string) => key.slice(LEFT.length);

/** The held kind of a relay left for a check-in, so it still counts as this turn's relay. */
export const leftKind = (wakeupId: string, hash: string) =>
  `${relayPrefix(wakeupId)}checkin-${hash}`;
const LEFT_KIND = `${STORED_ID.relay}*:checkin-*`;

/** Whether the queued check-in event `e` is old news by `now`: no turn takes it any more. */
export const checkInOver = (sql: SqlClient.SqlClient, now: number) =>
  sql`(e.state = 'queued' AND COALESCE(json_extract(e.json, '$._checkInPause.overAt') <= ${now}, 0))`;

/**
 * Whether an `avalon_held_posts` row is reserved by a check-in that ran, is running or can still
 * go, other than those `replacing` names, whose place the one asking takes.
 */
export const reservedByCheckIn = (
  sql: SqlClient.SqlClient,
  now: number,
  replacing: ReadonlyArray<string> = [],
) =>
  sql`EXISTS (SELECT 1 FROM avalon_pulse_told t JOIN avalon_events e
    ON e.org_id = t.org_id AND e.event_id = t.event_id
    WHERE t.org_id = avalon_held_posts.org_id AND t.fact_key = ${LEFT} || avalon_held_posts.hold_id
      AND e.state IN ('queued', 'claimed', 'done') AND NOT ${checkInOver(sql, now)}
      ${replacing.length === 0 ? sql`` : sql`AND e.event_id NOT IN ${sql.in(replacing)}`})`;

/**
 * The next run of a check-in that is on and reaches `personId` (an agent owner's company
 * check-ins, or a teammate's own), whichever agent runs it, on that person's clock.
 */
export const nextCheckIn = Effect.fn("AvalonLeftForCheckIn.next")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ title: string; at: string; zone: string | null }>`SELECT s.title,
      s.next_run_at AS at, p.time_zone AS zone
    FROM (${scheduleState(sql)}) s
    LEFT JOIN avalon_people p ON p.org_id = s.org_id AND p.person_id = ${personId}
    WHERE s.org_id = ${orgId} AND s.check_in = 1 AND s.next_run_at IS NOT NULL
      AND CASE WHEN ${teammateScheduleSql(sql)} THEN s.said_by ELSE s.owner_person_id END
        = ${personId}
    ORDER BY s.next_run_at, s.schedule_id LIMIT 1`;
  const at = row === undefined ? Number.NaN : Date.parse(row.at);
  if (row === undefined || !Number.isFinite(at)) return undefined;
  const zone = validZone(row.zone) ?? (yield* ownerZone(orgId));
  const now = yield* Clock.currentTimeMillis;
  return {
    title: row.title,
    when: formatAvalonWhen(Math.max(at, now), "dayTime", { zone, locale: AVALON_TEXT_LOCALE }),
    // The day after it, untold, it is posted as the relay it is.
    fallbackAt: Math.max(at, now) + DAY_MS,
  };
});

/**
 * The lines any agent left for `personId` that no check-in has taken yet. A check-in in a chat
 * someone else is in takes only the lines left in that chat: another agent's direct chat with the
 * person stays private to them. One that takes the place of waiting check-ins (`replacing`) takes
 * their lines too.
 */
export const leftOpen = Effect.fn("AvalonLeftForCheckIn.open")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  into: { readonly chatId: string; readonly shared: boolean },
  replacing?: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* sql<{ holdId: string }>`SELECT hold_id AS "holdId" FROM avalon_held_posts
    WHERE org_id = ${orgId} AND person_id = ${personId}
      AND delivered_at IS NULL AND (kind GLOB ${LEFT_KIND} OR kind GLOB ${`${STORED_ID.send}*`})
      AND (${into.shared ? 0 : 1} = 1 OR chat_id = ${into.chatId})
      AND NOT ${reservedByCheckIn(sql, now, replacing)}
    ORDER BY held_at, rowid`;
  return rows.map((row) => row.holdId);
});

/** The check-in `eventId` takes the lines `holdIds` to tell. */
export const reserveLeft = Effect.fn("AvalonLeftForCheckIn.reserve")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly eventId: string;
  readonly holdIds: ReadonlyArray<string>;
  readonly at: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  for (const holdId of input.holdIds)
    yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
      VALUES (${input.orgId}, ${input.personId}, ${`${LEFT}${holdId}`}, ${input.eventId},
        'left', ${input.at})
      ON CONFLICT DO NOTHING`;
});

/** What check-in events were given to tell: who left it, what they said, and since when. */
export const leftGiven = Effect.fn("AvalonLeftForCheckIn.given")(function* (
  orgId: AvalonOrgId,
  eventIds: ReadonlyArray<string>,
) {
  if (eventIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    from: string | null;
    said: string;
    heldAt: number;
    agent: string | null;
    zone: string | null;
  }>`SELECT json_extract(h.relay_json, '$.personName') AS "from", h.body AS said,
      h.held_at AS "heldAt", l.name AS agent, p.time_zone AS zone
    FROM avalon_pulse_told t JOIN avalon_held_posts h
      ON h.org_id = t.org_id AND t.fact_key = ${LEFT} || h.hold_id
    JOIN avalon_events e ON e.org_id = t.org_id AND e.event_id = t.event_id
    LEFT JOIN avalon_leads l ON l.org_id = h.org_id AND l.agent_id = h.agent_id
      AND h.agent_id IS NOT e.agent_id
    LEFT JOIN avalon_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
    WHERE t.org_id = ${orgId} AND t.event_id IN ${sql.in(eventIds)} AND h.delivered_at IS NULL
    GROUP BY h.hold_id ORDER BY h.held_at, h.hold_id`;
  if (rows.length === 0) return [];
  const company = yield* ownerZone(orgId);
  return rows.map((row) => ({
    from: row.from ?? "you",
    said: row.said,
    since: formatAvalonWhen(row.heldAt, "dayTime", {
      zone: validZone(row.zone) ?? company,
      locale: AVALON_TEXT_LOCALE,
    }),
    // Another agent left it: the check-in names who, so it tells it as theirs.
    ...(row.agent === null ? {} : { via: row.agent }),
  }));
});

/** Closes the left lines a check-in told (`settleCheckInTold`); its ledger rows stay as the record. */
export const settleLeft = Effect.fn("AvalonLeftForCheckIn.settle")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly keys: ReadonlyArray<string>;
}) {
  const holds = input.keys.filter(isLeftKey).map(holdOf);
  if (holds.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_held_posts SET delivered_at = ${yield* Clock.currentTimeMillis}
    WHERE org_id = ${input.orgId} AND hold_id IN ${sql.in(holds)} AND delivered_at IS NULL`;
});
