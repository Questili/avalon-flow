import { KIN_LISTS_NEVER_TEAM, KinPersonId, type KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { listMoneySeenBy, seenBy, viewerOfPeople } from "../../work/teamView.ts";
import { type LeftOut, leftovers } from "../compare/left.ts";
import { isTentative, membersOf, type RoleGiven, rolesFor } from "../compare/members.ts";
import type { C } from "../lang.ts";
import { heldIn, withHeldRoles } from "../roles.ts";
import { grantOf, shows } from "../sight.ts";
import { Query } from "../sql.ts";
import type { Row } from "../store/answers.ts";
import { type Catalog, namesOf } from "../store/catalog.ts";
import type { Back } from "./readBack.ts";
import { type Fact, isRef, type OldWorld, type Want } from "./readOld.ts";

export type Sight = {
  readonly checked: number;
  /** What somebody could read after the move and couldn't before, by name. */
  readonly leaks: ReadonlyArray<string>;
  readonly less: ReadonlyArray<LeftOut>;
  readonly roles: ReadonlyArray<RoleGiven>;
};

const NEVER_TEAM: ReadonlySet<string> = new Set(KIN_LISTS_NEVER_TEAM);
/** What only the owners read of an entry a teammate may open, by its list. */
const OWNERS: Readonly<Record<string, ReadonlySet<string>>> = {
  work: new Set(["fields.from", "fields.milestone", "fields.fromDoc", "fields.fromSection"]),
  clients: new Set(["fields.accountsForTax"]),
  projects: new Set([
    "fields.hourlyRate",
    "fields.hourlyCap",
    "fields.agreedTotal",
    "fields.billableHours",
  ]),
  goals: new Set(["notes"]),
};
/** What asks for Money as well. */
const MONEY: Readonly<Record<string, ReadonlySet<string>>> = {
  projects: new Set(["notes", "fields.billing", "fields.value"]),
};
/** The fields of a list of the app's own that a teammate reads; any other is the owners'. */
const KNOWN: Readonly<Record<string, ReadonlySet<string>>> = {
  work: new Set("size reason where attendees alsoOn promisedTo mistaken".split(" ")),
  clients: new Set("terms address gstin placeOfSupply source tags nickname".split(" ")),
  contacts: new Set("role email phone emails phones tags billing".split(" ")),
  projects: new Set("repos billing value startsOn renewsOn noticeDays members audience".split(" ")),
  milestones: new Set(),
  deals: new Set("stage source lostReason concerns value".split(" ")),
  goals: new Set(
    "measure target current unit startsOn source direction above below every".split(" "),
  ),
};

/**
 * For every person and every value: whoever couldn't read it before can't read it now; and whoever
 * could, can, or it is named. With no roles given it works out which to give: a role
 * nothing before stands for is not given when it would open anything new.
 */
export const compareSight = Effect.fn("SpaceMovein.compareSight")(function* (input: {
  readonly orgId: KinOrgId;
  readonly c: C;
  readonly catalog: Catalog;
  readonly old: OldWorld;
  readonly back: Back;
  readonly moment: string;
  readonly roles?: ReadonlyArray<RoleGiven>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, catalog, old, back } = input;
  const c = withHeldRoles(input.c);
  const registers = new Map(
    (yield* sql<{ id: string; list: string; owner: string | null }>`SELECT record_id AS id,
        register_id AS list, CASE owner_kind WHEN 'person' THEN owner_id END AS owner
      FROM kin_records WHERE org_id = ${orgId}`).map((one) => [one.id, one]),
  );
  const closed = new Set(
    (yield* sql<{ at: string }>`SELECT g.register_id || ' ' || (f.value ->> '$.key') AS at
      FROM kin_registers g, json_each(g.definition_json, '$.fields') f
      WHERE g.org_id = ${orgId}
        AND (f.value ->> '$.sensitive' = 1 OR f.value ->> '$.type' = 'money')`).map(
      (one) => one.at,
    ),
  );
  const currencies = (yield* sql<{ code: string }>`SELECT code FROM kin_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`).map((one) => one.code);
  const members = yield* membersOf(orgId);

  const wantOf = new Map<string, Want>();
  const ridsOf = new Map<string, Array<number>>();
  for (const want of old.wants) {
    const id = back.idOf(want);
    const row = id === undefined ? undefined : back.there.get(id);
    if (id === undefined || row === undefined) continue;
    wantOf.set(id, want);
    const list = ridsOf.get(want.kind) ?? [];
    if (list.length === 0) ridsOf.set(want.kind, list);
    list.push(row.rid);
  }
  const leaks: Array<string> = [];
  const less = leftovers();
  const given: Array<RoleGiven> = [];
  let checked = 0;
  for (const member of members) {
    const viewer = viewerOfPeople([KinPersonId.make(member.id)]);
    const opened = new Map(
      (yield* sql<{ id: string; money: number }>`SELECT r.record_id AS id,
          ${listMoneySeenBy(sql, viewer)} AS money
        FROM kin_records r WHERE r.org_id = ${orgId} AND ${seenBy(sql, viewer)}`).map((one) => [
        one.id,
        one.money === 1,
      ]),
    );
    const could = ({ row, at }: Fact): boolean => {
      const money = opened.get(row);
      const record = registers.get(row);
      if (money === undefined || record === undefined) return false;
      const { list } = record;
      if (NEVER_TEAM.has(list)) return true;
      if (OWNERS[list]?.has(at) === true) return false;
      if (MONEY[list]?.has(at) === true) return member.money === 1;
      if (list === "deals" && at === "fields.value")
        return member.money === 1 || record.owner === member.id;
      if (!at.startsWith("fields.")) return true;
      const key = at.slice("fields.".length);
      const known = KNOWN[list];
      if (known !== undefined) return known.has(key);
      return money || !closed.has(`${list} ${key}`);
    };

    const asked =
      input.roles?.filter((one) => one.person === member.id) ?? rolesFor(input.c, member);
    const who = {
      id: member.id,
      owner: false,
      roles: asked.map((one) => heldIn(one.space, one.role)),
    };
    /** The records each role opens, and through them the values its card shows. */
    const opens = new Map<string, Array<string>>();
    for (const [kind, rids] of ridsOf) {
      if (!who.roles.some((role) => grantOf(c, role, kind) !== undefined)) continue;
      const query = new Query(
        c,
        namesOf(catalog),
        who,
        input.moment,
        currencies,
        undefined,
      ).records(kind, { rids }, []);
      for (const row of yield* sql.unsafe<Row>(query.text, query.values as ReadonlyArray<unknown>))
        for (const [at, role] of query.roles.entries())
          if (row[`r${at}`] === 1) {
            const list = opens.get(String(row.id)) ?? [];
            if (list.length === 0) opens.set(String(row.id), list);
            list.push(role);
          }
    }
    const leaking = new Map<string, Array<string>>();
    const cellsOf = (id: string, want: Want, role: string) => {
      const grant = grantOf(c, role, want.kind)!;
      const names = [...want.cells].filter(([name, { value }]) => {
        if (value === null || (Array.isArray(value) && value.length === 0)) return false;
        return shows(c, grant, want.kind, name);
      });
      // The stage and the name it goes by are told to whoever opens it.
      return names.filter(([, { value }]) => {
        const to = (Array.isArray(value) ? value : [value]).flatMap((one) => {
          if (!isRef(one)) return [];
          const at = typeof one.ref === "string" ? back.moved.get(one.ref) : back.idOf(one.ref);
          return at === undefined ? [] : [at];
        });
        // A link to something they can't open shows nothing.
        return to.length === 0 || to.some((one) => opens.has(one));
      });
    };
    for (const [id, roles] of opens) {
      const want = wantOf.get(id)!;
      for (const role of roles) {
        const bad = cellsOf(id, want, role).flatMap(([name, { from }]) => {
          checked += 1;
          return from.length > 0 && !from.every(could) ? [name] : [];
        });
        if (want.key !== null && !could({ row: want.row, at: "title" })) bad.unshift("itself");
        if (bad.length > 0) {
          const list = leaking.get(role) ?? [];
          if (list.length === 0) leaking.set(role, list);
          list.push(`${member.name} could read ${want.name}: ${bad.join(", ")} (${id}, ${role})`);
        }
      }
    }
    const taken = new Set<string>();
    const tentative = new Set(
      asked.flatMap((one) => (isTentative(member, one) ? [heldIn(one.space, one.role)] : [])),
    );
    for (const [role, list] of leaking)
      if (input.roles === undefined && tentative.has(role)) taken.add(role);
      else leaks.push(...list);
    given.push(...asked.filter((one) => !taken.has(heldIn(one.space, one.role))));

    // What they could read and can't any more: a whole entry by name, else the field and how many.
    const reads = new Set<string>();
    const openNow = new Set<string>();
    const factAt = (fact: Fact) => `${fact.row}|${fact.at}`;
    for (const [id, roles] of opens)
      for (const role of roles) {
        if (taken.has(role)) continue;
        const want = wantOf.get(id)!;
        openNow.add(want.row);
        for (const [, { from }] of cellsOf(id, want, role))
          for (const fact of from) reads.add(factAt(fact));
      }
    /** Whether a link's other end was open to them; the old screens named it only then. */
    const linked = (value: unknown) =>
      (Array.isArray(value) ? value : [value]).every(
        (one) => !isRef(one) || opened.has(typeof one.ref === "string" ? one.ref : one.ref.row),
      );
    const lost = new Map<string, Set<string>>();
    for (const want of old.wants) {
      // What was taken back is read in its history, by whoever reads the rest of it.
      if (!opened.has(want.row) || want.gone !== null) continue;
      if (!openNow.has(want.row)) {
        if (want.key !== null)
          less.leave("sees_less", `${member.id}|${want.row}`, `${member.name}: ${want.name}`);
        continue;
      }
      for (const [name, { value, from }] of want.cells) {
        checked += 1;
        if (value === null || (Array.isArray(value) && value.length === 0)) continue;
        if (value === "no" || !linked(value)) continue;
        for (const fact of from)
          if (could(fact) && opened.has(fact.row) && !reads.has(factAt(fact))) {
            const at = `${want.kind}|${name}`;
            lost.set(at, (lost.get(at) ?? new Set()).add(want.row));
          }
      }
    }
    for (const [at, rows] of lost) {
      const [kind, name] = at.split("|") as [string, string];
      const made = input.c.kinds[kind]!;
      less.leave(
        "sees_less",
        `${member.id}|${at}`,
        `${member.name}: "${made.fields[name]?.d.words ?? name}" on ${rows.size} ${String(made.d.words?.many ?? kind).toLowerCase()}`,
      );
    }
  }
  return { checked, leaks, less: less.all(), roles: given } satisfies Sight;
});
