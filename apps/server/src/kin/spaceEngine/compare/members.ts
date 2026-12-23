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
  readonly sales: number;
  readonly finance: number;
};

/** Everyone in the company who isn't an owner, with what they were let into. */
export const membersOf = Effect.fn("SpaceCompare.members")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Member>`SELECT p.person_id AS id, p.display_name AS name,
      p.sees_clients AS clients, p.sees_money AS money,
      EXISTS (SELECT 1 FROM kin_handovers h WHERE h.org_id = p.org_id
        AND h.person_id = p.person_id AND h.thing = 'books') AS books,
      EXISTS (SELECT 1 FROM kin_scope_members s WHERE s.org_id = p.org_id
        AND s.person_id = p.person_id AND s.scope_id = 'dept:sales') AS sales,
      EXISTS (SELECT 1 FROM kin_scope_members s WHERE s.org_id = p.org_id
        AND s.person_id = p.person_id AND s.scope_id = 'dept:finance') AS finance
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

/**
 * Roles nothing before stands for: a department alone let nobody into a list, and no team read the
 * company's goals. What somebody had opened of these depends on each record.
 */
export const isTentative = (one: Member, { space, role }: Pick<RoleGiven, "space" | "role">) =>
  (role === "sales" && one.clients === 0) ||
  (role === "project_lead" && one.money === 0) ||
  (role === "team" && space === "plans");

/** The roles somebody could be given, by what they were let into before, in each Space with them. */
export const rolesFor = (c: C, one: Member): ReadonlyArray<RoleGiven> =>
  [
    "team",
    ...(one.clients === 1 || one.sales === 1 ? ["sales"] : []),
    ...(one.clients === 1 && one.money === 1 ? ["sales_lead"] : []),
    ...(one.money === 1 || one.finance === 1 ? ["project_lead"] : []),
    ...(one.money === 1 && one.books === 1 ? ["bookkeeper"] : []),
  ].flatMap((role) => spacesWith(c, role).map((space) => ({ person: one.id, space, role })));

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
  const teams = Map.groupBy(
    given.filter((one) => one.role === "team"),
    (one) => one.space,
  );
  const whole = new Set(
    [...teams].flatMap(([space, held]) => (held.length === members.length ? [space] : [])),
  );
  return [
    ...[...whole].map((space): RoleGiven => ({ person: null, space, role: "team" })),
    ...given.filter((one) => one.role !== "team" || !whole.has(one.space)),
  ];
};
