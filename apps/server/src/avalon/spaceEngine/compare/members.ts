import { AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { listMoneySeenBy, seenBy, viewerOfPeople } from "../../work/teamView.ts";
import type { C } from "../lang.ts";

/** A role somebody holds in one Space. */
export type RoleGiven = { readonly person: string; readonly space: string; readonly role: string };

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
export const membersOf = Effect.fn("SpaceCompare.members")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Member>`SELECT p.person_id AS id, p.display_name AS name,
      p.sees_clients AS clients, p.sees_money AS money,
      EXISTS (SELECT 1 FROM avalon_handovers h WHERE h.org_id = p.org_id
        AND h.person_id = p.person_id AND h.thing = 'books') AS books,
      EXISTS (SELECT 1 FROM avalon_scope_members s WHERE s.org_id = p.org_id
        AND s.person_id = p.person_id AND s.scope_id = 'dept:sales') AS sales,
      EXISTS (SELECT 1 FROM avalon_scope_members s WHERE s.org_id = p.org_id
        AND s.person_id = p.person_id AND s.scope_id = 'dept:finance') AS finance
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND p.access = 'member'
    ORDER BY p.person_id`;
});

/** Each old record somebody could open, by its id, and whether they read its money. */
export type Opened = ReadonlyMap<string, boolean>;

/** What each of them could open before. Asked once: today's rule weighs every record for them. */
export const openedBy = Effect.fn("SpaceCompare.openedBy")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<Member>,
) {
  const sql = yield* SqlClient.SqlClient;
  const all = new Map<string, Opened>();
  for (const { id } of members) {
    const viewer = viewerOfPeople([AvalonPersonId.make(id)]);
    const rows = yield* sql<{ id: string; money: number }>`SELECT r.record_id AS id,
        ${listMoneySeenBy(sql, viewer)} AS money
      FROM avalon_records r WHERE r.org_id = ${orgId} AND ${seenBy(sql, viewer)}`;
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
  (role === "money_reader" && one.money === 0) ||
  (role === "team" && space === "plans");

/** The roles somebody could be given, by what they were let into before, in each Space with them. */
export const rolesFor = (c: C, one: Member): ReadonlyArray<RoleGiven> =>
  [
    "team",
    "task_worker",
    "payer",
    ...(one.clients === 1 || one.sales === 1 ? ["sales"] : []),
    ...(one.clients === 1
      ? ["client_keeper", "touch_logger", "contact_editor", "deal_keeper"]
      : []),
    ...(one.clients === 1 && one.money === 1 ? ["deal_values"] : []),
    ...(one.money === 1 || one.finance === 1 ? ["money_reader"] : []),
    ...(one.money === 1 && one.books === 1 ? ["books"] : []),
  ].flatMap((role) =>
    [...new Set(Object.keys(c.roles[role] ?? {}).map((kind) => c.kinds[kind]!.space))].map(
      (space) => ({ person: one.id, space, role }),
    ),
  );
