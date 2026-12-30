// oxlint-disable effecttsgo/node-builtin-import -- the companies are the starter files themselves.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as FIRST_MONTHS from "../fixtures/firstMonths.ts";
import {
  closedFor,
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
import { ANY, type C, type T } from "../lang.ts";
import { makeMemoryStore } from "../service/memoryStore.ts";
import type { Ahead, Cmd, Outcome, Raw, RawRow, Source, SpaceStore, Who } from "../types.ts";
import { compileSources } from "../company.ts";
import { makeSqlSpaceStore } from "./SqlSpaceStore.ts";
import { withReadSession } from "./readSession.ts";

const NOW = "2026-12-22T10:05";
const ROOT = NodePath.resolve(import.meta.dirname, "..");
const source = (space: string, path: string): Source => ({
  space,
  version: 1,
  body: NodeFS.readFileSync(NodePath.join(ROOT, path), "utf8"),
});
const fixture = (name: string) => [source(name, `fixtures/${name}.json`)];
/** Notes about anything at all, one per record. */
const NOTES: Source = {
  space: "notes",
  version: 1,
  body: JSON.stringify({
    space: "notes",
    name: "Notes",
    kinds: {
      clients: {
        title: "name",
        fields: { name: { type: "text", need: true }, lead: { type: "person" } },
        values: { notes: "count(jobs)" },
      },
      jobs: {
        title: "name",
        fields: { name: { type: "text", need: true }, client: { type: "link", to: "clients" } },
      },
      notes: {
        title: "text",
        fields: {
          text: { type: "text" },
          about: { type: "link", to: ANY, need: true },
          first: { type: "link", to: ANY, start: "about" },
        },
        unique: { fields: ["about"], say: "There is a note about this." },
        values: { filled: "first = about" },
      },
    },
    roles: {
      team: {
        clients: { see: "lead = me", show: "all", do: ["add", "edit"] },
        notes: { see: "all", show: "all", do: ["add", "edit"] },
      },
    },
  }),
};
/** Bookings that hold a person, a room and a machine, each of them one at a time. */
const DESK: Source = {
  space: "desk",
  version: 1,
  body: JSON.stringify({
    space: "desk",
    name: "Desk",
    kinds: {
      machines: { title: "name", fields: { name: { type: "text", need: true } } },
      bookings: {
        fields: {
          who: { type: "person", need: true },
          room: { type: "choice", of: ["blue", "green", "red"] },
          machine: { type: "link", to: "machines" },
          starts: { type: "date", need: true },
          ends: { type: "date", need: true },
        },
        stages: { booked: {}, cancelled: {} },
        moves: {
          cancel: { from: ["booked"], to: "cancelled" },
          again: { from: ["cancelled"], to: "booked" },
        },
        apart: {
          each: ["who", "room", "machine"],
          from: "starts",
          to: "ends + 1",
          where: "stage = 'booked'",
        },
      },
    },
    roles: {
      team: {
        machines: { see: "all", show: "all", do: ["add"] },
        bookings: { see: "who = me", show: "all", do: ["add", "edit", "cancel", "again"] },
      },
    },
  }),
};
/** Shelves with a floor and a ceiling, reached only by what a move, its parts or a repeat adds. */
const DEPOT: Source = {
  space: "depot",
  version: 1,
  body: JSON.stringify({
    space: "depot",
    name: "Depot",
    kinds: {
      shelves: {
        title: "name",
        fields: { name: { type: "text", need: true } },
        values: {
          held: "sum(goods.qty)",
          promised: "sum(order_lines.qty)",
          due: "sum(chores.load)",
        },
        rules: {
          floor: { say: "Not that many.", is: "held >= 0" },
          ceiling: { say: "Too many.", is: "held <= 9" },
          room: { say: "Too much promised.", is: "promised <= 5" },
          day: { say: "Too much to do.", is: "due <= 6" },
        },
      },
      goods: {
        posted: true,
        fields: {
          shelf: { type: "link", to: "shelves", need: true },
          qty: { type: "number", places: 0, signed: true, need: true },
          trip: { type: "link", to: "trips", auto: true },
        },
      },
      trips: {
        fields: {
          from: { type: "link", to: "shelves", need: true },
          to: { type: "link", to: "shelves", need: true },
          qty: { type: "number", places: 0, need: true },
        },
        stages: { asked: {}, out: {}, in: {} },
        moves: {
          send: {
            from: ["asked"],
            to: "out",
            makes: { kind: "goods", link: "trip", with: { shelf: "from", qty: "0 - qty" } },
          },
          land: {
            from: ["out"],
            to: "in",
            makes: { kind: "goods", link: "trip", with: { shelf: "to", qty: "qty" } },
          },
        },
      },
      quotes: {
        fields: { name: { type: "text", need: true } },
        stages: { open: {}, agreed: {} },
        moves: {
          agree: {
            from: ["open"],
            to: "agreed",
            makes: {
              kind: "orders",
              link: "quote",
              with: { name: "name" },
              parts: {
                from: "quote_lines",
                to: "order_lines",
                with: { shelf: "shelf", qty: "qty" },
              },
            },
          },
          reopen: { from: ["agreed"], to: "open" },
        },
      },
      quote_lines: {
        fields: {
          quote: { type: "link", to: "quotes", part: true, need: true },
          shelf: { type: "link", to: "shelves", need: true },
          qty: { type: "number", places: 0, need: true },
        },
      },
      orders: {
        fields: {
          name: { type: "text", need: true },
          quote: { type: "link", to: "quotes", auto: true },
        },
      },
      order_lines: {
        fields: {
          order: { type: "link", to: "orders", part: true, need: true },
          shelf: { type: "link", to: "shelves", need: true },
          qty: { type: "number", places: 0, need: true },
        },
      },
      chores: {
        fields: {
          shelf: { type: "link", to: "shelves", need: true },
          load: { type: "number", places: 0, need: true },
          on: { type: "date", need: true },
          every: { type: "choice", of: ["week", "month"] },
        },
        stages: { todo: {}, done: { locks: true } },
        moves: { finish: { from: ["todo"], to: "done" } },
        repeats: { every: "every", on: "on", when: "stage = 'done'" },
      },
    },
  }),
};
/** Rounds that give a turn to each member still in, and copy the lines still wanted. */
const TURNS: Source = {
  space: "turns",
  version: 1,
  body: JSON.stringify({
    space: "turns",
    name: "Turns",
    kinds: {
      crew: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          lead: { type: "person", start: "me" },
          n: { type: "number", places: 0, need: true },
          is_in: { type: "choice", of: ["yes", "no"], need: true },
        },
        values: { taken: "sum(turns.n)" },
        rules: { few: { say: "Too many.", is: "taken <= 9" } },
      },
      rounds: {
        fields: { on: { type: "date", need: true } },
        stages: { open: {}, over: {} },
        values: { due: "count(turns)" },
        moves: {
          give: {
            from: ["open"],
            to: "open",
            makes: {
              kind: "turns",
              link: "round",
              once: true,
              each: { who: "crew" },
              where: "is_in = 'yes' and taken <= 7",
              with: { n: "n", on: "this.on" },
            },
          },
          copy: {
            from: ["open"],
            to: "over",
            makes: {
              kind: "sheets",
              link: "round",
              parts: { from: "lines", to: "marks", where: "n > 1", with: { n: "n" } },
            },
          },
        },
      },
      lines: {
        fields: {
          round: { type: "link", to: "rounds", part: true, need: true },
          n: { type: "number", places: 0, need: true },
        },
      },
      sheets: { fields: { round: { type: "link", to: "rounds" } } },
      marks: {
        fields: {
          sheet: { type: "link", to: "sheets", part: true, need: true },
          n: { type: "number", places: 0, need: true },
        },
      },
      turns: {
        fields: {
          who: { type: "link", to: "crew", need: true },
          round: { type: "link", to: "rounds" },
          n: { type: "number", places: 0, need: true },
          on: { type: "date", need: true },
        },
      },
    },
    roles: {
      lead: {
        crew: { see: "lead = me", do: ["add"] },
        rounds: { see: "all", do: ["add", "give"] },
        turns: { see: "who.lead = me", do: ["add"] },
      },
    },
  }),
};
/** Dues that payments settle, so what one kind adds brings the next of another, up to a ceiling. */
const DUES: Source = {
  space: "dues",
  version: 1,
  body: JSON.stringify({
    space: "dues",
    name: "Dues",
    kinds: {
      members: {
        title: "name",
        fields: { name: { type: "text", need: true } },
        values: { open: "count(dues where n_paid = 0)" },
        rules: { few: { say: "Too many open.", is: "open <= 3" } },
      },
      dues: {
        fields: {
          member: { type: "link", to: "members", need: true },
          n: { type: "number", places: 0, need: true },
          on: { type: "date", need: true },
          every: { type: "choice", of: ["week", "month"] },
        },
        values: { n_paid: "sum(paid.n)" },
        repeats: { every: "every", on: "on", when: "n_paid >= n" },
      },
      paid: {
        posted: true,
        fields: {
          due: { type: "link", to: "dues", need: true },
          n: { type: "number", places: 0, need: true },
        },
      },
    },
    roles: {
      desk: {
        members: { see: "all" },
        dues: { see: "all", do: ["add"] },
        paid: { see: "all", do: ["add", "reverse"] },
      },
    },
  }),
};
/** Hires that stay paid, whole and few once they are settled, whoever changes what that stands on. */
const HIRES: Source = {
  space: "hires",
  version: 1,
  body: JSON.stringify({
    space: "hires",
    name: "Hires",
    kinds: {
      hires: {
        title: "name",
        fields: {
          name: { type: "text", need: true },
          lead: { type: "person", need: true, start: "me" },
          fee: { type: "money", need: true },
          until: { type: "date" },
        },
        stages: {
          open: {},
          settled: {
            always: {
              paid: { say: "It isn't paid.", is: "owed = 0", tell: true },
              whole: { say: "Something has to go out.", is: "count(items) > 0" },
              few: {
                say: "Too many yards.",
                is: "count(yards where this.fee >= 0 and stage = 'used') < 4",
              },
            },
          },
        },
        moves: {
          settle: { from: ["open"], to: "settled" },
          reopen: { from: ["settled"], to: "open" },
        },
        values: { owed: "fee - sum(money.amount)" },
      },
      items: {
        fields: {
          hire: { type: "link", to: "hires", part: true, need: true },
          what: { type: "text", need: true },
        },
        unique: { fields: ["hire", "what"], say: "That is on this hire already." },
      },
      money: {
        posted: true,
        fields: {
          hire: { type: "link", to: "hires", need: true },
          amount: { type: "money", need: true },
        },
      },
      yards: {
        fields: { place: { type: "text" } },
        stages: { used: {}, empty: {} },
        moves: {
          clear: { from: ["used"], to: "empty" },
          use: { from: ["empty"], to: "used" },
        },
      },
    },
    roles: {
      desk: {
        // Everyone's by name, and one's own with its money.
        hires: [
          { see: "all", show: ["name", "stage", "until"], do: ["add"] },
          { see: "lead = me", show: "all", do: ["add", "edit", "settle", "reopen"] },
        ],
        yards: { see: "all", do: ["add"] },
      },
      till: { money: { see: "all", do: ["add", "reverse"] } },
    },
  }),
};
const COMPANIES: Readonly<Record<string, ReadonlyArray<Source>>> = {
  ...(process.env.STORE_ALL
    ? Object.fromEntries(
        ["admissions", "clinic", "coaching", "rental", "tasks"].map((one) => [one, fixture(one)]),
      )
    : {}),
  invoices: fixture("invoices"),
  shop: fixture("shop"),
  notes: [NOTES],
  desk: [DESK],
  depot: [DEPOT],
  hires: [HIRES],
  dues: [DUES],
  turns: [TURNS],
  ...Object.fromEntries(
    Object.entries(FIRST_MONTHS).map(([name, body]) => {
      const space = name.toLowerCase();
      return [space, [{ space, version: 1, body }]];
    }),
  ),
  work: ["clients", "projects", "tasks", "deals", "invoices", "spending", "bank"].map((one) =>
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
  const link = (to: string) => {
    const from = to === ANY ? Object.values(s.by).flat() : s.by[to]!;
    return from.length > 0 ? d.pick(from).id : null;
  };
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
      return d.pick([
        "Nila Foods",
        "Émile",
        "EMILE",
        " émile",
        "plain",
        "x'); DROP TABLE avalon_people; --",
      ]);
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
  if (k.d.posted || d.next() < 0.15) return { do: "reverse", id };
  const moves = Object.entries(k.d.moves ?? {});
  if (moves.length > 0 && d.next() < 0.5) {
    const fits = moves.filter(([, move]) => move.from.includes(find(s, id)!.stage));
    const [by, move] = d.pick(fits.length > 0 ? fits : moves);
    return { do: "move", id, by, with: given(move.asks ?? [], true) };
  }
  const names = Object.keys(k.fields).filter((name) => k.fields[name]!.d.type !== "serial");
  return {
    do: "edit",
    id,
    rev: d.next() < 0.05 ? rev + 1 : rev,
    with: given([d.pick(names)], true),
  };
};

/** Something new that links to the record the same request adds as "new". */
const linkingTo = (d: Dice, c: C, kind: string) => {
  const ways = Object.values(c.kinds).flatMap((k) =>
    Object.values(k.fields)
      .filter((f) => f.ty.t === "link" && (f.ty.to === kind || f.ty.to === ANY))
      .map((f) => ({ k, field: f.name })),
  );
  if (ways.length === 0) return undefined;
  const { k, field } = d.pick(ways);
  return (s: State): Cmd => ({
    do: "add",
    kind: k.name,
    with: {
      ...Object.fromEntries(
        Object.values(k.fields)
          .filter((f) => f.d.need && f.d.type !== "serial")
          .map((f) => [f.name, someValue(d, s, f.ty)]),
      ),
      [field]: "$new",
    },
  });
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
  const ask = { kind, size, ...(list === undefined ? {} : { list }) };
  let page = yield* store.list(org, who, ask);
  while (page) {
    rows.push(...page.rows);
    if (page.next === undefined) return { ...page, rows };
    page = yield* store.list(org, who, { ...ask, cursor: page.next });
  }
  return undefined;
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
    assert.deepStrictEqual(
      got?.rows.map((row) => row.closed ?? []),
      rows?.map((row) => closedFor(e, find(s, row.id as string)!)),
      `${at}: ${kind} closed`,
    );
  }
  for (const list of c.lists) {
    const got = yield* everything(store, org, who, list.kind, list.id, 3);
    const rows = want.lists[list.id];
    const name = `${at}: list ${list.id}`;
    assert.deepStrictEqual(
      got?.rows.map((row) => row.id),
      rows?.rows.map((row) => row.id),
      name,
    );
    assert.strictEqual(got?.count, rows?.count, name);
    assert.deepStrictEqual(plain(got?.total), plain(rows?.total), `${name} total`);
  }
  for (const [name, figure] of Object.entries(c.figures)) {
    const got = yield* store.figure(org, who, { name });
    assert.deepStrictEqual(plain(got?.value), plain(want.figures[name]), `${at}: ${name}`);
    const mine = e.mine(figure.node, "");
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

const SEED = Number(process.env.STORE_SEED ?? 7);
const STEPS = Number(process.env.STORE_STEPS ?? 250);
it.effect.each(Object.entries(COMPANIES))(
  "gives everyone in %s the answers the in-memory engine gives, after random requests",
  ([, sources]) =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const c = yield* published(store, "org", sources);
      const d = dice(SEED);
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
        const [first] = commands;
        if (first?.do === "add" && d.next() < 0.5) {
          const part = linkingTo(d, c, first.kind);
          commands[0] = { ...first, as: "new" };
          if (part) commands.push(part(state));
        }
        const want = decide(c, state, who, commands);
        const got = yield* store.act("org", who, {
          requestId: `r${step}`,
          via: "app",
          commands,
        });
        const { at: _, ...said } = "no" in want ? want : { ...want, at: undefined };
        const expected =
          "ok" in want
            ? {
                wrote: want.wrote
                  .filter(({ id, rev }) => find(state, id)?.rev !== rev)
                  .map(({ id, kind, rev }) => ({
                    id,
                    kind,
                    rev,
                    ...(id === want.names.new ? { as: "new" } : {}),
                  })),
              }
            : said;
        assert.deepStrictEqual(shape(got), expected, `step ${step}: ${JSON.stringify(commands)}`);
        if ("ok" in want) {
          state = want.state;
          saved += 1;
        }
        if (step % 50 !== 49) continue;
        for (const one of [owner, ...others])
          yield* sameAnswers(store, "org", c, state, one, `step ${step} ${one.roles.join("+")}`);
      }
      assert.isAbove(saved, STEPS / 10);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
);

const owner: Who = { id: "rhea", owner: true, roles: [] };
const memory = makeMigratedSqliteLayer();
const onDisk = makeMigratedSqliteLayer({ storage: "file" });
const count = Effect.fn(function* (table: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql(table)}`;
  return row!.n;
});
const act = (
  store: SpaceStore,
  org: string,
  requestId: string,
  commands: ReadonlyArray<Cmd>,
  who = owner,
) => store.act(org, who, { requestId, via: "app", commands });
const wrote = (outcome: Outcome) => {
  if (!("ok" in outcome)) throw new Error(JSON.stringify(outcome));
  return outcome.wrote;
};

it.effect(
  "freezes legacy credit notes on update and assigns only the remaining tax to new credits",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const legacy = source("invoices", "starters/before/invoices.3.yaml");
      const notes = /\n  credit_notes:\n[\s\S]*?(?=\n  advances:)/;
      const before = COMPANIES.work!.map((one) =>
        one.space !== "invoices"
          ? one
          : { ...one, body: one.body.replace(notes, legacy.body.match(notes)![0]) },
      );
      yield* published(store, "org", before);
      const issue = (id: string): Cmd => ({
        do: "move",
        id,
        by: "issue",
        with: { issued: "2026-12-22" },
      });
      const credit = (as: string, amount: number): Cmd => ({
        do: "add",
        kind: "credit_notes",
        as,
        with: { invoice: "invoices:1", amount },
      });
      wrote(
        yield* act(store, "org", "old", [
          {
            do: "add",
            kind: "invoices",
            as: "bill",
            with: { what: "Prints", typed_total: 10000, typed_tax: 1526 },
          },
          issue("$bill"),
        ]),
      );
      wrote(
        yield* act(store, "org", "credit", [
          credit("one", 3333),
          issue("$one"),
          credit("two", 3333),
          issue("$two"),
          credit("prior", 3334),
          issue("$prior"),
          { do: "move", id: "$prior", by: "void" },
        ]),
      );
      const tax = (n: number) =>
        store.record("org", owner, `credit_notes:${n}`).pipe(
          Effect.map((row) => {
            const value = row?.cells.tax;
            return value && typeof value === "object" ? Object.values(value)[0] : value;
          }),
        );
      assert.strictEqual(yield* tax(1), 509);
      const voided = yield* tax(3);
      assert.strictEqual(voided, 509);
      const updated = yield* store.publish("org", {
        over: 1,
        by: owner.id,
        checkId: "new-invoices",
        holds: true,
        sources: COMPANIES.work!.map((one) =>
          one.space !== "invoices" ? one : { ...one, version: 2 },
        ),
      });
      assert.deepStrictEqual(updated, { ok: true, definition: 2 });
      wrote(yield* act(store, "org", "last", [credit("three", 3334), issue("$three")]));
      assert.deepStrictEqual(
        [yield* tax(1), yield* tax(2), yield* tax(3), yield* tax(4)],
        [509, 509, voided, 508],
      );
      wrote(
        yield* act(store, "org", "replace", [
          { do: "move", id: "credit_notes:1", by: "void" },
          credit("four", 3333),
          issue("$four"),
        ]),
      );
      assert.deepStrictEqual(
        [yield* tax(1), yield* tax(2), yield* tax(3), yield* tax(4), yield* tax(5)],
        [509, 509, voided, 508, 509],
      );
    }).pipe(Effect.provide(memory)),
);

it.effect("keeps two companies with the same Space apart, in reads, links and the tables", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    yield* published(store, "a", COMPANIES.invoices!);
    yield* published(store, "b", COMPANIES.invoices!);
    const [mine] = wrote(
      yield* act(store, "a", "r1", [
        { do: "add", kind: "clients", with: { name: "Only in A" } },
        { do: "add", kind: "clients", with: { name: "Second in A" } },
      ]),
    );
    const [theirs] = wrote(
      yield* act(store, "b", "r1", [{ do: "add", kind: "clients", with: { name: "Only in B" } }]),
    );
    // The same id in both: each company counts its own.
    assert.strictEqual(mine!.id, theirs!.id);
    assert.strictEqual((yield* store.record("b", owner, theirs!.id))?.cells.name, "Only in B");
    assert.isUndefined(yield* store.record("b", owner, "clients:2"));
    assert.strictEqual((yield* store.titles("b", owner, ["clients:1", "clients:2"])).size, 1);
    assert.strictEqual(
      (yield* store.list("b", owner, { kind: "clients", search: "only" }))?.count,
      1,
    );
    assert.deepStrictEqual(
      yield* act(store, "b", "r2", [
        { do: "add", kind: "invoices", with: { client: "clients:2" } },
      ]),
      { no: "Not found.", rule: "not found", field: "client", step: 0 },
    );
    assert.strictEqual((yield* store.history("b", owner, "clients:1"))?.length, 1);

    // And not only through the store: the tables themselves refuse it.
    const kinds = yield* sql<{ org: string; name: string; kind: number }>`SELECT org_id AS org,
      name, kind FROM avalon_engine_kinds`;
    const table = (org: string, name: string) =>
      `avalon_k_${kinds.find((one) => one.org === org && one.name === name)!.kind}`;
    const [rid] = yield* sql<{ rid: number }>`SELECT rid FROM avalon_engine_ids
      WHERE org_id = 'a' AND id = 'clients:2'`;
    const stamps = "'x', '2026', '2026', '2026'";
    const filed = yield* sql
      .unsafe(
        `INSERT INTO ${table("b", "clients")} (rid, cur, added_by, added_at, changed_at, stage_since) VALUES (?, 'INR', ${stamps})`,
        [rid!.rid],
      )
      .pipe(Effect.flip);
    assert.strictEqual(filed.reason._tag, "ConstraintError");
    const crossed = yield* sql`INSERT INTO avalon_engine_changes
        (org_id, kind, rid, rev, at, by_id, via, op, definition)
      SELECT 'b', kind, rid, 1, 0, 'x', 'app', 'edit', 1 FROM avalon_engine_ids
      WHERE rid = ${rid!.rid}`.pipe(Effect.flip);
    assert.strictEqual(crossed.reason._tag, "ConstraintError");
  }).pipe(Effect.provide(onDisk)),
);

it.effect("holds a link to any record to its own company, and lists what links to one", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    yield* published(store, "a", [NOTES]);
    yield* published(store, "b", [NOTES]);
    yield* act(store, "b", "r1", [{ do: "add", kind: "clients", with: { name: "In B" } }]);
    const [client, job, note] = wrote(
      yield* act(store, "a", "r1", [
        { do: "add", kind: "clients", as: "c", with: { name: "In A" } },
        { do: "add", kind: "jobs", as: "j", with: { name: "Job", client: "$c" } },
        { do: "add", kind: "notes", with: { about: "$j" } },
      ]),
    );
    // A change to a saved record says what it is worth with all that counts towards it.
    const dry = yield* store.act("a", owner, {
      requestId: "dry",
      via: "app",
      commands: [{ do: "edit", id: client!.id, with: { name: "In A" } }],
      dry: true,
      shown: { clients: ["notes"] },
    });
    assert.strictEqual("ok" in dry && dry.would?.[0]?.cells.notes, 1);
    const linkedTo = (to: string) =>
      store.list("a", owner, { kind: "notes", linked: { field: "about", to } });
    assert.deepStrictEqual(
      (yield* linkedTo(job!.id))?.rows.map((row) => row.id),
      [note!.id],
    );
    assert.strictEqual((yield* linkedTo(client!.id))?.count, 0);

    const [table] = yield* sql<{ kind: number; field: number }>`SELECT k.kind, f.field
      FROM avalon_engine_kinds k JOIN avalon_engine_fields f ON f.kind = k.kind
      WHERE k.org_id = 'a' AND k.name = 'notes' AND f.name = 'about'`;
    const [theirs] = yield* sql<{
      rid: number;
    }>`SELECT rid FROM avalon_engine_ids WHERE org_id = 'b'`;
    const crossed = yield* sql
      .unsafe(`UPDATE avalon_k_${table!.kind} SET f_${table!.field} = ?`, [theirs!.rid])
      .pipe(Effect.flip);
    assert.strictEqual(crossed.reason._tag, "ConstraintError");
  }).pipe(Effect.provide(memory)),
);

it.effect("keeps a settled hire true whichever record changes what it stands on", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", [HIRES]);
    const yard: Cmd = { do: "add", kind: "yards", with: { place: "North" } };
    yield* act(store, "org", "r1", [
      yard,
      yard,
      yard,
      { do: "add", kind: "hires", as: "h", with: { name: "Marquee", fee: 900 } },
      { do: "add", kind: "items", with: { hire: "$h", what: "Tent" } },
      { do: "add", kind: "money", with: { hire: "$h", amount: 900 } },
      { do: "move", id: "$h", by: "settle" },
    ]);
    const refused = Effect.fn(function* (requestId: string, cmd: Cmd, who = owner) {
      const outcome = yield* store.act("org", who, { requestId, via: "app", commands: [cmd] });
      return "no" in outcome ? [outcome.rule, outcome.no] : "saved";
    });
    // None of these names the hire, so the store has to find it by itself.
    assert.deepStrictEqual(yield* refused("r2", yard), ["few", "Too many yards."]);
    const back: Cmd = { do: "reverse", id: "money:1" };
    assert.deepStrictEqual(yield* refused("r3", back), ["paid", "It isn't paid."]);
    assert.deepStrictEqual(yield* refused("r4", { do: "reverse", id: "items:1" }), [
      "whole",
      "Something has to go out.",
    ]);
    // Told, in its words alone, to someone who can't open the hire it is about.
    const till = { id: "ben", owner: false, roles: ["till"] };
    assert.deepStrictEqual(yield* refused("r5", back, till), ["hidden", "It isn't paid."]);
    // An Undo of the payment, and a yard that comes back once another took its place.
    const app = { via: "app" };
    const undone = yield* store.takeBack("org", owner, {
      ...app,
      records: [{ id: "money:1", rev: 1 }],
    });
    assert.deepStrictEqual(undone, {
      gone: [],
      stayed: [{ id: "money:1", why: "rule" }],
      hidden: 0,
    });
    assert.strictEqual(yield* refused("r6", { do: "reverse", id: "yards:1" }), "saved");
    assert.strictEqual(yield* refused("r7", yard), "saved");
    const again = yield* store.putBack("org", owner, {
      ...app,
      records: [{ id: "yards:1", rev: 2 }],
    });
    assert.deepStrictEqual(again, {
      gone: [],
      stayed: [{ id: "yards:1", why: "rule" }],
      hidden: 0,
    });
    // Two at once are too many where either alone would do.
    const both = (requestId: string, by: string) =>
      store.act("org", owner, {
        requestId,
        via: "app",
        commands: ["yards:2", "yards:3"].map((id) => ({ do: "move" as const, id, by })),
      });
    assert.property(yield* both("m1", "clear"), "ok");
    assert.strictEqual(yield* refused("m2", yard), "saved");
    assert.include(yield* both("m3", "use"), { no: "Too many yards." });
    assert.strictEqual(yield* refused("m4", { do: "move", id: "yards:2", by: "use" }), "saved");
    // A new version that asks more of what is settled looks at what already is.
    const more = { ...HIRES, version: 2, body: HIRES.body.replace("(items) > 0", "(items) > 1") };
    const { definition } = yield* store.company("org");
    const newer = { sources: [more], over: definition, checkId: "c", by: "rhea", holds: true };
    const stopped = yield* store.publish("org", newer);
    assert.include("say" in stopped ? stopped.say : "", "Something has to go out.");

    yield* act(store, "org", "r8", [{ do: "move", id: "hires:1", by: "reopen" }]);
    assert.strictEqual(yield* refused("r9", back, till), "saved");
  }).pipe(Effect.provide(memory)),
);

it.effect("keeps every rule of a Space a newer version would refuse, or saves nothing", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const doubling = Object.fromEntries(
      Array.from({ length: 41 }, (_, i) => [`v${i}`, i === 0 ? "n + n" : `v${i - 1} + v${i - 1}`]),
    );
    const boxes = (version: number, kind: object): Source => ({
      space: "boxes",
      version,
      body: JSON.stringify({
        space: "boxes",
        name: "Boxes",
        kinds: {
          boxes: {
            fields: { n: { type: "number", places: 0, need: true } },
            rules: { few: { say: "Too many.", is: "n < 5" } },
            ...kind,
          },
        },
      }),
    });
    yield* published(yield* newStore, "org", [boxes(1, {})]);
    /** Live although this version wouldn't publish it, as after an update that reads it otherwise. */
    const startsOn = Effect.fnUntraced(function* (one: Source) {
      yield* sql`INSERT INTO avalon_engine_versions (org_id, space, version, body, check_id, by_id, at)
        VALUES ('org', 'boxes', ${one.version}, ${one.body}, 'check', 'rhea', 0)`;
      yield* sql`UPDATE avalon_engine_spaces SET live = ${one.version} WHERE org_id = 'org'`;
      const store = yield* newStore;
      const add = (n: number) =>
        act(store, "org", `add-${one.version}-${n}`, [{ do: "add", kind: "boxes", with: { n } }]);
      return { store, add };
    });
    const costly = boxes(2, { values: doubling });
    assert.isAbove(compileSources([costly]).problems.length, 0);
    const now = yield* startsOn(costly);
    assert.property(yield* now.add(1), "ok");
    assert.include(yield* now.add(9), { no: "Too many." });

    const { store, add } = yield* startsOn(boxes(3, { values: { lost: "gone + 1" } }));
    for (const n of [2, 9]) assert.include(yield* add(n), { rule: "unruled" });
    assert.lengthOf((yield* store.list("org", owner, { kind: "boxes" }))!.rows, 1);
    const { definition } = yield* store.company("org");
    const put = yield* store.publish("org", {
      sources: [boxes(4, {})],
      over: definition,
      checkId: "check",
      by: owner.id,
    });
    assert.isTrue(put.ok, JSON.stringify(put));
    assert.property(yield* add(3), "ok");
  }).pipe(Effect.provide(memory)),
);

it.effect("forgets a definition read inside a write that is undone", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    yield* published(store, "org", COMPANIES.invoices!);
    const spaces = Effect.map(store.company("org"), (one) => one.sources.map(({ space }) => space));
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* published(store, "org", [NOTES]);
          assert.deepStrictEqual(yield* spaces, ["notes"]);
          return yield* Effect.fail("undone");
        }),
      )
      .pipe(Effect.flip);
    assert.deepStrictEqual(yield* spaces, ["invoices"]);
    // The next one published takes the number the undone one had.
    yield* published(store, "org", COMPANIES.shop!);
    assert.deepStrictEqual(yield* spaces, ["shop"]);
  }).pipe(Effect.provide(memory)),
);

it.effect("leaves nothing half written after a resend, a refusal, a dry run or a crash", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    yield* published(store, "org", COMPANIES.invoices!);
    const bill: ReadonlyArray<Cmd> = [
      { do: "add", kind: "clients", as: "c", with: { name: "Nila Foods" } },
      { do: "add", kind: "invoices", as: "i", with: { client: "$c" } },
      { do: "add", kind: "lines", with: { invoice: "$i", what: "Logo", qty: 2, rate: 5000 } },
      { do: "move", id: "$i", by: "send", with: { issued: "2026-12-01", due: "2026-12-15" } },
    ];
    const tables = [
      "avalon_engine_ids",
      "avalon_engine_changes",
      "avalon_engine_words_of",
      "avalon_engine_requests",
    ];
    const counts = Effect.gen(function* () {
      const counters = yield* sql`SELECT name, n FROM avalon_engine_counters ORDER BY name`;
      return [...(yield* Effect.forEach(tables, count)), counters];
    });
    const nothing = yield* counts;

    const dry = yield* store.act("org", owner, {
      requestId: "r0",
      via: "app",
      commands: bill,
      dry: true,
    });
    assert.strictEqual(wrote(dry).length, 3);
    assert.deepStrictEqual(yield* counts, nothing);

    // A crash after the first rows are in: the last thing a request writes is refused.
    yield* sql`CREATE TRIGGER broken BEFORE INSERT ON avalon_engine_requests
      BEGIN SELECT RAISE(ABORT, 'the disk is gone'); END`;
    yield* act(store, "org", "r1", bill).pipe(Effect.flip);
    yield* sql`DROP TRIGGER broken`;
    assert.deepStrictEqual(yield* counts, nothing);

    const first = yield* act(store, "org", "r1", bill);
    const invoice = wrote(first).find((one) => one.as === "i")!;
    const after = yield* counts;
    assert.deepStrictEqual(yield* act(store, "org", "r1", bill), { ...first, repeat: true });
    const other = yield* act(store, "org", "r1", bill.slice(0, 1));
    assert.strictEqual("no" in other && other.rule, "request");
    const tooMuch = yield* act(store, "org", "r2", [
      { do: "add", kind: "clients", with: { name: "Gone again" } },
      {
        do: "add",
        kind: "payments",
        with: {
          invoice: invoice.id,
          how: "cash",
          amount: 10_001,
          arrived: 10_001,
          paid_on: "2026-12-10",
        },
      },
    ]);
    assert.strictEqual("no" in tooMuch && tooMuch.rule, "not_overpaid");
    const stale = yield* act(store, "org", "r3", [
      { do: "edit", id: "clients:1", rev: 9, with: { name: "Late" } },
    ]);
    assert.strictEqual("no" in stale && stale.rule, "rev");
    assert.deepStrictEqual(yield* counts, after);

    // The refused tries used no number: the next invoice sent is the second.
    yield* act(store, "org", "r4", [
      { do: "add", kind: "invoices", as: "i", with: { client: "clients:1" } },
      { do: "add", kind: "lines", with: { invoice: "$i", what: "Site", rate: 100 } },
      { do: "move", id: "$i", by: "send", with: { issued: "2026-12-01", due: "2026-12-15" } },
    ]);
    const numbers = yield* store.list("org", owner, { kind: "invoices" });
    assert.deepStrictEqual(
      numbers?.rows.map((row) => row.cells.number),
      ["INV-2026-0001", "INV-2026-0002"],
    );
  }).pipe(Effect.provide(memory)),
);

it.effect(
  "changes the tables under records it holds, and gives a dropped field back with its data",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const body = (extra: { qty?: boolean; places?: number; stages?: string; kinds?: string }) =>
        `{ space: s, name: S, kinds: { jobs: { title: name, fields: { name: { type: text, need: true }${
          extra.qty === false ? "" : `, qty: { type: number, places: ${extra.places ?? 0} }`
        } }${extra.stages ?? ""} }${extra.kinds ?? ""} } }`;
      const go = Effect.fn(function* (version: number, text: string) {
        const { definition } = yield* store.company("org");
        return yield* store.publish("org", {
          sources: [{ space: "s", version, body: text }],
          over: definition,
          checkId: "c",
          by: "rhea",
        });
      });
      assert.isTrue((yield* go(1, body({}))).ok);
      yield* act(store, "org", "r1", [{ do: "add", kind: "jobs", with: { name: "One", qty: 7 } }]);
      const cells = Effect.map(store.record("org", owner, "jobs:1"), (row) => {
        const {
          added_by: _,
          added_at: _at,
          changed_at: _changed,
          stage_since: _since,
          ...rest
        } = row!.cells;
        return rest;
      });
      assert.isTrue((yield* go(2, body({ qty: false }))).ok);
      assert.deepStrictEqual(yield* cells, { name: "One" });
      const stages = `, stages: { open: {}, shut: {} }, moves: { shut: { from: [open], to: shut } }, unique: [name]`;
      const kinds = `, notes: { title: what, fields: { what: { type: text }, job: { type: link, to: jobs } } }`;
      assert.isTrue((yield* go(3, body({ places: 2, stages, kinds }))).ok);
      assert.deepStrictEqual(yield* cells, { name: "One", qty: 7, stage: "open" });
      const next = yield* act(store, "org", "r2", [
        { do: "edit", id: "jobs:1", with: { qty: 1.25 } },
        { do: "move", id: "jobs:1", by: "shut" },
        { do: "add", kind: "notes", with: { what: "Done", job: "jobs:1" } },
      ]);
      assert.isTrue("ok" in next);
      assert.deepStrictEqual(yield* cells, { name: "One", qty: 1.25, stage: "shut" });
      const notes = yield* store.list("org", owner, {
        kind: "notes",
        linked: { field: "job", to: "jobs:1" },
      });
      assert.strictEqual(notes?.count, 1);
      const same = yield* act(store, "org", "r3", [
        { do: "add", kind: "jobs", with: { name: "One" } },
      ]);
      assert.strictEqual("no" in same && same.rule, "unique");
      const late = yield* store.publish("org", {
        sources: [{ space: "s", version: 4, body: body({}) }],
        over: 1,
        checkId: "c",
        by: "rhea",
      });
      assert.isFalse(late.ok);
    }).pipe(Effect.provide(memory)),
);

it.effect("tells a listener what it missed and then each change, once", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", COMPANIES.invoices!);
    const missed = yield* act(store, "org", "r1", [
      { do: "add", kind: "clients", with: { name: "One" } },
    ]);
    const heard = yield* store.changes("org", 0).pipe(
      Stream.tap((one) =>
        one.definition
          ? act(store, "org", "r2", [
              { do: "add", kind: "invoices", with: { client: "clients:1" } },
            ])
          : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
    );
    const seq = "ok" in missed ? missed.seq : 0;
    assert.deepStrictEqual(
      [...heard],
      [
        { seq, kinds: ["clients"], definition: true },
        { seq: seq + 1, kinds: ["invoices"], definition: false },
      ],
    );
  }).pipe(Effect.provide(onDisk)),
);

it.effect(
  "shares one materialized pass per read session with exact parity, indexes, and temp cleanup",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const sql = yield* SqlClient.SqlClient;
      yield* published(store, "org", COMPANIES.work!);
      const indexes = yield* sql<{ name: string; sql: string | null }>`SELECT name, sql
        FROM sqlite_master WHERE type = 'index'`;
      assert.isTrue(indexes.some((i) => i.name === "avalon_engine_ids_kind_id"));
      assert.isTrue(indexes.some((i) => i.sql?.includes("WHERE gone_at IS NULL")));

      const [client] = wrote(
        yield* act(store, "org", "c1", [{ do: "add", kind: "clients", with: { name: "Kaveri" } }]),
      );
      const invoices: Array<string> = [];
      for (let b = 0; b < 5; b += 1) {
        const added = wrote(
          yield* act(
            store,
            "org",
            `inv-${b}`,
            Array.from({ length: 42 }, (_, j) => ({
              do: "add" as const,
              kind: "invoices",
              with: {
                what: `Work ${b}-${j}`,
                client: client!.id,
                currency: j % 7 === 0 ? "USD" : "INR",
                typed_total: (1000 + j) * 100,
                due: "2026-12-10",
                private: j === 0 ? "yes" : "no",
              },
            })),
          ),
        );
        invoices.push(...added.map((w) => w.id));
      }
      const issued = invoices.filter((_, i) => i % 5 !== 0);
      yield* act(
        store,
        "org",
        "issue",
        issued.map((id) => ({ do: "move", id, by: "issue", with: { issued: "2026-12-01" } })),
      );
      yield* act(
        store,
        "org",
        "pay",
        issued.slice(0, 40).map((id) => ({
          do: "add",
          kind: "payments",
          with: { invoice: id, how: "cash", amount: 500 * 100, paid_on: "2026-12-15" },
        })),
      );

      const snapshot = (who: Who) =>
        Effect.all({
          open: store.list("org", who, { kind: "invoices", list: "invoices__home.open", size: 10 }),
          drafts: store.list("org", who, {
            kind: "invoices",
            list: "invoices__home.drafts",
            size: 10,
          }),
          paid: store.list("org", who, { kind: "invoices", list: "invoices__home.paid", size: 10 }),
          all: store.list("org", who, { kind: "invoices", list: "invoices__home.all", size: 10 }),
          owed: store.figure("org", who, { name: "invoices__owed" }),
          overdue: store.figure("org", who, { name: "invoices__overdue" }),
          received: store.figure("org", who, { name: "invoices__received", by: "month" }),
        });

      const books: Who = { id: "ana", owner: false, roles: ["bookkeeper"] };
      for (const who of [owner, books]) {
        const direct = yield* snapshot(who);
        const shared = yield* withReadSession(sql, "org", snapshot(who));
        assert.deepStrictEqual(shared, direct);
      }
      // Two people read in one session each keep to what they may see themselves.
      const drafts: Who = { id: "leo", owner: false, roles: ["keeps_drafts"] };
      const apart = [yield* snapshot(books), yield* snapshot(drafts)];
      assert.notDeepEqual(apart[0], apart[1]);
      assert.deepStrictEqual(
        yield* withReadSession(sql, "org", Effect.all([snapshot(books), snapshot(drafts)])),
        apart,
      );
      // Private invoices (5 total: 1 per batch of 42) stay hidden from `books`.
      const ownerAll = yield* withReadSession(
        sql,
        "org",
        store.list("org", owner, { kind: "invoices", list: "invoices__home.all", size: 1 }),
      );
      const booksAll = yield* withReadSession(
        sql,
        "org",
        store.list("org", books, { kind: "invoices", list: "invoices__home.all", size: 1 }),
      );
      assert.strictEqual(ownerAll?.count, 210);
      assert.strictEqual(booksAll?.count, 205);

      yield* withReadSession(
        sql,
        "org",
        Effect.andThen(
          store.list("org", owner, { kind: "invoices", list: "invoices__home.open", size: 1 }),
          Effect.fail("boom"),
        ),
      ).pipe(Effect.flip);
      const leftover = yield* sql<{ name: string }>`SELECT name FROM sqlite_temp_master
        WHERE name LIKE '_avalon_pass_%'`;
      assert.deepStrictEqual(leftover, []);
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "catches duplicate spoken money amounts and enforces rules and unique on fields set by a move",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const body = `space: checks
name: Checks
kinds:
  payments:
    posted: true
    title: ref
    same: [ref, amount]
    fields:
      ref: {type: text, need: true}
      amount: {type: money, need: true}
  bills:
    title: ref
    unique: {fields: [amount], say: "Duplicate bill amount."}
    fields:
      ref: {type: text, need: true}
      amount: {type: money, need: true}
  rooms:
    title: name
    fields:
      name: {type: text, need: true}
      max_active: {type: number, start: "1"}
    rules:
      one_active: {say: "Too many active slots.", is: "count(slots where active = 'yes') <= max_active"}
  slots:
    title: label
    unique: {fields: [room, active], where: "active = 'yes'", say: "Already an active slot in this room."}
    fields:
      label: {type: text, need: true}
      room: {type: link, to: rooms, need: true}
      active: {type: text, start: "'no'"}
    stages: {idle: {}, live: {}}
    moves:
      activate: {from: [idle], to: live, sets: {active: "'yes'"}}
`;
      yield* published(store, "org", [{ space: "checks", version: 1, body }]);

      // D23: spoken { minor, currency } triggers both `same` and `unique` on money fields.
      const p1 = yield* act(store, "org", "m1", [
        {
          do: "add",
          kind: "payments",
          with: { ref: "B1", amount: { minor: 5000, currency: "INR" } },
        },
      ]);
      assert.isTrue("ok" in p1);
      const p2 = yield* act(store, "org", "m2", [
        {
          do: "add",
          kind: "payments",
          with: { ref: "B1", amount: { minor: 5000, currency: "INR" } },
        },
      ]);
      assert.isTrue("ask" in p2, `expected same prompt, got ${JSON.stringify(p2)}`);

      const u1 = yield* act(store, "org", "m3", [
        {
          do: "add",
          kind: "bills",
          with: { ref: "U1", amount: { minor: 9900, currency: "INR" } },
        },
      ]);
      assert.isTrue("ok" in u1);
      const u2 = yield* act(store, "org", "m4", [
        {
          do: "add",
          kind: "bills",
          with: { ref: "U2", amount: { minor: 9900, currency: "INR" } },
        },
      ]);
      assert.strictEqual("no" in u2 && u2.rule, "unique");

      // D24: move.sets enforces both unique (even on a field mutated by sets) and parent rules.
      const [roomA, roomB, s1, s2, s3] = wrote(
        yield* act(store, "org", "s1", [
          { do: "add", kind: "rooms", as: "a", with: { name: "A", max_active: 5 } },
          { do: "add", kind: "rooms", as: "b", with: { name: "B", max_active: 0 } },
          { do: "add", kind: "slots", with: { label: "First", room: "$a" } },
          { do: "add", kind: "slots", with: { label: "Second", room: "$a" } },
          { do: "add", kind: "slots", with: { label: "Third", room: "$b" } },
        ]),
      );
      assert.isDefined(roomA);
      assert.isDefined(roomB);
      const a1 = yield* act(store, "org", "s2", [{ do: "move", id: s1!.id, by: "activate" }]);
      assert.isTrue("ok" in a1);
      const a2 = yield* act(store, "org", "s3", [{ do: "move", id: s2!.id, by: "activate" }]);
      assert.strictEqual("no" in a2 && a2.rule, "unique");
      const a3 = yield* act(store, "org", "s4", [{ do: "move", id: s3!.id, by: "activate" }]);
      assert.strictEqual("no" in a3 && a3.rule, "one_active");
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "saves forward and cyclic batch links, refuses scaled safe-integer overflows, and guards colon-less ids",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      const body = `space: batch
name: Batch
kinds:
  fo:
    title: name
    fields:
      name: {type: text, need: true}
  parents:
    title: name
    fields:
      name: {type: text, need: true}
      main: {type: link, to: kids}
      all: {type: link, to: kids, many: true}
      rate: {type: number, places: 2}
      huge: {type: number, places: 2, start: "100000000000000"}
  kids:
    title: name
    fields:
      name: {type: text, need: true}
      parent: {type: link, to: parents, need: true}
`;
      yield* published(store, "org", [{ space: "batch", version: 1, body }]);

      // D30: earlier-touched record edited to link (both single link and many links) to a later-added $name.
      const linked = yield* act(store, "org", "b1", [
        { do: "add", kind: "parents", as: "p", with: { name: "P1", huge: 1 } },
        { do: "add", kind: "kids", as: "k", with: { name: "K1", parent: "$p" } },
        { do: "edit", id: "$p", with: { main: "$k", all: ["$k"] } },
      ]);
      assert.isTrue("ok" in linked, `expected batch links to save, got ${JSON.stringify(linked)}`);
      const parentId = wrote(linked).find((one) => one.as === "p")!.id;
      const kidId = wrote(linked).find((one) => one.as === "k")!.id;
      const parentRow = yield* store.record("org", owner, parentId);
      assert.strictEqual(parentRow?.cells.main, kidId);
      assert.deepStrictEqual(parentRow?.cells.all, [kidId]);

      // Safe-integer overflow through $as edit and computed start formula refuses cleanly instead of CHECK crash.
      const bigEdit = yield* act(store, "org", "b2", [
        { do: "add", kind: "parents", as: "p", with: { name: "P2", huge: 1 } },
        { do: "edit", id: "$p", with: { rate: 100_000_000_000_000 } },
      ]);
      assert.strictEqual("no" in bigEdit && bigEdit.rule, "type");
      const bigStart = yield* act(store, "org", "b3", [
        { do: "add", kind: "parents", with: { name: "P3" } },
      ]);
      assert.strictEqual("no" in bigStart && bigStart.rule, "type");

      // D31: colon-less id "fox" must not slice into kind "fo" and falsely report paused.
      yield* store.pause("org", "batch", true, "rhea");
      const badId = yield* act(store, "org", "b4", [
        { do: "edit", id: "fox", with: { name: "X" } },
      ]);
      assert.strictEqual("no" in badId && badId.rule, "not found");
    }).pipe(Effect.provide(memory)),
);

/** One Space for what a page needs beyond its own fields: who added it, and links that hold several. */
const TEAM_WORK = `space: work
name: Work
kinds:
  people_groups:
    title: name
    fields: { name: { type: text, need: true } }
  jobs:
    title: name
    fields:
      name: { type: text, need: true }
      groups: { type: link, to: people_groups, many: true }
      hours: { type: number, places: 2 }
      worth: { type: money, signed: true }
      kindred: { type: link, to: people_groups }
    values:
      twice: "hours * 2"
figures:
  worth: "sum(jobs.worth)"
  by_day: "sum(jobs.worth on added_at)"
roles:
  hand:
    jobs: { see: "all", show: [name, added_by, kindred] }
screens:
  home:
    all: { list: jobs, show: [name, added_by, added_at], total: worth, sort: kindred }
`;
const workBody = (change: (body: string) => string = (body) => body): ReadonlyArray<Source> => [
  { space: "work", version: 1, body: change(TEAM_WORK) },
];

it.effect("gives a page who added a record and when, and only to a role that is shown it", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", workBody());
    yield* act(store, "org", "r1", [{ do: "add", kind: "jobs", with: { name: "One" } }]);
    const listed = yield* store.list("org", owner, { kind: "jobs", list: "work__home.all" });
    assert.deepInclude(listed?.rows[0]?.cells, { added_by: "rhea", added_at: NOW });
    const hand: Who = { id: "ana", owner: false, roles: ["work/hand"] };
    const theirs = yield* store.record("org", hand, "jobs:1");
    assert.deepStrictEqual(theirs?.cells, { name: "One", added_by: "rhea", kindred: null });
  }).pipe(Effect.provide(memory)),
);

it.effect("lists what holds a record among several links", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", workBody());
    yield* act(store, "org", "r1", [
      { do: "add", kind: "people_groups", as: "a", with: { name: "A" } },
      { do: "add", kind: "people_groups", as: "b", with: { name: "B" } },
      { do: "add", kind: "jobs", with: { name: "Both", groups: ["$a", "$b"] } },
      { do: "add", kind: "jobs", with: { name: "Second", groups: ["$b"] } },
    ]);
    const holding = (to: string) =>
      Effect.map(
        store.list("org", owner, { kind: "jobs", linked: { field: "groups", to } }),
        (found) => found?.rows.map((row) => row.cells.name),
      );
    assert.deepStrictEqual(yield* holding("people_groups:1"), ["Both"]);
    assert.deepStrictEqual(yield* holding("people_groups:2"), ["Both", "Second"]);
    const hand: Who = { id: "ana", owner: false, roles: ["work/hand"] };
    assert.isUndefined(
      yield* store.list("org", hand, {
        kind: "jobs",
        linked: { field: "groups", to: "people_groups:1" },
      }),
    );
  }).pipe(Effect.provide(memory)),
);

it.effect("keeps a list in its own order when a hidden link would group it", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", workBody());
    yield* act(store, "org", "r1", [
      { do: "add", kind: "people_groups", as: "a", with: { name: "A" } },
      { do: "add", kind: "people_groups", as: "b", with: { name: "B" } },
      { do: "add", kind: "jobs", with: { name: "1", kindred: "$b" } },
      { do: "add", kind: "jobs", with: { name: "2", kindred: "$a" } },
      { do: "add", kind: "jobs", with: { name: "3", kindred: "$b" } },
    ]);
    const order = (who: Who) =>
      Effect.map(store.list("org", who, { kind: "jobs", list: "work__home.all" }), (found) =>
        found?.rows.map((row) => row.cells.name).join(""),
      );
    assert.strictEqual(yield* order(owner), "213");
    assert.strictEqual(yield* order({ id: "ana", owner: false, roles: ["work/hand"] }), "123");
  }).pipe(Effect.provide(memory)),
);

it.effect(
  "never reads a number cut short when its field keeps fewer decimals or returns with fewer",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      yield* published(store, "org", workBody());
      yield* act(store, "org", "r1", [
        { do: "add", kind: "jobs", with: { name: "Quarter", hours: 1.25 } },
        { do: "add", kind: "jobs", with: { name: "Whole", hours: 2 } },
      ]);
      const next = (version: number, change: (body: string) => string, to?: number) =>
        Effect.gen(function* () {
          yield* TestClock.adjust("1 minute");
          const { definition } = yield* store.company("org");
          return yield* store.publish("org", {
            sources: workBody(change).map((one) => ({ ...one, version })),
            over: definition,
            checkId: "c",
            by: "rhea",
            holds: true,
            ...(to === undefined ? {} : { back: [{ space: "work", version: to }] }),
          });
        });
      const coarser = (body: string) => body.replace("places: 2", "places: 1");
      const without = (body: string) =>
        body.replace(/ {6}hours:.*\n/, "").replace(/ {4}values:\n.*\n/, "");
      const refused = yield* next(2, coarser);
      assert.isFalse(refused.ok);
      assert.include("say" in refused ? refused.say : "", "has hours with more decimals");
      assert.include("say" in refused ? refused.say : "", "“Quarter”");
      assert.deepStrictEqual(yield* next(2, without), { ok: true, definition: 2 });
      assert.isTrue((yield* next(3, coarser)).ok);
      const hours = Effect.forEach(["jobs:1", "jobs:2", "jobs:3"], (id) =>
        Effect.map(store.record("org", owner, id), (one) => one?.cells.hours ?? null),
      );
      yield* act(store, "org", "r2", [
        { do: "add", kind: "jobs", with: { name: "Half", hours: 0.5 } },
      ]);
      assert.deepStrictEqual(yield* hours, [null, null, 0.5]);
      // The version that had the finer one has all of it back, at its own decimals.
      assert.isTrue((yield* next(4, (body) => body, 1)).ok);
      assert.deepStrictEqual(yield* hours, [1.25, 2, 0.5]);

      // One that was removed takes nobody else's with it, and can't come back cut short.
      yield* act(store, "org", "r3", [{ do: "reverse", id: "jobs:1" }]);
      assert.isTrue((yield* next(5, without)).ok);
      assert.isTrue((yield* next(6, coarser)).ok);
      assert.deepStrictEqual((yield* hours).slice(1), [2, 0.5]);
      const put = yield* store.putBack("org", owner, {
        via: "undo",
        records: [{ id: "jobs:1", rev: 2 }],
      });
      assert.deepStrictEqual("stayed" in put && put.stayed, [{ id: "jobs:1", why: "rule" }]);
    }).pipe(Effect.provide(memory)),
);

it.effect("adds up more amounts near the largest than one number can count on the way", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    yield* published(store, "org", workBody());
    const most = 999_999_999_999_999;
    yield* act(store, "org", "r1", [
      { do: "add", kind: "jobs", with: { name: "Up", worth: most } },
      { do: "add", kind: "jobs", with: { name: "Down", worth: -most } },
    ]);
    const [table] = yield* sql<{ kind: number; field: number }>`SELECT k.kind, f.field
      FROM avalon_engine_kinds k JOIN avalon_engine_fields f ON f.kind = k.kind
      WHERE k.name = 'jobs' AND f.name = 'worth'`;
    // Ten thousand of each: past 64 bits on the way up, and nothing at the end but the last one.
    yield* sql.unsafe(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000)
      INSERT INTO avalon_engine_ids (rid, org_id, kind, id, made_at, made_by)
      SELECT 100000 + i, 'org', ${table!.kind}, 'jobs:' || (100 + i), 0, 'rhea' FROM n`);
    yield* sql.unsafe(`INSERT INTO avalon_k_${table!.kind}
        (rid, cur, added_by, added_at, changed_at, stage_since, f_${table!.field})
      SELECT rid, 'INR', 'rhea', '${NOW}', '${NOW}', '${NOW}',
        CASE WHEN rid <= 110000 THEN ${most} ELSE -${most} END
      FROM avalon_engine_ids WHERE rid > 100000`);
    yield* act(store, "org", "r2", [{ do: "add", kind: "jobs", with: { name: "Last", worth: 7 } }]);
    const value = (yield* store.figure("org", owner, { name: "work__worth" }))?.value;
    assert.strictEqual(value, 7);
    const month = yield* store.figure("org", owner, { name: "work__by_day", by: "month" });
    assert.deepStrictEqual(month?.parts, [{ key: "2026-12", value: 7 }]);
    const list = yield* store.list("org", owner, { kind: "jobs", list: "work__home.all", size: 1 });
    assert.strictEqual(list?.total, 7);
    yield* sql.unsafe(
      `UPDATE avalon_k_${table!.kind} SET f_${table!.field} = ${most} WHERE rid > 100000`,
    );
    // Too large to be one exact number, so there is no answer rather than an error or a guess.
    assert.isNull((yield* store.figure("org", owner, { name: "work__worth" }))?.value);
    const over = yield* store.list("org", owner, { kind: "jobs", list: "work__home.all", size: 1 });
    assert.isNull(over?.total);
  }).pipe(Effect.provide(memory)),
);

