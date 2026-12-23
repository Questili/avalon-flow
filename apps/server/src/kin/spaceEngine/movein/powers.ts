import { KinPersonId, type KinOrgId, type KinRecordCan } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { allowedNextStates } from "../../work/listMoves.ts";
import { listDef } from "../../work/registers.ts";
import { allSeeClients, projectsOn, teamCan, teamLists } from "../../work/teamView.ts";
import { type LeftOut, leftovers } from "../compare/left.ts";
import type { Member, Opened } from "../compare/members.ts";
import type { C } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import { grantOf, maySet } from "../sight.ts";
import type { readBack } from "./readBack.ts";
import type { OldWorld } from "./readOld.ts";

/** What somebody may change of one old entry: these fields of what it became, and these states. */
type Power = {
  readonly sets: (field: string) => boolean;
  readonly states: ReadonlyArray<string>;
};
type Powers = {
  /** The lists they add to: a starter's kind, or one of the company's own lists by its old id. */
  readonly adds: ReadonlySet<string>;
  readonly of: ReadonlyMap<string, Power>;
};
export type TodaysPowers = ReadonlyMap<string, Powers>;

const ANY = ["open", "doing", "waiting", "done", "dropped"];
const words = (text: string) => new Set(text.split(" "));
/** What each form lets a teammate fill in, where the entry's own list doesn't say (`teamCan`). */
const PROJECT = words("name target starts repos audience people");
const CLIENT = words("name nickname source tags notes");
const CONTACT = words("name job emails phones tags notes");
const DEAL = words("name client value expected keeper source campaign notes closed_on lost_reason");
const NOBODY = words("shared suggested confirmed");

const asTeam = (can: KinRecordCan): Power => ({
  states: can.states,
  sets: (field) => {
    if (NOBODY.has(field)) return false;
    if (field === "client") return can.party;
    if (field === "project") return can.project || can.clearProject === true;
    if (field === "owner" || field === "looks_after") return can.give || can.takeBack;
    if (field === "private") return can.mark || can.unmark;
    if (field === "repeat_every") return can.repeat === true;
    return can.edit;
  },
});

/** What each of them may change today, by the rules their own screens ask. Read before the move. */
export const todaysPowers = Effect.fn("SpaceMovein.todaysPowers")(function* (
  orgId: KinOrgId,
  members: ReadonlyArray<Member>,
  opened: ReadonlyMap<string, Opened>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    recordId: string;
    key: string;
    list: string;
    state: (typeof ANY)[number];
    ownerKind: "person" | "agent";
    ownerId: string;
    client: string | null;
    vendor: number;
  }>`SELECT r.record_id AS "recordId", r.key, r.register_id AS list, r.state,
      r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", r.party_id AS client,
      EXISTS (SELECT 1 FROM kin_records p WHERE p.org_id = r.org_id AND p.record_id = r.party_id
        AND p.category = 'vendor') AS vendor
    FROM kin_records r WHERE r.org_id = ${orgId} ORDER BY r.record_id`;
  const defs = new Map<string, Effect.Success<ReturnType<typeof listDef>>>();
  for (const list of new Set(rows.map((row) => row.list)))
    defs.set(list, yield* listDef(orgId, list));
  const teams = yield* teamLists(orgId);
  const all = new Map<string, Powers>();
  for (const member of members) {
    const personId = KinPersonId.make(member.id);
    const seen = rows.filter((row) => opened.get(member.id)!.has(row.recordId));
    const clients = yield* allSeeClients(orgId, [personId]);
    const on = new Set<string>((yield* projectsOn(orgId, personId)).map((one) => one.recordId));
    const theirs = (row: (typeof rows)[number]) =>
      row.ownerKind === "person" && row.ownerId === member.id;
    const looksAfter = new Set(rows.filter(theirs).map((row) => row.recordId));
    const dealsAt = new Set(
      rows
        .filter((row) => row.list === "deals" && row.state === "open" && theirs(row))
        .map((row) => row.client),
    );
    const listed = seen.filter(
      ({ list }) => !["projects", "clients", "contacts", "deals"].includes(list),
    );
    const cans = yield* teamCan(
      orgId,
      personId,
      listed.flatMap((row) => {
        const def = defs.get(row.list);
        const state = row.state as Parameters<typeof allowedNextStates>[1];
        return def === undefined
          ? []
          : [
              {
                recordId: row.recordId,
                key: row.key,
                state,
                owner:
                  row.ownerKind === "person"
                    ? { _tag: "person" as const, personId: KinPersonId.make(row.ownerId) }
                    : { _tag: "agent" as const, agentId: row.ownerId as never },
                states: allowedNextStates(def, state),
              },
            ];
      }),
      true,
    );
    const of = new Map([...cans].map(([id, can]) => [id, asTeam(can)]));
    const may = (
      row: (typeof rows)[number],
      fields: ReadonlySet<string>,
      states: ReadonlyArray<string>,
    ) => of.set(row.recordId, { sets: (field) => fields.has(field), states });
    for (const row of seen)
      if (row.list === "projects" && on.has(row.recordId))
        may(row, member.money === 1 ? new Set([...PROJECT, "notes"]) : PROJECT, []);
      else if (row.list === "clients" && clients && theirs(row)) may(row, CLIENT, []);
      else if (row.list === "deals" && clients && theirs(row)) may(row, DEAL, ANY);
      else if (
        row.list === "contacts" &&
        clients &&
        row.client !== null &&
        (looksAfter.has(row.client) || (row.vendor === 0 && dealsAt.has(row.client)))
      )
        may(row, CONTACT, ANY);
    const drafts = member.money === 1;
    const adds = new Set<string>([
      "tasks",
      "milestones",
      ...(drafts ? ["invoices", "quotes"] : []),
      ...(clients ? ["clients", "contacts", "touches", "deals", "projects"] : []),
      ...(member.books === 1 ? ["payments", "money_out"] : []),
      ...teams,
    ]);
    all.set(member.id, { adds, of });
  }
  return all as TodaysPowers;
});

