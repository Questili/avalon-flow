import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Reach from "../../../lead/Reach.ts";
import { KinChatError, type KinOrgId, type KinPersonId } from "@t3tools/contracts";
import { ownerLevel } from "../../../people/KinAccess.ts";

const PEOPLE_GONE = new KinChatError({
  reason: "invalid_state",
  message: "Someone you picked isn't on the team any more.",
});

export const PEOPLE_APART = new KinChatError({
  reason: "not_allowed",
  message: "You can't message someone you picked here, so you can't put them on a project.",
});

export const OWNER_STAYS_ON = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner takes an owner off a project.",
});

export const PEOPLE_KEPT_APART = new KinChatError({
  reason: "not_allowed",
  message: "Someone on this project can't message them here, so they can't be on it together.",
});

const partyOf = (text: string) =>
  text.startsWith("person:")
    ? Reach.person(text.slice("person:".length) as KinPersonId)
    : text.startsWith("agent:")
      ? Reach.agent(text.slice("agent:".length) as Parameters<typeof Reach.agent>[0])
      : undefined;

/**
 * Who may be put on a project, checked wherever its `members` are written (`KinRecords.insert`
 * and `.update`). Everyone added is still on the team. For a teammate's hand (`askers`: the
 * teammate, or everyone below the owner level reading an agent's turn), each is someone every
 * asker may message and no one already on it was kept apart from, as for groups (`mayJoin`).
 */
export const projectMembersRefusal = Effect.fn("KinWork.projectMembersRefusal")(function* (
  orgId: KinOrgId,
  askers: ReadonlyArray<KinPersonId>,
  before: ReadonlyArray<string>,
  after: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const added = after.filter((text) => !before.includes(text));
  for (const text of added) {
    const party = partyOf(text);
    if (party === undefined) return PEOPLE_GONE;
    const [here] =
      party._tag === "person"
        ? yield* sql`SELECT 1 AS one FROM kin_people WHERE org_id = ${orgId}
            AND person_id = ${party.personId} AND removed_at IS NULL`
        : yield* sql`SELECT 1 AS one FROM kin_agents WHERE org_id = ${orgId}
            AND agent_id = ${party.agentId} AND retired_at IS NULL`;
    if (here === undefined) return PEOPLE_GONE;
  }
  if (askers.length === 0) return undefined;
  // Only an owner takes an owner off.
  for (const text of before) {
    const party = after.includes(text) ? undefined : partyOf(text);
    if (party?._tag === "person" && (yield* ownerLevel(orgId, party.personId)))
      return OWNER_STAYS_ON;
  }
  for (const text of added) {
    const party = partyOf(text)!;
    for (const asker of askers) {
      const reach = yield* Reach.mayReach(orgId, Reach.person(asker), party);
      if (reach !== "allowed" && reach !== "self") return PEOPLE_APART;
    }
    for (const other of after) {
      if (other === text) continue;
      const otherParty = partyOf(other);
      if (otherParty === undefined) continue;
      if ((yield* Reach.mayReach(orgId, otherParty, party)) === "restricted")
        return PEOPLE_KEPT_APART;
    }
  }
  return undefined;
});