it.effect("refuses a Space whose text would grow when read, and one that is too long", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const publish = (body: string) =>
      store.publish("org", {
        sources: [{ space: "s", version: 1, body }],
        over: 0,
        checkId: "c",
        by: "rhea",
      });
    const shared = `space: s
name: S
kinds:
  a: &a { title: name, fields: { name: { type: text } } }
  b: *a
`;
    assert.isFalse((yield* publish(shared)).ok);
    assert.isFalse((yield* publish(`${TEAM_WORK}# ${"x".repeat(300_000)}`)).ok);
  }).pipe(Effect.provide(memory)),
);

const NOTED = `space: noted
name: Noted
kinds:
  clients: { title: name, fields: { name: { type: text, need: true } } }
  visits: { title: client, fields: { client: { type: link, to: clients }, day: { type: date } } }
  replies: { title: visit, fields: { visit: { type: link, to: visits } } }
  bills:
    title: number
    asks: [client, what]
    fields:
      number: { type: serial, pattern: "B-{000}", at: issue }
      client: { type: link, to: clients }
      what: { type: text, need: true }
    stages: { draft: {}, issued: {} }
    moves: { issue: { from: [draft], to: issued } }
roles:
  guest: { visits: { see: all, do: [] }, bills: { see: all, do: [] } }
`;
it.effect("names a record that is called after another one, and says nothing it may not", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", [{ space: "noted", version: 1, body: NOTED }]);
    yield* act(store, "org", "r1", [
      { do: "add", kind: "clients", with: { name: "Lumen" } },
      { do: "add", kind: "visits", with: { client: "clients:1" } },
      { do: "add", kind: "visits", with: {} },
      { do: "add", kind: "replies", with: { visit: "visits:1" } },
      { do: "add", kind: "bills", with: { client: "clients:1", what: "Signs" } },
      { do: "add", kind: "bills", with: { client: "clients:1", what: "Menus" } },
      { do: "move", id: "bills:2", by: "issue" },
    ]);
    const asked = ["replies:1", "visits:1", "visits:2", "bills:1", "bills:2"];
    assert.deepStrictEqual([...(yield* store.titles("org", owner, asked))].toSorted(), [
      ["bills:1", "Lumen · Signs"],
      ["bills:2", "B-001"],
      ["replies:1", "Lumen"],
      ["visits:1", "Lumen"],
      ["visits:2", "Visits"],
    ]);
    // Asked for together, in whatever order, a record still waits for the one it is called after.
    for (const all of [
      ["clients:1", "visits:1", "replies:1"],
      ["replies:1", "visits:1", "clients:1"],
    ])
      assert.deepStrictEqual(
        [...(yield* store.titles("org", owner, all)).values()],
        ["Lumen", "Lumen", "Lumen"],
      );
    const body = NOTED.replace(
      "day: { type: date } } }",
      "day: { type: date } }, rules: { dated: { say: Say the day., is: not blank(day) } } }",
    );
    const next = [{ space: "noted", version: 2, body }];
    assert.deepStrictEqual(yield* store.misfits("org", next), [
      {
        place: "kinds.visits.rules.dated",
        say: "2 visits break a rule of that version, “Say the day.”: “Lumen” and “Visits”.",
      },
    ]);
    const guest: Who = { id: "ana", owner: false, roles: ["guest"] };
    assert.deepStrictEqual([...(yield* store.titles("org", guest, asked))].toSorted(), [
      ["bills:1", "Signs"],
      ["bills:2", "B-001"],
      ["visits:1", "Private"],
      ["visits:2", "Visits"],
    ]);
  }).pipe(Effect.provide(memory)),
);

