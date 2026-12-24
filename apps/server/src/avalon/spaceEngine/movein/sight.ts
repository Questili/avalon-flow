import { AVALON_LISTS_NEVER_TEAM, type AvalonOrgId } from "@t3tools/contracts";
import { partLabel } from "../service/words.ts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { entries, type LeftOut, leftovers } from "../compare/left.ts";
import {
  type Member,
  type Opened,
  type RoleGiven,
  forEveryone,
  rolesFor,
} from "../compare/members.ts";
import type { C, CGrant } from "../lang.ts";
import { heldIn, withAlso, withHeldRoles } from "../roles.ts";
import { grantsBy, shows } from "../sight.ts";
import { Query } from "../sql.ts";
import type { Row } from "../store/answers.ts";
import { type Catalog, namesOf } from "../store/catalog.ts";
import type { OpenNow } from "./powers.ts";
import type { Back } from "./readBack.ts";
import { type Fact, isRef, type OldWorld, type Want } from "./readOld.ts";

export type Sight = {
  readonly checked: number;
  /** What somebody could read after the move and couldn't before, by name. */
  readonly leaks: ReadonlyArray<string>;
  readonly less: ReadonlyArray<LeftOut>;
  readonly roles: ReadonlyArray<RoleGiven>;
  readonly now: OpenNow;
};

const NEVER_TEAM: ReadonlySet<string> = new Set(AVALON_LISTS_NEVER_TEAM);
/** What only the owners read of an entry a teammate may open, by its list (`crm.ts`). */
const OWNERS: Readonly<Record<string, ReadonlySet<string>>> = {
  clients: new Set([
    "fields.accountsForTax",
    "fields.terms",
    "fields.gstin",
    "fields.placeOfSupply",
  ]),
  projects: new Set([
    "fields.hourlyRate",
    "fields.hourlyCap",
    "fields.agreedTotal",
    "fields.billableHours",
  ]),
};
/** What asks for Money as well. */
const MONEY: Readonly<Record<string, ReadonlySet<string>>> = {
  projects: new Set(["notes", "fields.billing", "fields.value"]),
};
/** The fields of a list of the app's own that a teammate reads; any other is the owners'. */
const KNOWN: Readonly<Record<string, ReadonlySet<string>>> = {
  // Their screen shows some of these and their agent reads the rest out (`spineShown`).
  work: new Set(
    "milestone size reason from fromDoc fromSection where attendees alsoOn promisedTo mistaken".split(
      " ",
    ),
  ),
  clients: new Set("address source tags nickname".split(" ")),
  contacts: new Set("role email phone emails phones tags billing".split(" ")),
  projects: new Set("repos billing value startsOn renewsOn noticeDays members audience".split(" ")),
  milestones: new Set(),
  deals: new Set("stage source lostReason concerns value".split(" ")),
  goals: new Set("measure target current unit startsOn".split(" ")),
};
/** What the goals list tells the whole team of a goal, beside its own fields (`goalsNow`). */
const LISTED: ReadonlySet<string> = new Set(["title", "state", "due"]);
/** What a client or a contact is to somebody without Clients: a name and nothing more. */
const BARE: ReadonlySet<string> = new Set(["clients", "contacts"]);

/**
 * For every person and every value: whoever couldn't read it before can't read it now; and whoever
 * could, can, or it is named.
 */
