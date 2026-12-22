import { KinAgentId, KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevelPeople } from "../../people/KinAccess.ts";
import { personHoldNow, validZone } from "../../triggers/quietHold.ts";
import { storedWorkHours } from "../../triggers/quietHours.ts";
import { timeIn } from "../../work/money.ts";

/** Without working hours of their own, when in a person's day this may write to them unasked. */
const DAY_FROM = "08:00";
const DAY_TO = "21:00";
/** How many a message names before it says how many more there are. */
export const SHOWN = 8;

export interface Reachable {
  readonly personId: KinPersonId;
  readonly owner: boolean;
  readonly zone: string;
  readonly keepsHours: boolean;
}

/** Everyone in the company now, by id. Agents and people who left are not here. */
export const reachable = Effect.fn("SpaceWaits.reachable")(function* (
  orgId: KinOrgId,
  companyZone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const owners = yield* ownerLevelPeople(orgId);
  const rows = yield* sql<{ id: string; zone: string | null; hours: string | null }>`SELECT
      person_id AS id, time_zone AS zone, work_hours_json AS hours FROM kin_people
    WHERE org_id = ${orgId} AND removed_at IS NULL`;
  return new Map(
    rows.map((row): [string, Reachable] => [
      row.id,
      {
        personId: KinPersonId.make(row.id),
        owner: owners.has(row.id),
        zone: validZone(row.zone) ?? companyZone,
        keepsHours: storedWorkHours(row.hours) !== undefined,
      },
    ]),
  );
});

/** Whether it is a time to write to them unasked. If not, it is asked again at the next sweep. */
export const mayTellNow = Effect.fn("SpaceWaits.mayTellNow")(function* (
  orgId: KinOrgId,
  person: Reachable,
  at: number,
) {
  if ((yield* personHoldNow(orgId, person.personId, at)) !== undefined) return false;
  if (person.keepsHours) return true;
  const time = timeIn(at, person.zone).slice(11, 16);
  return time >= DAY_FROM && time < DAY_TO;
});

/** Whose direct chat it comes in: the Chief of staff's, else any lead's, else any agent's. */
export const carrier = Effect.fn("SpaceWaits.carrier")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
  if (lead !== undefined) return { agentId: lead.agentId, sendsPages: true };
  const [agent] = yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM kin_agents
    WHERE org_id = ${orgId} AND retired_at IS NULL ORDER BY created_at, agent_id LIMIT 1`;
  return agent === undefined
    ? undefined
    : { agentId: KinAgentId.make(agent.agentId), sendsPages: false };
});

/** One sentence, or a short list under `title` that says how many it leaves out. */
export const oneOrSeveral = (
  lines: ReadonlyArray<string>,
  title: (count: number) => string,
  rest: (count: number) => string,
) =>
  lines.length === 1
    ? lines[0]!
    : [
        title(lines.length),
        ...lines.slice(0, SHOWN).map((line) => `- ${line}`),
        ...(lines.length > SHOWN ? [rest(lines.length - SHOWN)] : []),
      ].join("\n");

export const waitAboutKey = (recordId: string, wait: string) => `engine-wait:${recordId}:${wait}`;