const STOCK = `space: stock
name: Stock
kinds:
  products: { title: name, fields: { name: { type: text, need: true } } }
  branches: { title: name, fields: { name: { type: text, need: true }, open: { type: choice, of: ["yes", "no"], start: "'yes'" } } }
  shelves:
    title: [product, branch]
    words: { one: Shelf, many: Shelves }
    fields: { product: { type: link, to: products }, branch: { type: link, to: branches }, place: { type: text } }
  counts: { title: [shelf, day], fields: { shelf: { type: link, to: shelves }, day: { type: date } } }
roles:
  guest: { products: { see: all, do: [] }, branches: { see: "open = 'yes'", do: [] }, shelves: { see: all, do: [] } }
  blind: { products: { see: all, do: [] }, branches: { see: all, do: [] }, shelves: { see: all, show: [product], do: [] } }
`;
it.effect("takes a name once, however it is typed, and tells it from another", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const goods = (unique: string, version: number): Source => ({
      space: "shop",
      version,
      body: `space: shop
name: Shop
kinds:
  goods: { title: name, fields: { name: { type: text, need: true }, note: { type: text } }${unique} }
  posts: { posted: true, fields: { ref: { type: text } }, unique: { fields: [ref], say: Posted already. } }
roles: {}
`,
    });
    const one = ", unique: { fields: [name], say: There is one. }";
    yield* published(store, "org", [goods("", 1)]);
    let n = 0;
    const put = Effect.fnUntraced(function* (kind: string, field: string, text: string) {
      const outcome = yield* act(store, "org", `r${(n += 1)}`, [
        { do: "add", kind, with: { [field]: text } },
      ]);
      return "no" in outcome ? outcome.no : "saved";
    });
    assert.strictEqual(yield* put("goods", "name", "Tea towel"), "saved");
    assert.strictEqual(yield* put("goods", "name", "Crème brûlée"), "saved");
    assert.strictEqual(yield* put("goods", "name", "tea  TOWEL"), "saved");
    const { definition } = yield* store.company("org");
    const ask = {
      sources: [goods(one, 2)],
      over: definition,
      checkId: "c",
      by: "rhea",
      holds: true,
    };
    const stopped = yield* store.publish("org", ask);
    assert.include(stopped.ok ? "" : stopped.say, "“Tea towel” and “tea  TOWEL”");
    assert.strictEqual(
      "ok" in (yield* act(store, "org", "gone", [{ do: "reverse", id: "goods:3" }])),
      true,
    );
    // The names already there count from the first save of the new version.
    yield* published(store, "org", [goods(one, 2)]);
    for (const text of [
      "Tea towel",
      "TEA TOWEL",
      " tea\u00a0towel ",
      "Creme Brulee",
      "Cre\u0300me brûlée",
    ])
      assert.strictEqual(yield* put("goods", "name", text), "There is one.", text);
    // A mark that is a letter of its own, or a sign, is another name.
    for (const text of ["Tea-towel", "Tea towels", "की", "का", "C++", "C"])
      assert.strictEqual(yield* put("goods", "name", text), "saved", text);
    const edit = yield* act(store, "org", "edit", [
      { do: "edit", id: "goods:1", with: { name: "TEA TOWEL" } },
    ]);
    assert.isTrue("ok" in edit);
    assert.strictEqual(yield* put("goods", "name", "tea towel"), "There is one.");
    // One changed while its text wasn't compared is looked at again once it is.
    yield* published(store, "org", [goods("", 3)]);
    yield* act(store, "org", "away", [{ do: "edit", id: "goods:1", with: { name: "Dish cloth" } }]);
    yield* published(store, "org", [goods(one, 4)]);
    assert.strictEqual(yield* put("goods", "name", "dish CLOTH"), "There is one.");
    assert.strictEqual(yield* put("goods", "name", "tea towel"), "saved");
    // Posted ones, whose rows never change, are compared the same way.
    assert.strictEqual(yield* put("posts", "ref", "Ab 1"), "saved");
    assert.strictEqual(yield* put("posts", "ref", "AB 1"), "Posted already.");
  }).pipe(Effect.provide(memory)),
);

