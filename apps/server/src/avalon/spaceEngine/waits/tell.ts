import {
  formatAvalonWhen,
  AvalonAgentId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevelPeople } from "../../people/AvalonAccess.ts";
import { personHoldNow, validZone } from "../../triggers/quietHold.ts";
import { storedWorkHours } from "../../triggers/quietHours.ts";
import { timeIn } from "../../work/money.ts";

/** Without working hours of their own, when in a person's day this may write to them unasked. */
const DAY_FROM = "08:00";
const DAY_TO = "21:00";
/** Whether "10:05" is a time of day to bring up something nobody asked about just now. */
export const inTheDay = (time: string) => time >= DAY_FROM && time < DAY_TO;
/** "25 Dec", or "25 Dec at 09:30" when it says a time. */
export const formatDueDay = (by: string, today: string, locale: string) => {
  const day = by.slice(0, 10);
  const style = day.slice(0, 4) === today.slice(0, 4) ? "date" : "dateYear";
  const words = formatAvalonWhen(Date.parse(`${day}T12:00:00Z`), style, {
    zone: "UTC",
    locale,
  }).replace(/,/g, "");
  return by.length > 10 ? `${words} at ${by.slice(11, 16)}` : words;
};

/** How many a message names before it says how many more there are. */
export const SHOWN = 5;

export interface Reachable {
  readonly personId: AvalonPersonId;
  readonly owner: boolean;
  readonly zone: string;
  readonly keepsHours: boolean;
}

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

/** Whose direct chat it comes in: the Chief of staff's, else any lead's, else any agent's. */
export const carrier = Effect.fn("SpaceWaits.carrier")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead !== undefined) return { agentId: lead.agentId, sendsPages: true };
  const [agent] = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_agents
    WHERE org_id = ${orgId} AND retired_at IS NULL ORDER BY created_at, agent_id LIMIT 1`;
  return agent === undefined
    ? undefined
    : { agentId: AvalonAgentId.make(agent.agentId), sendsPages: false };
});

const names = new Intl.ListFormat("en");

export interface Told {
  /** The whole sentence, for when it is the only thing to say. */
  readonly line: string;
  readonly title: string;
  readonly id: string;
  /** What is said of this one and its like: "Past due: Rent and Hall." */
  readonly as: (titles: string) => string;
  /** Those with the same one are said together. */
  readonly group: string;
}

/** The one sentence, or a sentence for each group, then how many it leaves out. */
export const oneOrSeveral = (all: ReadonlyArray<Told>, rest: (count: number) => string) =>
  all.length === 1
    ? all[0]!.line
    : [
        ...[...Map.groupBy(all.slice(0, SHOWN), (one) => one.group).values()].map((some) =>
          some[0]!.as(names.format(some.map((one) => one.title))),
        ),
        ...(all.length > SHOWN ? [rest(all.length - SHOWN)] : []),
      ].join(" ");

export const namesOfTold = (all: ReadonlyArray<Told>) =>
  all.slice(0, SHOWN).map(({ title, id }) => ({ text: title, key: id }));

export const waitAboutKey = (recordId: string, wait: string) => `engine-wait:${recordId}:${wait}`;
