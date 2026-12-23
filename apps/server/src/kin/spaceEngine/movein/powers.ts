import { KinPersonId, type KinOrgId, type KinRecordCan } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";

import { allowedNextStates } from "../../work/listMoves.ts";
import { listDef } from "../../work/registers.ts";
import { allSeeClients, projectsOn, teamCan, teamLists } from "../../work/teamView.ts";
import { type LeftOut, leftovers } from "../compare/left.ts";
import type { Member, Opened } from "../compare/members.ts";
import type { C, Def } from "../lang.ts";
import { withHeldRoles } from "../roles.ts";
import { grantOf, maySet } from "../sight.ts";
import { starterSources } from "../starters/starters.ts";
import type { readBack } from "./readBack.ts";
import type { OldWorld } from "./readOld.ts";

/** What somebody may change of one old entry: these fields of what it became, and these states. */
type Power = {
  readonly sets: (field: string) => boolean;
  /** Its project may be another of theirs, never none. */
  readonly keepsProject: boolean;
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
const PROJECT = words("name target starts repos audience people note_for_tasks");
const CLIENT = words("name nickname source tags notes");
const CONTACT = words("name job emails phones tags notes");
const DEAL = words("name client value expected keeper source campaign notes closed_on lost_reason");
/** What a holder of Company fills in on a goal (`KinGoals.save`). */
const GOAL = words("what target_number starts due unit so_far counts");
/** A role shows a field to whoever may change it, so these come with the rest and are said. */
const WIDER = new Set(["tasks repeat_every", "projects client"]);
const NOBODY = words("shared suggested deal");

const asTeam = (can: KinRecordCan, row: { closed: boolean; inTheirs: boolean }): Power => ({
  states: can.states,
  keepsProject: can.clearProject !== true,
  sets: (field) => {
    if (NOBODY.has(field)) return false;
    if (field === "client") return can.party;
    // Whoever is on one project alone has no other to put it in.
    if (field === "project")
      return can.project || can.clearProject === true || (can.edit && row.inTheirs);
    // A closed one is given away by opening it again first.
    if (field === "owner" || field === "looks_after")
      return can.give || can.takeBack || (row.closed && can.edit);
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
    project: string | null;
    vendor: number;
  }>`SELECT r.record_id AS "recordId", r.key, r.register_id AS list, r.state,
      r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", r.party_id AS client, r.project_id AS project,
      EXISTS (SELECT 1 FROM kin_records p WHERE p.org_id = r.org_id AND p.record_id = r.party_id
        AND p.category = 'vendor') AS vendor
    FROM kin_records r WHERE r.org_id = ${orgId} ORDER BY r.record_id`;
  const defs = new Map<string, Effect.Success<ReturnType<typeof listDef>>>();
  const teams = yield* teamLists(orgId);
  for (const list of new Set([...teams, ...rows.map((row) => row.list)]))
    defs.set(list, yield* listDef(orgId, list));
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
    /** A list that takes payments, or is for whoever keeps the books, is theirs to write. */
    const writes = (list: string) => {
      const def = defs.get(list);
      const books = def?.visibility?.requiresBooks === true || def?.payments === true;
      return !teams.has(list) || !books || member.books === 1;
    };
    const listed = seen.filter(
      ({ list }) => !["projects", "clients", "contacts", "deals"].includes(list) && writes(list),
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
                // Where a list has actions, a step is one of those and never a plain change.
                states: (def.actions?.length ?? 0) > 0 ? [] : allowedNextStates(def, state),
              },
            ];
      }),
      true,
    );
    const how = new Map(
      listed.map((row) => [
        row.recordId as string,
        {
          closed: row.state === "done" || row.state === "dropped",
          inTheirs: row.project !== null && on.has(row.project),
        },
      ]),
    );
    const of = new Map([...cans].map(([id, can]) => [id, asTeam(can, how.get(id)!)]));
    const may = (
      row: (typeof rows)[number],
      fields: ReadonlySet<string>,
      states: ReadonlyArray<string>,
    ) => of.set(row.recordId, { sets: (field) => fields.has(field), keepsProject: false, states });
    for (const row of seen)
      if (row.list === "projects" && on.has(row.recordId))
        may(row, member.money === 1 ? new Set([...PROJECT, "notes"]) : PROJECT, []);
      else if (row.list === "clients" && clients && theirs(row)) may(row, CLIENT, []);
      else if (row.list === "goals" && member.company === 1)
        may(row, GOAL, ["open", "done", "dropped"]);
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
      ...(member.company === 1 ? ["goals"] : []),
      ...[...teams].flatMap((list) => (writes(list) ? [`list ${list}`] : [])),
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
}): { checked: number; gains: ReadonlyArray<string>; told: ReadonlyArray<LeftOut> } => {
  const { old, back, today } = input;
  const c = withHeldRoles(input.c);
  // Words the app kept on an entry without a place to change them aren't a loss.
  const forms = new Map(
    starterSources().flatMap(({ body }) =>
      Object.entries((parse(body) as Partial<Def>).kinds ?? {}).map(([kind, { fields }]) => [
        kind,
        fields,
      ]),
    ),
  );
  const known = (kind: string, name: string) => {
    const form = forms.get(kind);
    return form === undefined || Object.hasOwn(form, name);
  };
  const told = leftovers();
  const gains: Array<string> = [];
  let checked = 0;
  const said = (kind: string, name: string) =>
    String(c.kinds[kind]!.fields[name]?.d.words ?? name.replaceAll("_", " "));
  const many = (kind: string) => String(c.kinds[kind]!.d.words?.many ?? kind.replaceAll("_", " "));
  const stepWords = (kind: string, stage: string) =>
    String(
      (c.kinds[kind]!.d.stages?.[stage] as { words?: string } | undefined)?.words ??
        stage.replaceAll("_", " "),
    );
  for (const member of input.members) {
    const powers = today.get(member.id)!;
    const { roles, opens } = input.now.get(member.id)!;
    const counted = new Map<string, Set<string>>();
    const count = (
      topic: "changes_less" | "changes_more",
      kind: string,
      what: string,
      row: string,
    ) => {
      const under = `${topic}|${kind}|${what}`;
      counted.set(under, (counted.get(under) ?? new Set()).add(row));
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
        if (can && !could)
          if (WIDER.has(`${want.kind} ${name}`))
            count("changes_more", want.kind, `change "${said(want.kind, name)}"`, want.row);
          else more.push(said(want.kind, name));
        if (can && could && name === "project" && d.need !== true && power?.keepsProject === true)
          count("changes_more", want.kind, `leave "${said(want.kind, name)}" empty`, want.row);
        if (could && !can && known(want.kind, name))
          count("changes_less", want.kind, `change "${said(want.kind, name)}"`, want.row);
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
      // One step may take two now: opened again, then finished another way.
      const within = new Set(steps);
      for (const from of within)
        for (const [name, move] of Object.entries(kind.d.moves ?? {}))
          if (move.from.includes(from) && grants.some((grant) => grant.do.has(name)))
            within.add(move.to);
      for (const step of new Set([...before, ...steps])) {
        if (step === at) continue;
        checked += 1;
        if (steps.has(step) && !before.has(step)) more.push(`to ${stepWords(want.kind, step)}`);
        if (before.has(step) && !within.has(step))
          count("changes_less", want.kind, `move to ${stepWords(want.kind, step)}`, want.row);
      }
      if (more.length > 0)
        gains.push(
          `${member.name} can't change this today and would: ${want.name} (${more.join(", ")})`,
        );
    }
    for (const kind of Object.keys(c.kinds)) {
      if (c.kinds[kind]!.part !== undefined) continue;
      checked += 1;
      const could = powers.adds.has(kind) || powers.adds.has(`list ${old.listOf(kind)}`);
      const can = roles.some((role) => grantOf(c, role, kind)?.do.has("add") === true);
      if (can && !could) gains.push(`${member.name} can't add to ${many(kind)} today and would`);
      if (could && !can)
        told.leave(
          "changes_less",
          `${member.id}|add|${kind}`,
          `${member.name}: add to ${many(kind)}`,
        );
    }
    for (const [at, rows] of counted) {
      const [topic, kind, what] = at.split("|") as [
        "changes_less" | "changes_more",
        string,
        string,
      ];
      told.leave(
        topic,
        `${member.id}|${at}`,
        `${member.name}: ${what} in ${many(kind)} (${rows.size})`,
      );
    }
  }
  return { checked, gains, told: told.all() };
};