it.effect("calls a record after two things, and leaves out the one a reader may not know", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", [{ space: "stock", version: 1, body: STOCK }]);
    yield* act(store, "org", "r1", [
      { do: "add", kind: "products", with: { name: "Mug" } },
      { do: "add", kind: "branches", with: { name: "Andheri" } },
      { do: "add", kind: "branches", with: { name: "Secret site", open: "no" } },
      { do: "add", kind: "shelves", with: { product: "products:1", branch: "branches:1" } },
      { do: "add", kind: "shelves", with: { product: "products:1", branch: "branches:2" } },
      { do: "add", kind: "shelves", with: { branch: "branches:2" } },
      { do: "add", kind: "shelves", with: {} },
      { do: "add", kind: "counts", with: { shelf: "shelves:1", day: "2026-12-01" } },
    ]);
    const shelves = ["shelves:1", "shelves:2", "shelves:3", "shelves:4"];
    const called = (who: Who) =>
      Effect.map(store.titles("org", who, [...shelves, "counts:1"]), (titles) =>
        [...shelves, "counts:1"].flatMap((id) => titles.get(id) ?? []),
      );
    assert.deepStrictEqual(yield* called(owner), [
      "Mug · Andheri",
      "Mug · Secret site",
      "Secret site",
      "Shelf",
      "Mug · Andheri · 1 Dec 2026",
    ]);
    const one = (role: string): Who => ({ id: "ben", owner: false, roles: [role] });
    assert.deepStrictEqual(yield* called(one("guest")), [
      "Mug · Andheri",
      "Mug",
      "Private",
      "Shelf",
    ]);
    assert.deepStrictEqual(yield* called(one("blind")), ["Mug", "Mug", "Shelf", "Shelf"]);
    const wrong = (title: string) =>
      Effect.map(
        store.publish("org", {
          sources: [
            { space: "stock", version: 2, body: STOCK.replace("[product, branch]", title) },
          ],
          over: 1,
          checkId: "c",
          by: "rhea",
        }),
        (done) => (done.ok ? "" : done.say),
      );
    for (const title of ["[product, product]", "[product, branch, place]", "[]"])
      assert.include(yield* wrong(title), "A title is one name, or two different ones", title);
    assert.include(yield* wrong("[product, brunch]"), 'shelves has no "brunch".');
  }).pipe(Effect.provide(memory)),
);

