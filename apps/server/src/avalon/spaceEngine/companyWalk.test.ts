import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AvalonEngineActInput,
  avalonEngineBehindPart,
  type AvalonEngineActResult,
  type AvalonEngineFigure,
  type AvalonEngineListInput,
} from "@t3tools/contracts/avalonEngine";
import * as Cause from "effect/Cause";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { setProfile } from "../work/companyProfile.ts";
import type { CompanyDetails } from "./companyDetails.ts";
import { makeMemoryStore } from "./service/memoryStore.ts";
import * as SpaceEngine from "./service/SpaceEngine.ts";
import * as SpaceRecords from "./service/SpaceRecords.ts";
import { timeIn } from "../work/money.ts";
import { ownerZone } from "../work/recordRows.ts";
import type { Node } from "./lang.ts";
import { starterSources } from "./starters/starters.ts";
import type { RawRow, Source } from "./types.ts";
import * as SpaceViews from "./views/SpaceViews.ts";

// Each of these once showed a different fault. Every night walks new ones.
const from = Number(process.env.AVALON_WALK_FROM ?? 0);
const COMPANIES = from
  ? Array.from({ length: Number(process.env.AVALON_WALK_COMPANIES ?? 1) }, (_, at) => from + at)
  : [18, 20, 33, 69, 3000, 53011, 53039, 59115, 59499];
const STEPS = 150;
const LOOK_EVERY = 30;
/** In these companies two people also change one record at once. */
const COLLIDES_FROM = 1000;

const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
const NOW = 1_797_919_200_000;
const DAY = 86_400_000;
const OWNER = "rhea";
const PEOPLE = [OWNER, "dev", "nita", "omar", "lena"];
const COUNTRIES = ["IN", "US", "GB", "DE", "CA", "AE"];
const starters = starterSources();
const encoded = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const isAnswer = Schema.is(AvalonChatError);
const readAct = Schema.decodeUnknownEffect(AvalonEngineActInput);

type Services =
  | SpaceEngine.SpaceEngine
  | SpaceRecords.SpaceRecords
  | SpaceViews.SpaceViews
  | SqlClient.SqlClient;
type Asked<A, E> = Effect.Effect<A, E, Services>;
/** What came of it: the answer, or why there is none. `broke` is a failure nobody meant. */
type Came<A> = { readonly ok?: A; readonly refused?: unknown; readonly broke?: string };

const base = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-company-walk-" })),
  Layer.provideMerge(NodeServices.layer),
);
const inDatabase = Layer.mergeAll(SpaceEngine.layer, SpaceViews.layer).pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(base),
);
const inMemory = (sources: ReadonlyArray<Source>, company: CompanyDetails, moment: string) =>
  Layer.mergeAll(SpaceEngine.layer, SpaceViews.layer).pipe(
    Layer.provideMerge(
      Layer.sync(SpaceRecords.SpaceRecords, () =>
        makeMemoryStore({
          sources,
          now: () => NOW,
          today: () => moment,
          ...(company.home_currency === undefined ? {} : { home: company.home_currency }),
          company: () => company,
        }),
      ),
    ),
    Layer.provideMerge(base),
  );

/** Mulberry32: the same seed always walks the same way. */
const chances = (seed: number) => {
  let at = seed >>> 0;
  const next = () => {
    at = (at + 0x6d2b79f5) | 0;
    let mixed = Math.imul(at ^ (at >>> 15), 1 | at);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const below = (count: number) => Math.floor(next() * count);
  return {
    below,
    one: <X>(from: ReadonlyArray<X>): X => from[below(from.length)]!,
    odds: (chance: number) => next() < chance,
  };
};

const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];
const engine = <A, E>(ask: (one: SpaceEngine.SpaceEngine["Service"]) => Asked<A, E>) =>
  Effect.flatMap(SpaceEngine.SpaceEngine, ask);
const records = <A, E>(ask: (one: SpaceRecords.SpaceRecords["Service"]) => Asked<A, E>) =>
  Effect.flatMap(SpaceRecords.SpaceRecords, ask);

