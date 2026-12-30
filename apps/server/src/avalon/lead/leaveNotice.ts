import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { textLocale } from "../work/companyProfile.ts";
import { DAY_MS } from "../durations.ts";
import { ownsAgent } from "../people/AvalonAccess.ts";
import { nextCheckIn, reservedByCheckIn } from "../pulse/leftForCheckIn.ts";
import { holdLine, validZone } from "../triggers/quietHold.ts";
import { awayAt, type Leave, leaveAhead } from "../triggers/quietHours.ts";
import { ownerZone } from "../work/recordRows.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "./orgLeads.ts";

/** The last day of a leave that ends on the day `back`. */
export const lastDay = (back: string) =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${back}T12:00:00.000Z`), { days: -1 }));

/** "14 January", "14 and 15 January", "12 to 16 January", "31 January to 2 February"; "January 12 to 16". */
export const leaveDays = (first: string, last: string, locale: string = AVALON_TEXT_LOCALE) => {
  const long = (day: string) =>
    formatAvalonWhen(Date.parse(`${day}T12:00:00.000Z`), "longDay", {
      zone: "UTC",
      locale,
    }).replace(/^\S+ /, "");
  if (first === last) return long(first);
  const next = Date.parse(last) - Date.parse(first) === DAY_MS;
  const inOneMonth = first.slice(0, 7) === last.slice(0, 7);
  const dayOnly = (day: string) => String(Number(day.slice(8)));
  if (inOneMonth && /^\D/.test(long(first)))
    return `${long(first)} ${next ? "and" : "to"} ${dayOnly(last)}`;
  const from = inOneMonth ? dayOnly(first) : long(first);
  return `${from} ${next ? "and" : "to"} ${long(last)}`;
};

/**
 * One line to the owner that someone's leave changed, wherever it was changed: at their next
 * check-in, or in their chat when none is on. A later change takes the place of a line no check-in
 * took yet. Nothing when the owner is who it is about or who changed it.
 */
export const leaveForOwner = Effect.fn("AvalonLeaveNotice.forOwner")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly by: AvalonPersonId;
  /** The agent that was told, whose owner hears; left out when it was changed on a profile. */
  readonly agentId?: string | undefined;
  readonly wakeupId?: string | undefined;
  readonly before: Leave;
}) {
  const { orgId, personId } = input;
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, {
    agentId: input.agentId,
    prefer: CHIEF_OF_STAFF_DOMAIN,
  });
  const [person] = yield* sql<Leave & { name: string; zone: string | null }>`SELECT
      display_name AS name, time_zone AS zone, away_until AS away, away_from AS "awayFrom"
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}`;
  if (lead === undefined || person === undefined || ownsAgent(lead, personId)) return;
  const now = yield* Clock.currentTimeMillis;
  const zone = validZone(person.zone) ?? (yield* ownerZone(orgId));
  const locale = yield* textLocale(orgId);
  const daysOf = (leave: Leave) =>
    leaveAhead(leave, zone, now)
      ? `off ${leaveDays(leave.awayFrom!, lastDay(leave.away!), locale)}`
      : awayAt(leave, zone, now)
        ? `away through ${leaveDays(lastDay(leave.away!), lastDay(leave.away!), locale)}`
        : undefined;
  const was = daysOf(input.before);
  const is = daysOf(person);
  if (was === is) return;
  const about = `${STORED_ID.send}away:${personId}:`;
  const unheard = yield* sql`DELETE FROM avalon_held_posts
    WHERE org_id = ${orgId} AND person_id = ${lead.ownerPersonId} AND delivered_at IS NULL
      AND substr(kind, 1, ${about.length}) = ${about} AND NOT ${reservedByCheckIn(sql, now)}
    RETURNING hold_id`;
  if (ownsAgent(lead, input.by) || (is === undefined && unheard.length > 0)) return;
  yield* holdLine({
    orgId,
    chatId: lead.ownerChatId,
    personId: lead.ownerPersonId,
    key: `${about}${now}`,
    body: is === undefined ? `${person.name} is no longer ${was}.` : `${person.name} is ${is}.`,
    audience: "chat",
    at: (yield* nextCheckIn(orgId, lead.ownerPersonId))?.fallbackAt ?? now,
    wakeupId: input.wakeupId,
    agentId: lead.agentId,
  });
});