/** A Space of one kind, "jobs", with these fields and whatever else it says. */
const jobs = (fields: string, more = "", version = 1): Source => ({
  space: "jobs",
  version,
  body: `space: jobs
name: Jobs
kinds:
  jobs:
    title: name
    fields:
      name: {type: text, need: true}
${fields.replace(/^/gm, "      ")}
${more.replace(/^/gm, "    ")}
`,
});

it.effect("a new version never misreads, breaks or silently changes what is already saved", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const sql = yield* SqlClient.SqlClient;
    const old =
      "size: {type: number, places: 2}\nnote: {type: text}\nlevel: {type: choice, of: [low, high]}";
    yield* published(store, "org", [jobs(old)]);
    const [job] = wrote(
      yield* act(store, "org", "r1", [
        {
          do: "add",
          kind: "jobs",
          with: { name: "One", size: 1_000_000_000_000, note: "call back", level: "high" },
        },
      ]),
    );
    const refused = Effect.fnUntraced(function* (fields: string, more?: string) {
      const { definition } = yield* store.company("org");
      const ask = {
        sources: [jobs(fields, more, 99)],
        over: definition,
        checkId: "c",
        by: "rhea",
        holds: true,
      };
      const misfits = yield* store.misfits("org", ask.sources);
      const done = yield* store.publish("org", ask);
      return {
        trial: misfits.map((one) => one.say).join(" "),
        say: done.ok ? undefined : done.say,
      };
    });

    // The number is too large to be kept with two more decimals.
    const grown = yield* refused(old.replace("places: 2", "places: 4"));
    assert.notStrictEqual(grown.trial, "");
    assert.strictEqual(grown.say, grown.trial);

    // A clash rule reads a value, and the value's formula changes: old records are looked at again.
    const clash = (is: string) =>
      `values: {busy: "${is}"}\nunique: {fields: [note], where: "busy", say: "Only one of these."}`;
    yield* published(store, "org", [jobs(old, clash("level = 'low'"), 2)]);
    wrote(
      yield* act(store, "org", "r2", [
        { do: "add", kind: "jobs", with: { name: "Two", note: "call back", level: "high" } },
      ]),
    );
    const twice = yield* refused(old, clash("level = 'high'"));
    assert.include(twice.trial, "Only one of these.");
    assert.strictEqual(twice.say, twice.trial);

    // A field that leaves and comes back is all there; as something else, it starts empty.
    const alone = "size: {type: number, places: 2}";
    yield* published(store, "org", [jobs(alone, "", 3)]);
    yield* published(store, "org", [jobs(old, "", 4)]);
    const back = yield* store.record("org", owner, job!.id);
    assert.deepStrictEqual([back?.cells.note, back?.cells.level], ["call back", "high"]);
    yield* published(store, "org", [jobs(alone, "", 5)]);
    const others = `${alone}\nnote: {type: date}\nlevel: {type: choice, of: [a, b]}`;
    yield* published(store, "org", [jobs(others, "", 6)]);
    const other = yield* store.record("org", owner, job!.id);
    assert.deepStrictEqual([other?.cells.note, other?.cells.level], [null, null]);

    // Records given their first stage by a new version say so in their own history.
    const before = back!.rev;
    yield* published(store, "org", [jobs(others, "stages: {open: {}, done: {}}", 7)]);
    const staged = yield* store.record("org", owner, job!.id);
    assert.strictEqual(staged?.stage, "open");
    assert.strictEqual(staged?.rev, before + 1);
    const [change] =
      yield* sql`SELECT rev, by_id AS "by", via, op, became FROM avalon_engine_changes
      WHERE rid = (SELECT rid FROM avalon_engine_ids WHERE id = ${job!.id}) ORDER BY seq DESC LIMIT 1`;
    assert.deepStrictEqual(change, {
      rev: before + 1,
      by: "rhea",
      via: "adjust",
      op: "edit",
      became: '{"stage":"open"}',
    });
  }).pipe(Effect.provide(memory)),
);

