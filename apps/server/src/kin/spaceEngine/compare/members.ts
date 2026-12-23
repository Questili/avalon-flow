import { KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { listMoneySeenBy, seenBy, viewerOfPeople } from "../../work/teamView.ts";
import type { C } from "../lang.ts";
import { heldIn, withAlso, withHeldRoles } from "../roles.ts";

/** A role given in one Space: to somebody, or to everyone on the team when `person` is null. */
export type RoleGiven = {
  readonly person: string | null;
  readonly space: string;
  readonly role: string;
};

export type Member = {
  readonly id: string;
  readonly name: string;
  readonly clients: number;
  readonly money: number;
  readonly books: number;
};

/** Everyone in the company who isn't an owner, with what they were let into. */
export const membersOf = Effect.fn("SpaceCompare.members")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Member>`SELECT p.person_id AS id, p.display_name AS name,
      p.sees_clients AS clients, p.sees_money AS money,
      EXISTS (SELECT 1 FROM kin_handovers h WHERE h.org_id = p.org_id
        AND h.person_id = p.person_id AND h.thing = 'books') AS books
    FROM kin_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND p.access = 'member'
    ORDER BY p.person_id`;
});

/** Each old record somebody could open, by its id, and whether they read its money. */
export type Opened = ReadonlyMap<string, boolean>;

/** What each of them could open before. Asked once: today's rule weighs every record for them. */
export const openedBy = Effect.fn("SpaceCompare.openedBy")(function* (
  orgId: KinOrgId,
  members: ReadonlyArray<Member>,
) {
  const sql = yield* SqlClient.SqlClient;
  const all = new Map<string, Opened>();
  for (const { id } of members) {
    const viewer = viewerOfPeople([KinPersonId.make(id)]);
    const rows = yield* sql<{ id: string; money: number }>`SELECT r.record_id AS id,
        ${listMoneySeenBy(sql, viewer)} AS money
      FROM kin_records r WHERE r.org_id = ${orgId} AND ${seenBy(sql, viewer)}`;
    all.set(id, new Map(rows.map((one) => [one.id, one.money === 1])));
  }
  return all;
});

/** Nothing let a whole team read the company's goals, so it is given only where it opens nothing new. */
export const isTentative = ({ space, role }: Pick<RoleGiven, "space" | "role">) =>
  role === "team" && space === "plans";

/** The roles somebody could be given, by what they were let into before, in each Space with them. */
export const rolesFor = (c: C, one: Member): ReadonlyArray<RoleGiven> =>
  [
    "team",
    ...(one.clients === 1 ? ["sales"] : []),
    ...(one.clients === 1 && one.money === 1 ? ["sales_lead"] : []),
    ...(one.money === 1 ? ["project_lead"] : []),
    ...(one.money === 1 && one.books === 1 ? ["bookkeeper"] : []),
  ].flatMap((role) =>
    spacesWith(c, role).map((space) => ({
      person: one.id,
      space,
      role: (space === "projects" ? ON_PROJECTS[role] : undefined) ?? role,
    })),
  );
/** Today everyone on a project keeps its details and nobody but an owner closes it or hands it on. */
const ON_PROJECTS: Readonly<Record<string, string>> = {
  team: "project_editor",
  project_lead: "project_money_editor",
};
/** What everyone on the team is given, whatever else they are. */
const isTeams = ({ role }: RoleGiven) => role === "team" || role === ON_PROJECTS.team;

/** The Spaces that have a role of this name, whatever it gives itself or brings. */
const spacesWith = (c: C, role: string) =>
  [
    ...new Set(
      withAlso(c, [role]).flatMap((one) =>
        Object.keys(c.roles[one] ?? {}).map((kind) => c.kinds[kind]!.space),
      ),
    ),
  ].filter((space) => withHeldRoles(c).roles[heldIn(space, role)] !== undefined);

/**
 * What every member would get, given to everyone instead: today a new teammate sees what the team
 * sees from the first day, and after the move they still do.
 */
export const forEveryone = (
  given: ReadonlyArray<RoleGiven>,
  members: ReadonlyArray<Member>,
): ReadonlyArray<RoleGiven> => {
  const teams = Map.groupBy(given.filter(isTeams), (one) => one.space);
  const whole = new Map(
    [...teams].flatMap(([space, held]) =>
      held.length === members.length ? [[space, held[0]!.role] as const] : [],
    ),
  );
  return [
    ...[...whole].map(([space, role]): RoleGiven => ({ person: null, space, role })),
    ...given.filter((one) => !isTeams(one) || !whole.has(one.space)),
  ];
};