export const compareSight = Effect.fn("SpaceMovein.compareSight")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly catalog: Catalog;
  readonly old: OldWorld;
  readonly back: Back;
  readonly moment: string;
  readonly members: ReadonlyArray<Member>;
  readonly opened: ReadonlyMap<string, Opened>;
  readonly roles?: ReadonlyArray<RoleGiven>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, catalog, old, back, members } = input;
  const c = withHeldRoles(input.c);
  const registers = new Map(
    (yield* sql<{ id: string; list: string; owner: string | null }>`SELECT record_id AS id,
        register_id AS list, CASE owner_kind WHEN 'person' THEN owner_id END AS owner
      FROM avalon_records WHERE org_id = ${orgId}`).map((one) => [one.id, one]),
  );
  const closed = new Set(
    (yield* sql<{ at: string }>`SELECT g.register_id || ' ' || (f.value ->> '$.key') AS at
      FROM avalon_registers g, json_each(g.definition_json, '$.fields') f
      WHERE g.org_id = ${orgId}
        AND (f.value ->> '$.sensitive' = 1 OR f.value ->> '$.type' = 'money')`).map(
      (one) => one.at,
    ),
  );
  const currencies = (yield* sql<{ code: string }>`SELECT code FROM avalon_engine_currencies
    WHERE org_id = ${orgId} ORDER BY code`).map((one) => one.code);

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
  const wordsOf = (kind: string, name: string) =>
    input.c.kinds[kind]!.fields[name] === undefined
      ? name.replaceAll("_", " ")
      : partLabel(input.c.kinds[kind]!, name);
  const leaks: Array<string> = [];
  const less = leftovers();
  const given: Array<RoleGiven> = [];
  const now: Map<string, OpenNow extends ReadonlyMap<string, infer V> ? V : never> = new Map();
  let checked = 0;
  for (const member of members) {
    const opened = input.opened.get(member.id)!;
    const could = ({ row, at }: Fact): boolean => {
      const how = opened.get(row);
      const record = registers.get(row);
      if (how === undefined || record === undefined) return false;
      const { list } = record;
      if (NEVER_TEAM.has(list)) return true;
      if (BARE.has(list) && member.clients === 0 && (at === "notes" || at.startsWith("fields.")))
        return false;
      if (how === "listed" && !at.startsWith("fields.")) return LISTED.has(at);
      if (OWNERS[list]?.has(at) === true) return false;
      if (MONEY[list]?.has(at) === true) return member.money === 1;
      if (list === "deals" && at === "fields.value")
        return member.money === 1 || record.owner === member.id;
      if (!at.startsWith("fields.")) return true;
      const key = at.slice("fields.".length);
      const known = KNOWN[list];
      if (known !== undefined) return known.has(key);
      return how === "whole" || !closed.has(`${list} ${key}`);
    };

    const asked =
      input.roles?.filter((one) => one.person === null || one.person === member.id) ??
      rolesFor(input.c, member);
    const who = {
      id: member.id,
      owner: false,
      roles: withAlso(
        c,
        asked.map((one) => heldIn(one.space, one.role)),
      ),
    };
    /** The records each grant opens, and through them the values its card shows. */
    const opens = new Map<string, Array<CGrant>>();
    for (const [kind, rids] of ridsOf) {
      if (!who.roles.some((role) => grantsBy(c, role, kind).length > 0)) continue;
      const query = new Query(
        c,
        namesOf(catalog),
        who,
        input.moment,
        currencies,
        undefined,
      ).records(kind, { rids }, []);
      for (const row of yield* sql.unsafe<Row>(query.text, query.values as ReadonlyArray<unknown>))
        for (const [at, grant] of query.grants.entries())
          if (row[`r${at}`] === 1) {
            const list = opens.get(String(row.id)) ?? [];
            if (list.length === 0) opens.set(String(row.id), list);
            list.push(grant);
          }
    }
    /** For each grant, each record it would open too far, and what of it. */
    const leaking = new Map<CGrant, Map<string, ReadonlyArray<string>>>();
    const cellsOf = (want: Want, grant: CGrant) => {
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
    for (const [id, grants] of opens) {
      const want = wantOf.get(id)!;
      for (const grant of grants) {
        const bad = cellsOf(want, grant).flatMap(([name, { from }]) => {
          checked += 1;
          return from.length > 0 && !from.every(could) ? [wordsOf(want.kind, name)] : [];
        });
        if (want.key !== null && !could({ row: want.row, at: "title" }))
          bad.unshift("that it is there");
        if (bad.length > 0) {
          const of = leaking.get(grant) ?? new Map<string, ReadonlyArray<string>>();
          leaking.set(grant, of.set(want.name, bad));
        }
      }
    }
    const opensNew = new Map<string, Set<string>>();
    for (const of of leaking.values())
      for (const [name, bad] of of)
        opensNew.set(name, new Set([...(opensNew.get(name) ?? []), ...bad]));
    for (const [name, bad] of opensNew)
      leaks.push(
        `${member.name} can't read this today and would: ${name} (${[...bad].join(", ")})`,
      );
    given.push(...asked);

    // What they could read and can't any more: a whole entry by name, else the field and how many.
    const reads = new Set<string>();
    const openNow = new Set<string>();
    const factAt = (fact: Fact) => `${fact.row}|${fact.at}`;
    for (const [id, grants] of opens)
      for (const grant of grants) {
        const want = wantOf.get(id)!;
        openNow.add(want.row);
        for (const [, { from }] of cellsOf(want, grant))
          for (const fact of from) reads.add(factAt(fact));
      }
    now.set(member.id, { roles: who.roles, opens });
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
        `${member.name}: what "${wordsOf(kind, name)}" says, on ${entries(rows.size)} in ${String(made.d.words?.many ?? kind)}`,
      );
    }
  }
  return {
    checked,
    leaks,
    less: less.all(),
    roles: input.roles ?? forEveryone(given, members),
    now,
  } satisfies Sight;
});