it.effect(
  "a version is tried while someone is saving, and a clock set back never puts one change before another",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      let now = NOW;
      const store = yield* makeSqlSpaceStore({ moment: () => Effect.sync(() => now) });
      const stages = "stages: {open: {}, done: {}}\nmoves: {finish: {from: [open], to: done}}";
      yield* published(store, "org", [jobs("note: {type: text}", stages)]);
      const saving = yield* Deferred.make<void>();
      const tried = yield* Deferred.make<void>();
      const save = yield* act(store, "org", "r1", [
        { do: "add", kind: "jobs", with: { name: "One" } },
      ]).pipe(
        Effect.tap(() => Deferred.succeed(saving, undefined)),
        Effect.tap(() => Deferred.await(tried)),
        sql.withTransaction,
        Effect.forkChild,
      );
      yield* Deferred.await(saving);
      const next = [jobs("note: {type: text}\nsize: {type: number}", stages, 2)];
      assert.deepStrictEqual(yield* store.misfits("org", next), []);
      yield* Deferred.succeed(tried, undefined);
      const [job] = wrote(yield* Fiber.join(save));

      now = "2026-12-22T09:05";
      wrote(yield* act(store, "org", "r2", [{ do: "move", id: job!.id, by: "finish" }]));
      const [kind] = yield* sql<{ kind: number }>`SELECT kind FROM avalon_engine_kinds`;
      const [row] = yield* sql`SELECT changed_at AS "changed", stage_since AS "since"
      FROM ${sql(`avalon_k_${kind!.kind}`)}`;
      assert.deepStrictEqual(row, { changed: NOW, since: NOW });
    }).pipe(Effect.provide(onDisk)),
);
it.effect("counts on after numbers that came in, in any pattern, and never gives one twice", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const slips = (pattern: string, version: number): Source => ({
      space: "slips",
      version,
      body: `space: slips
name: Slips
kinds:
  slips:
    title: code
    fields:
      code: { type: serial, pattern: "${pattern}" }
      who: { type: person }
roles:
  clerk: { slips: { see: who = me, show: all, do: [add] } }
`,
    });
    let n = 0;
    const add = (codes: ReadonlyArray<string | null>, who = owner, dry = false) =>
      store.act("org", who, {
        requestId: `r${(n += 1)}`,
        via: "app",
        dry,
        commands: codes.map((_, at) => ({
          do: "add",
          kind: "slips",
          as: `s${at}`,
          with: { who: who.id },
        })),
        numbers: Object.fromEntries(
          codes.flatMap((code, at) => (code === null ? [] : [[`s${at}`, { code }]])),
        ),
      });
    const given = Effect.fnUntraced(function* (codes: ReadonlyArray<string | null>) {
      const ids = wrote(yield* add(codes)).map((one) => one.id);
      return yield* Effect.forEach(ids, (id) =>
        Effect.map(store.record("org", owner, id), (row) => row?.cells.code),
      );
    });
    yield* published(store, "org", [slips("S-{year}-{0000}", 1)]);
    // The app's own number beside one that comes in is past it, whichever row is first.
    assert.deepStrictEqual(yield* given([null, "s-2026-12", "S-2025-0900", "Old 13"]), [
      "S-2026-0013",
      "s-2026-12",
      "S-2025-0900",
      "Old 13",
    ]);
    assert.deepStrictEqual(yield* given([null]), ["S-2026-0014"]);
    // One that didn't fit then may fit a later pattern.
    const later = compileSources([slips("Old {0}", 2)]).c;
    assert.strictEqual(yield* store.numberUnder("org", later, "slips", "code"), "Old 15");
    yield* published(store, "org", [slips("Old {0}", 2)]);
    assert.deepStrictEqual(yield* given([null]), ["Old 15"]);
    yield* published(store, "org", [slips("{company_year}/{000}", 3)]);
    assert.deepStrictEqual(yield* given(["2025/300", "2026/007", null]), [
      "2025/300",
      "2026/007",
      "2026/008",
    ]);
    // A pattern may hold any sign at all, and be longer than a number people type.
    const long = "\uE001 \uE002 ".padEnd(60, "Branch ");
    yield* published(store, "org", [slips(`${long}{0}`, 4)]);
    assert.deepStrictEqual(yield* given([`${long}40`, null]), [`${long}40`, `${long}41`]);

    // Whoever can't open the one that has it can't try for it: only a save is refused, as a whole.
    const clerk: Who = { id: "ana", owner: false, roles: ["slips/clerk"] };
    assert.property(yield* add(["OLD 13"], clerk, true), "ok");
    const refused = yield* add(["Free 1", "OLD 13", "Free 2"], clerk);
    assert.deepStrictEqual(refused, {
      step: 0,
      rule: "hidden",
      no: "A number here is already on a record you can't open, so nothing was saved. Ask an owner to do this.",
    });
    assert.strictEqual((yield* store.list("org", clerk, { kind: "slips" }))?.count, 0);
    assert.deepInclude(yield* add(["old 13"]), { rule: "serial", fix: ["slips:4"] });

    // A removed one gives its number up, so it can't come back beside whoever has it now.
    const reverse = { via: "undo", records: [{ id: "slips:4", rev: 1 }] };
    yield* store.takeBack("org", owner, reverse);
    assert.deepStrictEqual(yield* given(["Old 13"]), ["Old 13"]);
    const back = yield* store.putBack("org", owner, {
      via: "undo",
      records: [{ id: "slips:4", rev: 2 }],
    });
    assert.deepStrictEqual("stayed" in back && back.stayed, [{ id: "slips:4", why: "rule" }]);
  }).pipe(Effect.provide(memory)),
);

