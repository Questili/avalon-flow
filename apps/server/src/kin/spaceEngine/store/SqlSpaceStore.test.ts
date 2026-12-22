import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import {
  allReads,
  curAt,
  decide,
  empty,
  eyes,
  find,
  run,
  view,
  type Rec,
  type State,
} from "../engine.ts";
import type { C, T } from "../lang.ts";
import type { Cmd, Outcome, Raw, RawRow, Source, SpaceStore, Who } from "../types.ts";
import { makeSqlSpaceStore } from "./SqlSpaceStore.ts";

const NOW = "2026-12-22T10:05";
const ROOT = NodePath.resolve(import.meta.dirname, "..");
const source = (space: string, path: string): Source => ({
  space,
  version: 1,
  body: NodeFS.readFileSync(NodePath.join(ROOT, path), "utf8"),
});
const COMPANIES: Readonly<Record<string, ReadonlyArray<Source>>> = {
  invoices: [source("invoices", "fixtures/invoices.json")],
  shop: [source("shop", "fixtures/shop.json")],
  work: ["clients", "projects", "tasks", "deals"].map((one) =>
    source(one, `starters/${one}.yaml`),
  ),
};

/** The same picks every run, so a failure can be looked at again. */
const dice = (seed: number) => {
  let at = seed;
  const next = () => {
    at = (at * 1_103_515_245 + 12_345) % 2_147_483_648;
    return at / 2_147_483_648;
  };
  return {
    next,
    pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]!,
  };
};
type Dice = ReturnType<typeof dice>;
const PEOPLE = ["ana", "ben", "rhea"];
const DAYS = ["2026-10-31", "2026-11-01", "2026-12-01", "2026-12-21", "2026-12-22", "2027-01-05"];

const someValue = (d: Dice, s: State, ty: T): Raw => {
  const link = (to: string) => (s.by[to]!.length > 0 ? d.pick(s.by[to]!).id : null);
  switch (ty.t) {
    case "num":
      return d.pick([0, 1, 2, 3, ...(ty.places ? [0.5, 1.25, 18] : [7])]);
    case "money":
      return d.pick([0, 1, 333, 5000, 10_000]);
    case "date":
      return d.pick(DAYS) + (ty.time ? d.pick(["T09:00", "T09:30", "T10:00"]) : "");
    case "choice":
      return d.pick(ty.of);
    case "person":
      return d.pick(PEOPLE);
    case "people":
      return PEOPLE.filter(() => d.next() < 0.4);
    case "link":
      return link(ty.to);
    case "links":
      return [...new Set([link(ty.to), link(ty.to)])].filter((one) => one !== null);
    case "texts":
      return ["one", d.pick(["two", "three"])];
    case "files":
      return ["f1"];
    default:
      return d.pick(["Nila Foods", "Émile", "plain", "x'); DROP TABLE kin_people; --"]);
  }
};
const SHAPED: Readonly<Record<string, string>> = {
  email: "a@b.co",
  phone: "+91 98765 43210",
  web: "https://a.co",
};
const someCommand = (d: Dice, c: C, s: State): Cmd => {
  const k = c.kinds[d.pick(Object.keys(c.kinds))]!;
  const have = s.by[k.name]!;
  const given = (names: ReadonlyArray<string>, all: boolean) =>
    Object.fromEntries(
      names
        .map((name) => k.fields[name]!)
        .filter((f) => f.d.type !== "serial" && (all || f.d.need || d.next() < 0.5))
        .map((f) => {
          const shaped = f.d.as === undefined ? undefined : SHAPED[f.d.as];
          const value = shaped ? (f.d.many ? [shaped] : shaped) : someValue(d, s, f.ty);
          return [f.name, value];
        }),
    );
  if (have.length === 0 || d.next() < 0.35)
    return { do: "add", kind: k.name, with: given(Object.keys(k.fields), false) };
  const { id, rev } = d.pick(have);
  if (k.d.posted) return { do: "reverse", id };
  const moves = Object.entries(k.d.moves ?? {});
  if (moves.length > 0 && d.next() < 0.5) {
    const fits = moves.filter(([, move]) => move.from.includes(find(s, id)!.stage));
    const [by, move] = d.pick(fits.length > 0 ? fits : moves);
    return { do: "move", id, by, with: given(move.asks ?? [], true) };
  }
  const names = Object.keys(k.fields).filter((name) => k.fields[name]!.d.type !== "serial");
  return { do: "edit", id, rev: d.next() < 0.05 ? rev + 1 : rev, with: given([d.pick(names)], true) };
};

const isBag = (value: Raw): value is Readonly<Record<string, number>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** Currencies that come to nothing are left out by one side and not the other. */
const plain = (value: Raw | undefined): Raw | undefined =>
  value !== undefined && isBag(value)
    ? Object.fromEntries(
        Object.entries(value)
          .filter(([, n]) => n !== 0)
          .toSorted(),
      )
    : value;
const plainAll = (cells: Readonly<Record<string, Raw>>) =>
  Object.fromEntries(Object.entries(cells).map(([name, value]) => [name, plain(value)]));

const everything = Effect.fn(function* (
  store: SpaceStore,
  org: string,
  who: Who,
  kind: string,
  list?: string,
  size = 200,
) {
  const rows: Array<RawRow> = [];
  let cursor: string | undefined;
  for (;;) {
    const page = yield* store.list(org, who, {
      kind,
      size,
      ...(list === undefined ? {} : { list }),
      ...(cursor === undefined ? {} : { cursor }),
    });
    if (!page) return undefined;
    rows.push(...page.rows);
    cursor = page.next;
    if (cursor === undefined) return { ...page, rows };
  }
});