/** After the move: each person's roles, and which of those open each record. */
export type OpenNow = ReadonlyMap<
  string,
  {
    readonly roles: ReadonlyArray<string>;
    readonly opens: ReadonlyMap<string, ReadonlyArray<string>>;
  }
>;

/**
 * What each of them may change after the move, held against today: a field, a step or a new record.
 * Being let into more stops the move; losing something is said, by who and what.
 */
export const comparePowers = (input: {
  readonly c: C;
  readonly old: OldWorld;
  readonly back: Effect.Success<ReturnType<typeof readBack>>;
  readonly members: ReadonlyArray<Member>;
  readonly today: TodaysPowers;
  readonly now: OpenNow;
}): { checked: number; gains: ReadonlyArray<string>; less: ReadonlyArray<LeftOut> } => {
  const { old, back, today } = input;
  const c = withHeldRoles(input.c);
  const less = leftovers();
  const gains: Array<string> = [];
  let checked = 0;
  const said = (kind: string, name: string) =>
    String(c.kinds[kind]!.fields[name]?.d.words ?? name.replaceAll("_", " "));
  const one = (kind: string) =>
    String(c.kinds[kind]!.d.words?.one ?? kind.replaceAll("_", " ")).toLowerCase();
  const many = (kind: string) =>
    String(c.kinds[kind]!.d.words?.many ?? kind.replaceAll("_", " ")).toLowerCase();
  const stepWords = (kind: string, stage: string) =>
    String(
      (c.kinds[kind]!.d.stages?.[stage] as { words?: string } | undefined)?.words ??
        stage.replaceAll("_", " "),
    );
  for (const member of input.members) {
    const powers = today.get(member.id)!;
    const { roles, opens } = input.now.get(member.id)!;
    const lost = new Map<string, Set<string>>();
    const lose = (kind: string, what: string, row: string) => {
      const under = `${kind}|${what}`;
      lost.set(under, (lost.get(under) ?? new Set()).add(row));
    };
    for (const want of old.wants) {
      if (want.key === null || want.gone !== null || want.parent !== null) continue;
      const id = back.idOf(want);
      const kind = c.kinds[want.kind];
      if (id === undefined || kind === undefined || kind.part !== undefined) continue;
      const power = powers.of.get(want.row);
      const grants = (opens.get(id) ?? []).flatMap((role) => grantOf(c, role, want.kind) ?? []);
      // One they can't open at all is said where reading is compared.
      if (grants.length === 0) continue;
      const at = want.stage ?? "";
      const editing =
        kind.d.stages?.[at]?.locks === true ? [] : grants.filter((grant) => grant.do.has("edit"));
      const more: Array<string> = [];
      for (const { d, name } of Object.values(kind.fields)) {
        if (d.auto === true) continue;
        checked += 1;
        const could = power?.sets(name) === true;
        const can = editing.some((grant) => maySet(c, grant, want.kind, name));
        if (can && !could) more.push(said(want.kind, name));
        if (could && !can) lose(want.kind, `change "${said(want.kind, name)}" on`, want.row);
      }
      const moves = Object.entries(kind.d.moves ?? {}).flatMap(([name, move]) =>
        move.from.includes(at) && move.to !== at
          ? [{ name, to: move.to === "previous" ? (want.before ?? kind.stages[0]!) : move.to }]
          : [],
      );
      // A deal's steps are the company's own, and whoever looks after it takes any of them.
      const before = new Set(
        want.kind === "deals"
          ? (power === undefined ? [] : moves).map((move) => move.to)
          : (power?.states ?? []).map((state) => old.stageFor(want.kind, state, "")),
      );
      const steps = new Set(
        moves.flatMap(({ name, to }) => (grants.some((grant) => grant.do.has(name)) ? [to] : [])),
      );
      for (const step of new Set([...before, ...steps])) {
        if (step === at) continue;
        checked += 1;
        if (steps.has(step) && !before.has(step)) more.push(`to ${stepWords(want.kind, step)}`);
        if (before.has(step) && !steps.has(step))
          lose(want.kind, `move to ${stepWords(want.kind, step)}`, want.row);
      }
      if (more.length > 0)
        gains.push(
          `${member.name} can't change this today and would: ${want.name} (${more.join(", ")})`,
        );
    }
    for (const kind of Object.keys(c.kinds)) {
      if (c.kinds[kind]!.part !== undefined) continue;
      checked += 1;
      const could = powers.adds.has(kind) || powers.adds.has(old.listOf(kind) ?? "");
      const can = roles.some((role) => grantOf(c, role, kind)?.do.has("add") === true);
      if (can && !could) gains.push(`${member.name} can't add ${many(kind)} today and would`);
      if (could && !can)
        less.leave("changes_less", `${member.id}|add|${kind}`, `${member.name}: add ${one(kind)}`);
    }
    for (const [at, rows] of lost) {
      const [kind, what] = at.split("|") as [string, string];
      less.leave(
        "changes_less",
        `${member.id}|${at}`,
        `${member.name}: ${what} ${rows.size} ${rows.size === 1 ? one(kind) : many(kind)}`,
      );
    }
  }
  return { checked, gains, less: less.all() };
};