it.effect(
  "a decision made ahead stands only for who asked, what they asked, the minute and the company as it was",
  () =>
    Effect.gen(function* () {
      let now = NOW;
      let rate = 5;
      const store = yield* makeSqlSpaceStore({
        moment: () => Effect.sync(() => now),
        company: () => Effect.sync(() => ({ tax_rate: rate })),
      });
      yield* published(store, "org", [
        {
          space: "bids",
          version: 1,
          body: `
space: bids
name: Bids
kinds:
  bids:
    title: name
    fields:
      name: { type: text, need: true }
      until: { type: date, time: true, need: true }
      rate: { type: number, places: 3, auto: true, start: company.tax_rate }
    only_if: { say: Bidding is over., is: until >= now }
roles:
  guest: { bids: { see: all, show: all } }
`,
        },
      ]);
      const bid = (name: string): ReadonlyArray<Cmd> => [
        { do: "add", kind: "bids", with: { name, until: NOW } },
      ];
      let n = 0;
      const act = (who: Who, commands: ReadonlyArray<Cmd>, ahead: Ahead) =>
        store.act("org", who, { requestId: `r${(n += 1)}`, via: "app", commands, ahead });
      const [first, second] = [bid("First"), bid("Second")];

      const early = yield* store.ahead("org", owner, first);
      rate = 18.125;
      const [added] = wrote(yield* act(owner, first, early));
      assert.strictEqual((yield* store.record("org", owner, added!.id))?.cells.rate, 18.125);

      const mine = yield* store.ahead("org", owner, second);
      const guest: Who = { id: "ana", owner: false, roles: ["bids/guest"] };
      assert.deepInclude(yield* act(guest, second, mine), { rule: "role" });
      const [other] = wrote(yield* act(owner, bid("Third"), mine));
      assert.strictEqual((yield* store.record("org", owner, other!.id))?.cells.name, "Third");

      const late = yield* store.ahead("org", owner, second);
      now = `${NOW.slice(0, 14)}59`;
      assert.deepInclude(yield* act(owner, second, late), { rule: "only_if" });
    }).pipe(Effect.provide(memory)),
);

it.effect("keeps one next bill, invoice and date across sweeps, retries and reopening", () =>
  Effect.gen(function* () {
    let today = "2027-01-01";
    const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed(`${today}T09:00`) });
    yield* published(store, "org", [...COMPANIES.work!, source("plans", "starters/plans.yaml")]);
    const every = { due: "2027-01-31", repeat_every: "month" };
    const commands: Cmd[] = [
      { do: "add", kind: "clients", as: "client", with: { name: "Orbit" } },
      {
        do: "add",
        kind: "invoices",
        as: "bill",
        with: { client: "$client", what: "Rent", typed_total: 1000, ...every },
      },
      { do: "move", id: "$bill", by: "issue", with: { issued: today } },
      { do: "add", kind: "expenses", with: { what: "Lease", amount: 1000, ...every } },
      { do: "add", kind: "dates", as: "date", with: { what: "Review", ...every } },
      { do: "move", id: "$date", by: "file" },
      {
        do: "add",
        kind: "subscriptions",
        with: { what: "Hosting", cycle: "monthly", renews: every.due, amount: 100 },
      },
    ];
    wrote(yield* act(store, "org", "add", commands));
    wrote(yield* act(store, "org", "add", commands));
    wrote(
      yield* act(store, "org", "again", [
        { do: "move", id: "dates:1", by: "reopen" },
        { do: "move", id: "dates:1", by: "file" },
      ]),
    );
    const sweep = () =>
      store.rounds("org", owner, {
        ids: ["expenses:1", "subscriptions:1"],
        via: "repeats",
        since: NOW,
      });
    const renewed = (request: string) =>
      act(store, "org", request, [{ do: "move", id: "subscriptions:1", by: "renewed" }]);
    today = "2027-02-01";
    wrote(yield* renewed("january"));
    assert.deepEqual(yield* sweep(), ["expenses:2", "subscriptions:1"]);
    assert.deepEqual(yield* sweep(), []);
    for (const kind of ["invoices", "expenses", "dates"]) {
      const rows = (yield* store.list("org", owner, { kind, sort: { name: "due" } }))!.rows;
      assert.deepEqual(
        rows.map((r) => r.cells.due),
        ["2027-01-31", "2027-02-28"],
        kind,
      );
    }
    today = "2027-03-01";
    assert.deepEqual(yield* sweep(), []);
    wrote(yield* renewed("february"));
    assert.deepEqual(yield* sweep(), ["subscriptions:1"]);
    assert.strictEqual(
      (yield* store.record("org", owner, "subscriptions:1"))?.cells.renews,
      "2027-03-31",
    );
  }).pipe(Effect.provide(memory)),
);

it.effect("finishing a task uses the next occurrence already entered by hand", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", COMPANIES.work!);
    wrote(
      yield* act(
        store,
        "org",
        "two",
        ["2027-01-31", "2027-02-28"].map((due): Cmd => ({
          do: "add",
          kind: "tasks",
          with: { what: "Pay rent", due, repeat_every: "month" },
        })),
      ),
    );
    for (const [i, by] of ["finish", "reopen", "finish"].entries()) {
      const done = yield* store.act("org", owner, {
        requestId: `finish-${i}`,
        via: "app",
        commands: [{ do: "move", id: "tasks:1", by }],
      });
      assert.lengthOf(wrote(done), 1);
    }
    assert.lengthOf((yield* store.list("org", owner, { kind: "tasks" }))!.rows, 2);
    // Simulate an older host, which marked the source without storing its id on the successor.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_engine_ids SET repeat_of = NULL WHERE org_id = 'org' AND id = 'tasks:2'`;
    const again = wrote(
      yield* act(store, "org", "lookalike", [
        {
          do: "add",
          kind: "tasks",
          as: "another",
          with: { what: "Pay rent", due: "2027-01-31", repeat_every: "month" },
        },
        { do: "move", id: "$another", by: "finish" },
      ]),
    );
    assert.lengthOf(again, 2);
    assert.strictEqual((yield* store.record("org", owner, again[1]!.id))?.cells.due, "2027-02-28");
  }).pipe(Effect.provide(memory)),
);

it.effect("a refused repeat reports its source and rule while the rest of the batch runs", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    const body = `space: jobs
name: Jobs
kinds:
  jobs:
    title: title
    fields:
      title: { type: text, need: true }
      due: { type: date, need: true }
      every: { type: choice, of: [month] }
    rules:
      limit: { say: "Only once.", is: "title != 'Once' or count(jobs where title = this.title) <= 1" }
    repeats: { on: due, every: every, when: "due <= today" }
`;
    yield* published(store, "org", [{ space: "jobs", version: 1, body }]);
    const jobs = wrote(
      yield* act(
        store,
        "org",
        "jobs",
        ["Once", "Regular"].map((title): Cmd => ({
          do: "add",
          kind: "jobs",
          with: { title, due: "2026-12-22", every: "month" },
        })),
      ),
    );
    const sweep = () =>
      store.rounds("org", owner, { ids: jobs.map((j) => j.id), since: NOW, via: "repeats" });
    const failed = yield* Effect.flip(sweep());
    assert.include(failed, { _tag: "RepeatRefused", id: "jobs:1", rule: "limit" });
    assert.isDefined(yield* store.record("org", owner, "jobs:3"));
    wrote(
      yield* act(store, "org", "fix", [{ do: "edit", id: "jobs:1", with: { title: "Allowed" } }]),
    );
    assert.deepEqual(yield* sweep(), ["jobs:4"]);
    assert.deepEqual(yield* sweep(), []);
  }).pipe(Effect.provide(memory)),
);

it.effect("an advance covers two invoices without spending the same balance twice", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", COMPANIES.work!);
    const today = NOW.slice(0, 10);
    wrote(
      yield* act(store, "org", "open", [
        { do: "add", kind: "clients", as: "client", with: { name: "Orbit" } },
        {
          do: "add",
          kind: "advances",
          with: { client: "$client", amount: 100000, paid_on: today },
        },
        {
          do: "add",
          kind: "invoices",
          as: "first",
          with: { client: "$client", what: "Signs", typed_total: 20000 },
        },
        { do: "move", id: "$first", by: "issue", with: { issued: today } },
        {
          do: "add",
          kind: "invoices",
          as: "second",
          with: { client: "$client", what: "Posters", typed_total: 90000 },
        },
        { do: "move", id: "$second", by: "issue", with: { issued: today } },
      ]),
    );
    const pay = (invoice: string, amount: number) =>
      act(store, "org", `pay-${invoice}-${amount}`, [
        {
          do: "add",
          kind: "payments",
          with: { invoice, how: "from advance", advance: "advances:1", amount, paid_on: today },
        },
      ]);
    const balance = () => store.record("org", owner, "advances:1");
    wrote(yield* pay("invoices:1", 20000));
    assert.strictEqual((yield* balance())?.cells.unused, 80000);
    assert.include(yield* pay("invoices:2", 80100), { rule: "advance_fits" });
    wrote(yield* pay("invoices:2", 80000));
    assert.strictEqual((yield* balance())?.cells.unused, 0);
    wrote(yield* act(store, "org", "reverse", [{ do: "reverse", id: "payments:2" }]));
    assert.strictEqual((yield* balance())?.cells.unused, 80000);
  }).pipe(Effect.provide(memory)),
);

it.effect.each(["memory", "sqlite"])(
  "keeps lookalike monthly invoices, bills and tasks separate in %s",
  (backend) =>
    Effect.gen(function* () {
      let today = "2027-01-01";
      const sources = COMPANIES.work!;
      const store =
        backend === "memory"
          ? makeMemoryStore({ sources, today: () => today })
          : yield* makeSqlSpaceStore({ moment: () => Effect.succeed(`${today}T09:00`) });
      if (backend === "sqlite") yield* published(store, "org", sources);
      const every = { due: "2027-01-31", repeat_every: "month" };
      const amounts = [100_000, 250_000];
      wrote(
        yield* act(store, "org", "start", [
          { do: "add", kind: "clients", as: "client", with: { name: "Orbit" } },
          ...amounts.flatMap((amount): Cmd[] => [
            {
              do: "add",
              kind: "invoices",
              with: { what: "Retainer", client: "$client", typed_total: amount, ...every },
            },
            { do: "add", kind: "expenses", with: { what: "Rent", amount, ...every } },
            { do: "add", kind: "tasks", with: { what: "Pay rent", ...every } },
          ]),
        ]),
      );
      for (const n of [1, 2]) {
        const commands: Cmd[] = [
          { do: "move", id: `invoices:${n}`, by: "issue", with: { issued: today } },
          { do: "move", id: `tasks:${n}`, by: "finish" },
        ];
        for (const request of [1, 2]) {
          const done = yield* act(store, "org", `finish-${n}`, commands);
          assert.include(done, { ok: true, repeat: request === 2 });
        }
        wrote(
          yield* act(store, "org", `again-${n}`, [
            { do: "move", id: `tasks:${n}`, by: "reopen" },
            { do: "move", id: `tasks:${n}`, by: "finish" },
          ]),
        );
      }
      today = "2027-02-01";
      const sweep = () =>
        store.rounds("org", owner, {
          ids: ["expenses:1", "expenses:2"],
          via: "repeats",
          since: NOW,
        });
      const first = yield* sweep();
      assert.deepEqual(yield* sweep(), []);
      const next = Effect.fnUntraced(function* (kind: string) {
        const rows = (yield* store.list("org", owner, { kind }))!.rows;
        return rows.filter((row) => row.cells.due === "2027-02-28");
      });
      assert.deepEqual((yield* next("invoices")).map((r) => r.cells.typed_total).sort(), amounts);
      assert.deepEqual((yield* next("expenses")).map((r) => r.cells.amount).sort(), amounts);
      assert.deepEqual(
        (yield* next("tasks")).map((r) => r.cells.what),
        ["Pay rent", "Pay rent"],
      );
      assert.lengthOf(first, 2);
    }).pipe(Effect.provide(memory)),
);