/** Every record, list and figure this person has, from SQL and from the in-memory reader. */
const sameAnswers = Effect.fn(function* (
  store: SpaceStore,
  org: string,
  c: C,
  s: State,
  who: Who,
  at: string,
) {
  const want = view(c, s, who);
  const e = eyes(c, s, who);
  const typeOf = (kind: string, name: string) =>
    (c.kinds[kind]!.values[name]?.node ?? c.kinds[kind]!.fields[name])?.ty;
  const asCells = (rec: Rec, row: Readonly<Record<string, Raw>>) =>
    Object.fromEntries(
      Object.entries(row)
        .filter(([name]) => name !== "id")
        .map(([name, value]) => {
          const ty = typeOf(rec.kind, name);
          const foreign = ty?.t === "money" && ty.cur.startsWith("@") && ty.cur.length > 1;
          if (!foreign || typeof value !== "number") return [name, plain(value)];
          return [name, plain({ [curAt(s, rec, ty.cur)!]: value })];
        }),
    );
  for (const kind of Object.keys(c.kinds)) {
    const got = yield* everything(store, org, who, kind);
    const rows = want.records[kind];
    assert.deepStrictEqual(
      got?.rows.map((row) => ({ id: row.id, ...plainAll(row.cells) })),
      rows?.map((row) => ({
        id: row.id as string,
        ...asCells(find(s, row.id as string)!, row),
      })),
      `${at}: ${kind}`,
    );
  }
  for (const list of c.lists) {
    const got = yield* everything(store, org, who, list.kind, list.id, 3);
    const rows = want.lists[list.id];
    const name = `${at}: list ${list.id}`;
    assert.deepStrictEqual(got?.rows.map((row) => row.id), rows?.rows.map((row) => row.id), name);
    assert.strictEqual(got?.count, rows?.count, name);
    assert.deepStrictEqual(plain(got?.total), plain(rows?.total), `${name} total`);
  }
  for (const [name, figure] of Object.entries(c.figures)) {
    const got = yield* store.figure(org, who, { name });
    assert.deepStrictEqual(plain(got?.value), plain(want.figures[name]), `${at}: ${name}`);
    const mine = e.mine(allReads(c, figure.node, ""));
    if (!figure.dated || !mine) continue;
    const { "": _, ...months } = want.months[name]!;
    const split = yield* store.figure(org, who, { name, by: "month" });
    assert.deepStrictEqual(
      Object.fromEntries((split?.parts ?? []).map((part) => [part.key, plain(part.value)])),
      plainAll(months),
      `${at}: ${name} by month`,
    );
    const from = "2026-11-01";
    const before = "2026-12-22";
    const period = yield* store.figure(org, who, { name, from, before });
    assert.deepStrictEqual(
      plain(period?.value),
      plain(run({ ...mine, from, to: before }, figure.node)),
      `${at}: ${name} in a period`,
    );
  }
});

const newStore = makeSqlSpaceStore({ moment: () => Effect.succeed(NOW) });
const published = Effect.fn(function* (
  store: SpaceStore,
  org: string,
  sources: ReadonlyArray<Source>,
) {
  const { definition } = yield* store.company(org);
  const done = yield* store.publish(org, {
    sources,
    over: definition,
    checkId: "check",
    by: "rhea",
  });
  assert.deepStrictEqual(done, { ok: true, definition: definition + 1 });
  return (yield* store.company(org)).c;
});
const shape = (outcome: Outcome) => {
  if ("ask" in outcome) return outcome;
  if ("no" in outcome) return outcome;
  return { wrote: outcome.wrote };
};

const STEPS = Number(process.env.STORE_STEPS ?? 250);
for (const [name, sources] of Object.entries(COMPANIES))
  it.effect(
    `gives everyone in ${name} the answers the in-memory engine gives, after random requests`,
    () =>
      Effect.gen(function* () {
        const store = yield* newStore;
        const c = yield* published(store, "org", sources);
        const d = dice(Number(process.env.STORE_SEED ?? 7));
        const owner: Who = { id: "rhea", owner: true, roles: [] };
        const roles = Object.keys(c.roles);
        const others: ReadonlyArray<Who> = [
          ...roles.map((role) => ({ id: "ana", owner: false, roles: [role] })),
          { id: "ben", owner: false, roles },
          { id: "ben", owner: false, roles: [] },
        ];
        let state: State = { ...empty(c, NOW.slice(0, 10)), now: NOW };
        let saved = 0;
        for (let step = 0; step < STEPS; step += 1) {
          const who = d.next() < 0.7 ? owner : d.pick(others);
          const commands = [someCommand(d, c, state)];
          if (d.next() < 0.3) commands.push(someCommand(d, c, state));
          const want = decide(c, state, who, commands);
          const got = yield* store.act("org", who, {
            requestId: `r${step}`,
            via: "app",
            commands,
          });
          const { at: _, ...said } = "no" in want ? want : { ...want, at: undefined };
          const expected =
            "ok" in want
              ? { wrote: want.wrote.map(({ id, kind, rev }) => ({ id, kind, rev })) }
              : said;
          assert.deepStrictEqual(shape(got), expected, `step ${step}: ${JSON.stringify(commands)}`);
          if ("ok" in want) {
            state = want.state;
            saved += 1;
          }
          if (step % 50 === 49)
            for (const one of [owner, ...others])
              yield* sameAnswers(store, "org", c, state, one, `step ${step} ${one.roles.join("+")}`);
        }
        assert.isAbove(saved, STEPS / 10);
      }).pipe(Effect.provide(makeMigratedSqliteLayer())),
    120_000,
  );
