import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen, avalonTimeName } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { personHoldNow, validZone } from "../../triggers/quietHold.ts";
import { storedWorkHours } from "../../triggers/quietHours.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { addDate } from "../reader.ts";
import { dueDayOf, type DueClock, type SpaceWaitItem } from "./query.ts";

/** Without working hours of their own, when in a person's day this may write to them unasked. */
const DAY_FROM = "08:00";
const DAY_TO = "21:00";
/** Whether "10:05" is a time of day to bring up something nobody asked about just now. */
export const inTheDay = (time: string) => time >= DAY_FROM && time < DAY_TO;
/** " at 09:30", with the company's zone for a reader elsewhere; nothing for a day alone. */
export const formatDueTime = (by: string, locale: string, zone?: string) =>
  by.length > 10 ? ` at ${avalonTimeName(by, locale)}${zone === undefined ? "" : ` ${zone}`}` : "";
/** "25 Dec", or "25 Dec at 09:30" when it says a time. */
export const formatDueDay = (by: string, today: string, locale: string, zone?: string) => {
  const day = by.slice(0, 10);
  const style = day.slice(0, 4) === today.slice(0, 4) ? "date" : "dateYear";
  const words = formatAvalonWhen(Date.parse(`${day}T12:00:00Z`), style, {
    zone: "UTC",
    locale,
  });
  return `${words}${formatDueTime(by, locale, zone)}`;
};
/** "today at 09:30", "tomorrow", or the day once late or where those words could mislead. */
export const formatDue = (
  item: Pick<SpaceWaitItem, "state" | "elsewhere"> & { readonly by: string },
  today: string,
  locale: string,
) => {
  const { by, state, elsewhere } = item;
  const day =
    state === "late" || elsewhere?.sameDay === false
      ? undefined
      : state === "today"
        ? "today"
        : dueDayOf(item) === addDate(today, 1, "days")
          ? "tomorrow"
          : undefined;
  return day === undefined
    ? formatDueDay(by, today, locale, elsewhere?.zone)
    : `${day}${formatDueTime(by, locale, elsewhere?.zone)}`;
};

export interface Reachable {
  readonly personId: AvalonPersonId;
  readonly owner: boolean;
  readonly zone: string;
  readonly keepsHours: boolean;
}

/** The clocks one person reads what is due by. */
export const clocksOf = Effect.fn("SpaceWaits.clocksOf")(function* (
  orgId: AvalonOrgId,
  personId: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const company = yield* ownerZone(orgId);
  const [own] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId}`;
  return {
    company,
    reader: validZone(own?.zone) ?? company,
    at,
    locale: yield* textLocale(orgId),
  } satisfies DueClock;
});

/** Everyone in the company now, by id. Agents and people who left are not here. */
export const reachable = Effect.fn("SpaceWaits.reachable")(function* (
  orgId: AvalonOrgId,
  companyZone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const owners = yield* ownerLevelPeople(orgId);
  const rows = yield* sql<{ id: string; zone: string | null; hours: string | null }>`SELECT
      person_id AS id, time_zone AS zone, work_hours_json AS hours FROM avalon_people
    WHERE org_id = ${orgId} AND removed_at IS NULL`;
  return new Map(
    rows.map((row): [string, Reachable] => [
      row.id,
      {
        personId: AvalonPersonId.make(row.id),
        owner: owners.has(row.id),
        zone: validZone(row.zone) ?? companyZone,
        keepsHours: storedWorkHours(row.hours) !== undefined,
      },
    ]),
  );
});

/** Whether it is a time to write to them unasked. If not, it is asked again at the next sweep. */
export const mayTellNow = Effect.fn("SpaceWaits.mayTellNow")(function* (
  orgId: AvalonOrgId,
  person: Reachable,
  at: number,
) {
  if ((yield* personHoldNow(orgId, person.personId, at)) !== undefined) return false;
  if (person.keepsHours) return true;
  return inTheDay(timeIn(at, person.zone).slice(11, 16));
});