it.effect("a new month needs its own invoice date and personal payment", () =>
  Effect.gen(function* () {
    const store = yield* makeSqlSpaceStore({ moment: () => Effect.succeed("2027-01-31T09:00") });
    yield* published(store, "org", COMPANIES.work!);
    const every = { due: "2027-01-31", repeat_every: "month" };
    const rent = { what: "Rent", amount: 10000, ...every };
    const personal = { bought: "2027-01-01", funded_by: "rhea", payback: "owed" };
    wrote(
      yield* act(store, "org", "start", [
        { do: "add", kind: "clients", as: "client", with: { name: "Orbit" } },
        {
          do: "add",
          kind: "invoices",
          as: "bill",
          with: { what: "Retainer", client: "$client", typed_total: 10000, ...every },
        },
        { do: "move", id: "$bill", by: "issue", with: { issued: "2027-01-01" } },
        { do: "add", kind: "expenses", with: { ...rent, ...personal } },
        { do: "add", kind: "expenses", with: { ...rent, ...personal, what: "Hosting" } },
        { do: "add", kind: "expenses", with: { ...rent, what: "Hosting", due: "2027-02-28" } },
      ]),
    );
    const made = yield* store.rounds("org", owner, {
      ids: ["expenses:1", "expenses:2"],
      via: "repeats",
      since: NOW,
    });
    const bill = (yield* store.record("org", owner, "expenses:4"))!.cells;
    const draft = (yield* store.record("org", owner, "invoices:2"))!.cells;
    assert.deepEqual(
      [draft.issued, bill.bought, bill.funded_by, bill.payback, bill.owed_back],
      [null, null, null, null, 0],
    );
    assert.deepEqual(made, ["expenses:4"]);
    assert.include(bill, { what: "Rent", due: "2027-02-28", to_pay: 10000 });
    assert.include(draft, { due: "2027-02-28", typed_total: 10000 });
  }).pipe(Effect.provide(onDisk)),
);

it.effect("a manually entered draft covers one invoice with matching lines, never two", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", COMPANIES.work!);
    const bill = (as: string, due: string, rate: number): Cmd[] => [
      {
        do: "add",
        kind: "invoices",
        as,
        with: {
          what: "Retainer",
          client: "$client",
          bill_to_name: "Orbit",
          repeat_every: "month",
          due,
        },
      },
      { do: "add", kind: "lines", with: { invoice: `$${as}`, what: "Support", rate } },
    ];
    wrote(
      yield* act(store, "org", "open", [
        { do: "add", kind: "clients", as: "client", with: { name: "Orbit" } },
        ...bill("first", "2027-01-31", 100_000),
        ...bill("second", "2027-01-31", 250_000),
        ...bill("third", "2027-01-31", 250_000),
        ...bill("manual", "2027-02-28", 250_000),
      ]),
    );
    const issue = (id: string) =>
      act(store, "org", id, [{ do: "move", id, by: "issue", with: { issued: "2027-01-01" } }]);
    assert.lengthOf(wrote(yield* issue("invoices:1")), 3);
    assert.lengthOf(wrote(yield* issue("invoices:2")), 1);
    assert.lengthOf(wrote(yield* issue("invoices:3")), 3);
    const rows = (yield* store.list("org", owner, { kind: "invoices" }))!.rows;
    assert.deepEqual(
      rows
        .filter((r) => r.cells.due === "2027-02-28")
        .map((r) => r.cells.total)
        .sort(),
      [100_000, 250_000, 250_000],
    );
  }).pipe(Effect.provide(memory)),
);

it.effect("a task added with only a milestone counts toward its project and client", () =>
  Effect.gen(function* () {
    const store = yield* newStore;
    yield* published(store, "org", COMPANIES.work!);
    wrote(
      yield* act(store, "org", "setup", [
        { do: "add", kind: "clients", as: "c", with: { name: "Orbit" } },
        { do: "add", kind: "projects", as: "p", with: { name: "Launch", client: "$c" } },
        { do: "add", kind: "milestones", with: { name: "Demo", project: "$p", shared: "yes" } },
      ]),
    );
    const add: Cmd = {
      do: "add",
      kind: "tasks",
      with: { what: "Prepare slides", milestone: "milestones:1" },
    };
    const dev: Who = {
      id: "dev",
      owner: false,
      roles: ["projects/on_projects", "tasks/adds_tasks", "tasks/opens_tasks"],
    };
    assert.isDefined(yield* store.record("org", dev, "milestones:1"));
    assert.isUndefined(yield* store.record("org", dev, "projects:1"));
    // The inaccessible default stays blank. A task with a milestone still needs its project.
    assert.include(yield* act(store, "org", "hidden", [add], dev), { rule: "same_project" });
    assert.include(
      yield* act(
        store,
        "org",
        "explicit",
        [{ ...add, with: { ...add.with, project: "projects:1" } }],
        dev,
      ),
      { rule: "not found", field: "project" },
    );
    wrote(
      yield* act(store, "org", "invite", [
        { do: "edit", id: "projects:1", with: { people: ["dev"] } },
      ]),
    );
    wrote(yield* act(store, "org", "task", [add], dev));
    const task = yield* store.record("org", owner, "tasks:1");
    assert.include(task?.cells, { project: "projects:1", client: "clients:1" });
    assert.strictEqual((yield* store.record("org", owner, "projects:1"))?.cells.open_tasks, 1);
    assert.include(
      yield* act(store, "org", "finish", [{ do: "move", id: "projects:1", by: "finish" }]),
      { rule: "nothing_open" },
    );
  }).pipe(Effect.provide(memory)),
);

it.effect.each(["memory", "sqlite"])(
  "skips repeats in a paused Space until it resumes in %s",
  (backend) =>
    Effect.gen(function* () {
      const sources = COMPANIES.work!;
      const store =
        backend === "memory"
          ? makeMemoryStore({ sources, today: () => NOW.slice(0, 10) })
          : yield* newStore;
      if (backend === "sqlite") yield* published(store, "org", sources);
      wrote(
        yield* act(store, "org", "bill", [
          {
            do: "add",
            kind: "expenses",
            with: { what: "Rent", amount: 1000, due: NOW.slice(0, 10), repeat_every: "month" },
          },
        ]),
      );
      const sweep = () =>
        store.rounds("org", owner, { ids: ["expenses:1"], via: "repeats", since: NOW });
      yield* store.pause("org", "spending", true, owner.id);
      assert.deepEqual(yield* sweep(), []);
      assert.isUndefined(yield* store.record("org", owner, "expenses:2"));
      yield* store.pause("org", "spending", false, owner.id);
      assert.deepEqual(yield* sweep(), ["expenses:2"]);
      assert.deepEqual(yield* sweep(), []);
    }).pipe(Effect.provide(memory)),
);

it.effect.each([
  { backend: "memory" as const, renameChild: false },
  { backend: "memory" as const, renameChild: true },
  { backend: "sqlite" as const, renameChild: false },
  { backend: "sqlite" as const, renameChild: true },
])(
  "keeps an existing repeat child when reversing a lookalike hand-typed task ($backend, renameChild=$renameChild)",
  ({ backend, renameChild }) =>
    Effect.gen(function* () {
      const sources = COMPANIES.work!;
      const store =
        backend === "memory"
          ? makeMemoryStore({ sources, today: () => NOW.slice(0, 10) })
          : yield* newStore;
      if (backend === "sqlite") yield* published(store, "org", sources);
      const added = wrote(
        yield* act(store, "org", "start", [
          {
            do: "add",
            kind: "tasks",
            as: "first",
            with: { what: "Rent", due: "2027-01-31", repeat_every: "month" },
          },
        ]),
      );
      const first = added[0]!.id;
      const finished = wrote(
        yield* act(store, "org", "finish-1", [{ do: "move", id: first, by: "finish" }]),
      );
      const child = finished.find((one) => one.id !== first)!.id;
      if (renameChild) {
        wrote(
          yield* act(store, "org", "rename-child", [
            { do: "edit", id: child, with: { what: "February Rent" } },
          ]),
        );
      }
      const hand = wrote(
        yield* act(store, "org", "add-hand", [
          {
            do: "add",
            kind: "tasks",
            with: { what: "Rent", due: "2027-02-28", repeat_every: "month" },
          },
        ]),
      )[0]!.id;
      wrote(
        yield* act(store, "org", "reopen-and-reverse-hand", [
          { do: "move", id: first, by: "reopen" },
          { do: "reverse", id: hand },
        ]),
      );
      const refired = wrote(
        yield* act(store, "org", "finish-2", [{ do: "move", id: first, by: "finish" }]),
      );
      assert.lengthOf(refired, 1);
      const rows = (yield* store.list("org", owner, { kind: "tasks" }))!.rows;
      assert.deepEqual(
        rows.map((row) => row.id),
        [first, child],
      );
    }).pipe(Effect.provide(memory)),
);

it.effect(
  "refuses reversing a bank-matched payment, expense payment, or income on file SQLite until unmatched",
  () =>
    Effect.gen(function* () {
      const store = yield* newStore;
      yield* published(store, "org", COMPANIES.work!);
      const setup = wrote(
        yield* act(store, "org", "setup", [
          { do: "add", kind: "accounts", as: "acct", with: { name: "Current" } },
          {
            do: "add",
            kind: "statements",
            as: "stmt",
            with: {
              account: "$acct",
              starts: "2026-12-01",
              ends: "2026-12-22",
              opening: 0,
              closing: 2000,
            },
          },
          {
            do: "add",
            kind: "bank_lines",
            as: "inLine",
            with: {
              statement: "$stmt",
              day: "2026-12-10",
              what: "Kaveri Foods",
              direction: "in",
              amount: 5000,
            },
          },
          {
            do: "add",
            kind: "bank_lines",
            as: "outLine",
            with: {
              statement: "$stmt",
              day: "2026-12-11",
              what: "Figma",
              direction: "out",
              amount: 3200,
            },
          },
          {
            do: "add",
            kind: "bank_lines",
            as: "incLine",
            with: {
              statement: "$stmt",
              day: "2026-12-12",
              what: "Interest",
              direction: "in",
              amount: 200,
            },
          },
          {
            do: "add",
            kind: "invoices",
            as: "inv",
            with: { what: "Website", typed_total: 5000 },
          },
          { do: "move", id: "$inv", by: "issue", with: { issued: "2026-12-05" } },
          {
            do: "add",
            kind: "payments",
            as: "pay",
            with: {
              invoice: "$inv",
              how: "money received",
              amount: 5000,
              arrived: 5000,
              paid_on: "2026-12-10",
            },
          },
          {
            do: "add",
            kind: "expenses",
            as: "exp",
            with: { what: "Figma", amount: 3200 },
          },
          {
            do: "add",
            kind: "money_out",
            as: "paid",
            with: { expense: "$exp", amount: 3200, paid_on: "2026-12-11" },
          },
          {
            do: "add",
            kind: "other_income",
            as: "inc",
            with: { what: "Interest", received_on: "2026-12-12", amount: 200 },
          },
        ]),
      );
      const id = (alias: string) => setup.find((row) => row.as === alias)!.id;
      const matched = wrote(
        yield* act(store, "org", "confirm-and-match", [
          { do: "move", id: id("stmt"), by: "confirm" },
          {
            do: "add",
            kind: "explanations",
            as: "matchPay",
            with: { line: id("inLine"), money_in: id("pay") },
          },
          {
            do: "add",
            kind: "explanations",
            as: "matchOut",
            with: { line: id("outLine"), money_out: id("paid") },
          },
          {
            do: "add",
            kind: "explanations",
            as: "matchInc",
            with: { line: id("incLine"), income: id("inc") },
          },
        ]),
      );
      const mid = (alias: string) => matched.find((row) => row.as === alias)!.id;
      for (const [label, target, match, line] of [
        ["payment", id("pay"), mid("matchPay"), id("inLine")],
        ["expense payment", id("paid"), mid("matchOut"), id("outLine")],
        ["other income", id("inc"), mid("matchInc"), id("incLine")],
      ] as const) {
        assert.include(
          yield* act(store, "org", `rev-blocked-${label}`, [{ do: "reverse", id: target }]),
          { rule: "match_stands", no: "Remove the bank match before reversing this payment." },
          label,
        );
        assert.strictEqual(
          (yield* store.record("org", owner, line))?.cells.answer,
          "explained",
          label,
        );
        wrote(yield* act(store, "org", `unmatch-${label}`, [{ do: "reverse", id: match }]));
        wrote(yield* act(store, "org", `rev-ok-${label}`, [{ do: "reverse", id: target }]));
        assert.strictEqual(
          (yield* store.record("org", owner, line))?.cells.answer,
          "unexplained",
          label,
        );
      }
    }).pipe(Effect.provide(onDisk)),
);