const cameOf = <A, E>(exit: Exit.Exit<A, E>): Came<A> => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const error = Cause.squash(exit.cause);
  if (isAnswer(error) && error.reason !== "unavailable")
    return { refused: [error.reason, error.message] };
  return { broke: Cause.pretty(exit.cause).slice(0, 1500) };
};

/** Where two answers first differ. Each store counts its own saves, so `seq` may. */
const firstGap = (one: unknown, other: unknown, at = ""): string | undefined => {
  // `-0` in memory is 0 in the database.
  if (Object.is(one, other) || (one === 0 && other === 0)) return;
  if (typeof one !== "object" || typeof other !== "object" || one === null || other === null)
    return `${at}: memory ${encoded(one ?? null).slice(0, 200)}, database ${encoded(other ?? null).slice(0, 200)}`;
  for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) {
    if (key === "seq") continue;
    // Only the database keeps who changed a record while it was private from the rest.
    if (["This changed since you opened it.", "Someone"].includes(Reflect.get(other, key)))
      continue;
    const gap = firstGap(Reflect.get(one, key), Reflect.get(other, key), `${at}.${key}`);
    if (gap !== undefined) return gap;
  }
};

const found = Effect.fnUntraced(function* (country: string) {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  for (const person of PEOPLE)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${person}, ${orgId}, ${person}, ${person[0]!.toUpperCase() + person.slice(1)}, ${at},
        ${person === OWNER ? "owner" : null})`;
  yield* setProfile(
    orgId,
    { _tag: "person", personId: OWNER },
    { country, ...(country === "IN" ? { state: "Maharashtra" } : {}) },
    undefined,
  );
  const store = yield* SpaceRecords.SpaceRecords;
  const had = yield* store.company(orgId);
  if (had.sources.length > 0) return;
  const made = yield* store.publish(orgId, {
    sources: starters,
    over: had.definition,
    checkId: "check",
    by: OWNER,
  });
  assert.isTrue(made.ok);
});

/** Every text typed carries a mark of its own, so any text on a page says which record it came from. */
const MARK = /zq\d+z/gi;
const marksIn = (value: unknown) =>
  new Set((encoded(value ?? null).match(MARK) ?? []).map((mark) => mark.toLowerCase()));

/** Of two fields that aren't theirs to change, each store may name the other. */
const eitherField = (came: AvalonEngineActResult): AvalonEngineActResult => {
  if (came._tag !== "refused" || !came.say.startsWith("Your role doesn't let you")) return came;
  const { field: _, ...rest } = came;
  return { ...rest, say: "Your role doesn't let you make this change." };
};

/** Refused as something they may not do, unlike a refusal of what they filled in. */
const notTheirs = ({ say, field }: { readonly say: string; readonly field?: string | undefined }) =>
  /can't happen|You can't do this|There is no|You can't change that|nothing can be changed/.test(
    say,
  ) ||
  (field === undefined && say.includes("Not found"));

/**
 * Five people with random roles add, edit, move and take back records of the ready-made Spaces,
 * and now and then everyone looks around. Answers with whatever went wrong.
 */
const walk = Effect.fnUntraced(function* (seed: number) {
  const { below, one, odds } = chances(seed);
  const problems = new Map<string, string>();
  const problem = (sort: string, detail: string) => {
    if (!problems.has(sort)) problems.set(sort, detail.slice(0, 2500));
  };

  yield* TestClock.setTime(NOW);
  const country = one(COUNTRIES);
  const database: Context.Context<Services> = yield* Layer.build(inDatabase);
  yield* Effect.provide(found(country), database);
  const live = yield* Effect.provide(
    records((store) => store.company(orgId)),
    database,
  );
  const zone = yield* Effect.provide(ownerZone(orgId), database);
  const memory: Context.Context<Services> = yield* Layer.build(
    inMemory(live.sources, live.details ?? {}, timeIn(NOW, zone).slice(0, 16)),
  );
  yield* Effect.provide(found(country), memory);
  const { c } = live;

  const inOne = Effect.fnUntraced(function* <A, E>(
    label: string,
    ask: Asked<A, E>,
    where = database,
  ) {
    const came = cameOf(yield* Effect.exit(Effect.provide(ask, where)));
    if (came.broke !== undefined)
      problem(`broke: ${label.split(" ")[0]}`, `${label}\n${came.broke}`);
    return came;
  });
  const inBoth = Effect.fnUntraced(function* <A, E>(label: string, ask: Asked<A, E>) {
    const drawn = yield* inOne(label, ask, memory);
    const kept = yield* inOne(label, ask);
    const gap = firstGap(drawn, kept);
    if (gap !== undefined)
      problem(
        `stores differ: ${label.split(" ")[0]} ${gap.split(":")[0]!.replace(/\d+/g, "N")}`,
        `${label}\n${gap}`,
      );
    return kept;
  });

  for (const person of PEOPLE.slice(1)) {
    const held = Map.groupBy(
      Object.keys(c.roles).filter((role) => role.includes("/") && odds(0.3)),
      (role) => role.slice(0, role.indexOf("/")),
    );
    for (const [space, roles] of held)
      yield* inBoth(
        `roles ${person} ${roles.join(" ")}`,
        records((store) =>
          store.setRoles(orgId, {
            space,
            person,
            roles: roles.map((role) => role.slice(space.length + 1)),
            by: OWNER,
          }),
        ),
      );
  }

  const made = new Map<string, string[]>();
  const all = () => [...made.values()].flat();
  const kindOf = (id: string) => c.kinds[id.slice(0, id.indexOf(":"))]!;
  const someDay = () =>
    DateTime.formatIsoDateUtc(DateTime.makeUnsafe(NOW + (below(120) - 80) * DAY));

  /** Something to put in a field, right for its type but not always for its rules. */
  const something = (kind: string, name: string, mark: string): unknown => {
    const { d, ty } = c.kinds[kind]!.fields[name]!;
    if (odds(0.04)) return null;
    switch (ty.t) {
      case "num":
        return odds(0.1) ? 0 : below(40) + (ty.places ? one([0, 0.5, 0.25]) : 0);
      case "money":
        return one([0, 100, 999, 12_345, 33_333, 500_000]) * (d.signed && odds(0.3) ? -1 : 1);
      case "date":
        return ty.time ? `${someDay()}T${String(below(24)).padStart(2, "0")}:30` : someDay();
      case "choice":
        return one(ty.of);
      case "text":
        // Tax numbers have a check digit; a made-up one is only ever refused.
        if (name === "gstin" || name === "pan") return;
        if (d.as === "place") return country === "IN" ? one(["Karnataka", "France"]) : "France";
        if (d.as === "email") return `${mark.toLowerCase()}@example.com`;
        if (d.as === "phone") return `+91 98${below(100_000_000)}`;
        return `${mark} ${one(["alpha", "Beta", "ünï", "x,y", "100%", "it's"])}`;
      case "person":
        return one(PEOPLE);
      case "people":
        return [...new Set([one(PEOPLE), one(PEOPLE)])];
      case "texts":
        return [`${mark} tag`, "Common"];
      case "link":
        return one(made.get(ty.to) ?? [null]);
      case "links":
        return (made.get(ty.to) ?? []).slice(-1);
      default:
        return null;
    }
  };
  const filled = (kind: string, names: ReadonlyArray<string>, mark: string) =>
    Object.fromEntries(
      names
        .filter((name) => !["file", "files"].includes(c.kinds[kind]!.fields[name]?.ty.t ?? "file"))
        .map((name) => [name, something(kind, name, mark)] as const)
        .filter(([, value]) => value !== undefined),
    );

  /** What a record's page lets this person do to it. */
  const offers = Effect.fnUntraced(function* (person: string, id: string) {
    const { name: kind, space } = kindOf(id);
    const view = yield* inOne(
      `page ${person} ${id}`,
      engine((the) => the.page(as(person), { orgId, space, record: id })),
    );
    return view.ok?.about?.can.filter((a) => a.kind === kind && a.id !== "add") ?? [];
  });

  /** One thing a person tries. `offered`: their own page offered it. */
  const attempt = Effect.fnUntraced(function* (person: string, step: number, mark: string) {
    const way = below(100);
    if (way < 50 || all().length < 8) {
      const kind = one(
        step <= 12 ? ["clients", "projects", "invoices", "tasks"] : Object.keys(c.kinds),
      );
      const { fields, part } = c.kinds[kind]!;
      const names = Object.keys(fields).filter(
        (name) =>
          !fields[name]!.d.auto &&
          fields[name]!.d.type !== "serial" &&
          (fields[name]!.d.need || part?.field === name || odds(0.45)),
      );
      return { command: { do: "add", kind, with: filled(kind, names, mark) } };
    }
    const id = one(odds(0.6) ? all().slice(-12) : all());
    const { name: kind, fields, d } = kindOf(id);
    if (way < 65) {
      const names = [one(Object.keys(fields)), one(Object.keys(fields))];
      return { id, command: { do: "edit", id, with: filled(kind, names, mark) } };
    }
    if (way < 90) {
      const can = yield* offers(person, id);
      if (can.length === 0) return;
      const offered = one(can);
      const isEdit = offered.id === "edit";
      const given: Record<string, unknown> = {};
      for (const ask of offered.asks) {
        if (ask.start !== undefined) {
          if (!isEdit) given[ask.name] = ask.start;
        } else if (ask.need || odds(isEdit ? 1.5 / offered.asks.length : 0.5)) {
          const value = something(kind, ask.name, mark);
          if (value != null) given[ask.name] = value;
        }
      }
      if (isEdit && Object.keys(given).length === 0) return;
      const command =
        offered.id === "reverse"
          ? { do: "reverse", id }
          : isEdit
            ? { do: "edit", id, with: given }
            : { do: "move", id, by: offered.id, with: given };
      return { id, offered: offered.id, command };
    }
    const moves = Object.entries(d.moves ?? {});
    if (way >= 96 || moves.length === 0) return { id, command: { do: "reverse", id } };
    const [by, move] = one(moves);
    const names = [...(move.asks ?? []), ...(move.offers ?? [])];
    return { id, command: { do: "move", id, by, with: filled(kind, names, mark) } };
  });

  /** Its own chances, so that the companies above still walk the way they did. */
  const looks = chances(seed + 1);
  let opened = 0;
  /** What these records come to in a field, by currency, or as one number under "". */
  const comesTo = Effect.fnUntraced(function* (
    person: string,
    ids: ReadonlyArray<string>,
    item: Node,
  ) {
    const sums: Record<string, number> = {};
    const add = (currency: string, amount: number) => {
      if (amount !== 0) sums[currency] = Math.round(((sums[currency] ?? 0) + amount) * 1e6) / 1e6;
    };
    for (const id of ids) {
      const row = yield* inOne(
        `behind ${id}`,
        records((store) =>
          Effect.flatMap(store.who(orgId, { id: person, owner: person === OWNER }), (who) =>
            store.record(orgId, who, id),
          ),
        ),
      );
      const value = row.ok?.cells["name" in item ? item.name : ""];
      if (typeof value === "number")
        add(
          item.ty.t !== "money" ? "" : item.ty.cur === "home" ? "home" : row.ok!.currency!,
          value,
        );
      else
        for (const [currency, amount] of Object.entries(value ?? {})) add(currency, Number(amount));
    }
    return sums;
  });
  /**
   * A figure's number and each of its parts opens the records it counts and no others: as many as a
   * count says, and for a sum of a field the ones that come to it.
   */
  const opensWhatItSays = Effect.fnUntraced(function* (
    person: string,
    space: string,
    figure: AvalonEngineFigure,
  ) {
    const [name = "", how] = figure.name.split(" ");
    const { node } = c.figures[name.includes(".") ? name.replace(".", "__") : `${space}__${name}`]!;
    const rows: Array<unknown> = [];
    const whole = [{ value: figure.value, place: (block: string) => block, only: "" }];
    const parts = (how === "by" ? (figure.parts ?? []) : []).flatMap(({ key, value }) =>
      looks.odds(0.6)
        ? []
        : [
            { value, place: (block: string) => avalonEngineBehindPart(block, key), only: "" },
            ...(typeof value === "object" && value?._tag === "money" ? value.amounts : []).map(
              (amount) => ({
                value: { _tag: "money" as const, amounts: [amount] },
                place: (block: string) => avalonEngineBehindPart(block, key, amount.currency),
                only: amount.currency,
              }),
            ),
          ],
    );
    for (const { value, place, only } of [...whole, ...parts]) {
      const ids: Array<string> = [];
      for (const { block } of figure.behind ?? []) {
        const label = `behind ${person} ${space} ${place(block)}`;
        const came = yield* inOne(
          label,
          Effect.gen(function* () {
            const asker = yield* engine((the) => the.asker(as(person), orgId));
            const views = yield* SpaceViews.SpaceViews;
            return yield* views.query(asker, {
              orgId,
              space,
              screen: "home",
              block: place(block),
              size: 200,
            });
          }),
        );
        if (came.ok === undefined) problem("a figure doesn't open", `${label}\n${encoded(came)}`);
        else {
          opened += 1;
          rows.push(came.ok);
          ids.push(...came.ok.block.rows.map((row) => row.id));
        }
      }
      if (figure.behind === undefined || node.op !== "agg" || value === null) continue;
      const differs = (found: unknown) =>
        problem(
          `a figure opens other records than it counts: ${node.fn}`,
          `${person} ${space} ${figure.name} ${place("")}: ${encoded(value)}, opened ${encoded(found)}`,
        );
      if (node.fn === "count") {
        if (ids.length !== value) differs(ids);
      } else if (node.item?.op === "field" || node.item?.op === "value") {
        const sums = yield* comesTo(person, ids, node.item);
        const said: Record<string, number> = {};
        if (typeof value === "number" && value !== 0) said[""] = value;
        if (typeof value === "object" && value._tag === "money")
          for (const { currency, minor } of value.amounts)
            if (minor !== 0)
              said[node.item.ty.t === "money" && node.item.ty.cur === "home" ? "home" : currency] =
                minor;
        const held = only === "" || sums.home !== undefined ? sums : { [only]: sums[only] };
        if (firstGap(said, held) !== undefined) differs(sums);
      }
    }
    return { ok: rows } satisfies Came<unknown>;
  });

  /** Everyone opens some of what they can, and sees only text from records they may open. */
  const lookAround = Effect.fnUntraced(function* () {
    for (const person of PEOPLE) {
      const theirs = new Set<string>();
      if (person !== OWNER)
        for (const id of all()) {
          const seen = yield* inOne(
            `record ${person} ${id}`,
            records((store) =>
              Effect.flatMap(store.who(orgId, { id: person, owner: false }), (who) =>
                store.record(orgId, who, id),
              ),
            ),
          );
          for (const mark of marksIn(seen.ok)) theirs.add(mark);
        }
      const shown = (label: string, came: Came<unknown>) => {
        if (person === OWNER) return;
        for (const mark of marksIn(came.ok))
          if (!theirs.has(mark))
            problem(`shown to someone who can't open it: ${label}`, `${person} saw ${mark}`);
      };
      shown(
        "spaces",
        yield* inBoth(
          `spaces ${person}`,
          engine((the) =>
            Effect.map(the.spaces(as(person), orgId), ({ spaces }) =>
              spaces.toSorted((a, b) => (a.space < b.space ? -1 : 1)),
            ),
          ),
        ),
      );
      for (const { space } of starters) {
        if (odds(0.5)) continue;
        const view = yield* inBoth(
          `home ${person} ${space}`,
          // A preview keeps no log, so only the live page says when it last changed.
          engine((the) =>
            Effect.map(
              the.page(as(person), { orgId, space }),
              ({ changed: _changed, ...page }) => page,
            ),
          ),
        );
        shown(`home ${space}`, view);
        for (const block of view.ok?.blocks ?? []) {
          for (const figure of block._tag === "figures"
            ? block.items
            : block._tag === "bars"
              ? block.series
              : [])
            shown(`behind ${space}`, yield* opensWhatItSays(person, space, figure));
          if (block._tag !== "list" || odds(0.4)) continue;
          const columns = block.columns.map(({ name }) => name);
          const ask: AvalonEngineListInput = {
            orgId,
            space,
            screen: "home",
            block: block.id,
            ...(columns.length > 0 && odds(0.6)
              ? { sort: { name: one(columns), down: odds(0.5) } }
              : {}),
            ...(columns.length > 0 && odds(0.3) ? { group: one(columns) } : {}),
          };
          const label = `list ${person} ${encoded(ask)}`;
          shown(
            `list ${space}`,
            yield* inBoth(
              label,
              engine((the) => the.list(as(person), ask)),
            ),
          );
          // Only the live search reads linked titles, so the two may find different things.
          const search = one(["alpha", "zq1", "beta", "ünï", "%", "it's", "x,y"]);
          shown(
            `search ${space}`,
            yield* inOne(
              `search ${search} ${label}`,
              engine((the) => the.list(as(person), { ...ask, search })),
            ),
          );
        }
      }
      for (let looks = 0; looks < 6 && all().length > 0; looks++) {
        const id = one(all());
        const { space } = kindOf(id);
        shown(
          `record ${space}`,
          yield* inBoth(
            `record ${person} ${id}`,
            engine((the) => the.page(as(person), { orgId, space, record: id })),
          ),
        );
        yield* inOne(
          `history ${person} ${id}`,
          engine((the) => the.history(as(person), { orgId, record: id })),
        );
      }
    }
  });

  const remember = ({ wrote }: Extract<AvalonEngineActResult, { _tag: "done" }>) => {
    for (const { id, kind } of wrote)
      if (!made.get(kind)?.includes(id)) made.set(kind, [...(made.get(kind) ?? []), id]);
  };
  /** One save, sent to both stores. */
  const send = (label: string, person: string, requestId: string, command: unknown) =>
    inBoth(
      label,
      Effect.flatMap(readAct({ orgId, requestId, commands: [command] }), (input) =>
        Effect.map(
          engine((the) => the.act(as(person), input)),
          eitherField,
        ),
      ),
    ).pipe(Effect.tap(({ ok }) => Effect.sync(() => ok?._tag === "done" && remember(ok))));

  /**
   * Two people open one record, both change it, and the second saves without having seen the first.
   * Nobody's words go without them being asked, and the same save sent again says the same.
   */
  const collide = Effect.fnUntraced(function* (step: number) {
    const id = one(all().slice(-25));
    const { name: kind, fields } = kindOf(id);
    const stored = inOne(
      `stored ${id}`,
      records((store) =>
        Effect.flatMap(store.who(orgId, { id: OWNER, owner: true }), (who) =>
          store.record(orgId, who, id),
        ),
      ),
    ).pipe(Effect.map(({ ok }) => ok));
    const same = (left: RawRow, right: RawRow, name: string) =>
      encoded(left.cells[name] ?? null) === encoded(right.cells[name] ?? null);
    const names = Object.keys(fields).filter((name) => !fields[name]!.d.auto);
    /** Mostly someone whose own page lets them change it, and what it lets them change. */
    const edit = Effect.fnUntraced(function* (mark: string) {
      let person = one(PEOPLE);
      let from = names;
      for (let tries = 0; tries < 4 && odds(0.9); tries += 1) {
        const asks = (yield* offers(person, id)).find((can) => can.id === "edit")?.asks ?? [];
        if (asks.length > 0) {
          from = asks.map(({ name }) => name);
          break;
        }
        person = one(PEOPLE);
      }
      return { person, given: filled(kind, [one(from), one(from)], mark) };
    });

    const opened = yield* stored;
    // One taken back is nobody's to change.
    if (opened === undefined) return;
    const { person, given } = yield* edit(`Zq${step}3000z`);
    const late = { do: "edit", id, rev: opened.rev, with: given };
    for (const turn of [1, 2, 3]) {
      const first = yield* edit(`Zq${step}${turn}000z`);
      const command = { do: "edit", id, with: first.given };
      yield* send(
        `first ${first.person} ${encoded(command)}`,
        first.person,
        `first-${step}-${turn}`,
        command,
      );
      if (odds(0.5)) break;
    }
    const before = (yield* stored)!;
    const label = `late ${person} ${encoded(late)}`;
    const came = yield* send(label, person, `late-${step}`, late);
    const now = (yield* stored)!;
    for (const name of names) {
      if (same(before, now, name)) continue;
      const detail = `${label}\n${name}: opened ${encoded(opened.cells[name] ?? null)}, then ${encoded(before.cells[name] ?? null)}, now ${encoded(now.cells[name] ?? null)}\n${encoded(came.ok ?? null)}`;
      if (came.ok?._tag !== "done") problem("refused, and still saved", detail);
      else if (!(name in given)) problem("a late save changed what it didn't name", detail);
      else if (!same(opened, before, name)) problem("a late save wrote over another's", detail);
    }
    const again = yield* send(`again ${label}`, person, `late-${step}`, late);
    if (came.ok?._tag === "done" && encoded(again.ok ?? null) !== encoded(came.ok))
      problem(
        "the same save sent again says something else",
        `${label}\n${encoded(came.ok)}\n${encoded(again)}`,
      );
    if (encoded(now) !== encoded(yield* stored))
      problem("the same save sent again saved twice", label);
    if (came.ok?._tag === "done") {
      saved += 1;
      if (before.rev > opened.rev) joined += 1;
    }
  });

  let saved = 0;
  let joined = 0;
  for (let step = 1; step <= STEPS; step++) {
    const person = odds(0.55) ? OWNER : one(PEOPLE);
    const tried = yield* attempt(person, step, `Zq${step}z`);
    if (tried !== undefined) {
      const label = `act ${person} ${encoded(tried.command)}`;
      const came: Came<AvalonEngineActResult> = yield* send(
        label,
        person,
        `walk-${step}`,
        tried.command,
      );
      if (came.ok?._tag === "done") saved += 1;
      if (tried.offered !== undefined && came.ok?._tag === "refused" && notTheirs(came.ok))
        problem(
          `offered, then refused: ${kindOf(tried.id).name} ${tried.offered}`,
          `${label}\n${came.ok.say} ${came.ok.field ?? ""}`,
        );
    }
    if (seed >= COLLIDES_FROM && step > 12 && step % 3 === 0) yield* collide(step);
    if (step % LOOK_EVERY === 0) yield* lookAround();
  }
  return {
    saved,
    joined,
    opened,
    problems: [...problems].map(([sort, detail]) => `${sort}\n${detail}`),
  };
}, Effect.scoped);

// A failure names its company. To walk that one again, or many others:
// AVALON_WALK_FROM=137 AVALON_WALK_COMPANIES=60 vp test run src/avalon/spaceEngine/companyWalk.test.ts
describe("a company's random work", () => {
  it.effect.each(COMPANIES)(
    "company %i: the preview matches, nothing leaks, nothing offered is refused, every number opens its records",
    (seed) =>
      Effect.gen(function* () {
        const { saved, joined, opened, problems } = yield* walk(seed);
        assert.deepEqual(problems, []);
        // A walk where nearly everything is refused would prove nothing.
        assert.isAbove(saved, STEPS / 5);
        assert.isAbove(opened, STEPS);
        if (seed >= COLLIDES_FROM) assert.isAbove(joined, 0);
      }),
  );
});
