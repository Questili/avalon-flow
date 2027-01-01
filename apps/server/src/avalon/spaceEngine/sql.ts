import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import { GO_ON } from "@t3tools/shared/avalonReadStop";
import { PRODUCT_OVER } from "@t3tools/shared/avalonSqlFunctions";

import { isListed } from "./asleep.ts";
import { companyDetailValue, type CompanyDetails } from "./companyDetails.ts";
import { FIRST_SECOND, LAST_SECOND, UNIT, whole } from "./reader.ts";
import { FROM_1970, MOST_STEPS, workWeekOf } from "./workdays.ts";
import { kindOfId, topAggs } from "./engine.ts";
import {
  ANY,
  fieldNode,
  fusedProduct,
  largest,
  placesOf,
  type C,
  type CGrant,
  type CList,
  type Node,
  type T,
} from "./lang.ts";
import { phoneTyped, ringsIn } from "./search/phones.ts";
import { usualOrder } from "./listOrder.ts";
import { matchedWordsForPerson, normalizeSearch } from "./search/typed.ts";
import { titleFields } from "./service/titleFields.ts";
import * as Sight from "./sight.ts";
import { AROUND_DAYS, DAYS_SAID, stateBookOf } from "./textShapes.ts";
import {
  all as allOf,
  ALWAYS,
  any,
  implies,
  knowing,
  spelled,
  truthOf,
  type Truth,
} from "./truth.ts";
import type { Behind, ListAsk, Raw, Who } from "./types.ts";

/**
 * Writes SQL from the same typed tree the in-memory reader walks. Tables and columns are named by
 * number, and every word or number from a definition or a person is bound, never joined into the
 * text. Numbers are whole at a fixed count of decimal places, so every step stays exact.
 */
export type Bound = string | number | bigint | null;
/** Someone a record may be called by. */
export type Called = { readonly id: string; readonly name: string };
export type Names = {
  readonly table: (kind: string) => string;
  readonly column: (kind: string, field: string) => string;
  /** Decimal places the column keeps, never fewer than its field has. */
  readonly places: (kind: string, field: string) => number;
  /** The numbers of a kind and a field, as links and the search index file them. */
  readonly kind: (kind: string) => number;
  readonly field: (kind: string, field: string) => number;
};
export type Statement = { readonly text: string; readonly values: ReadonlyArray<Bound> };
export type Column = { readonly name: string; readonly ty: T; readonly at: number };

export type PreparedPass = {
  /** Temp table holding live rows of `kind` for this viewer's lens, with precomputed values. */
  readonly table: string;
  readonly kind: string;
  readonly lensId: string;
  /** Plain field names carried in `table` alongside `rid`, `stage`, `cur`. */
  readonly fields: ReadonlySet<string>;
  /** Map from `wantKey` (`${lens?.id ?? "open"}.${name}`) to column name in `table`. */
  readonly ready: ReadonlyMap<string, string>;
};

type Agg = Extract<Node, { op: "agg" }>;
type Value = Extract<Node, { op: "value" }>;
/** What a figure is split by: its months, or a field of the records it reads. */
type Split = "month" | { readonly field: string };
type Period = { readonly from?: string; readonly before?: string };
type Grants = ReadonlyArray<CGrant>;
type Hoisted = { readonly col: string; readonly bag: boolean };
type ReadyAgg =
  | { readonly kind: "raw"; readonly cte: string }
  | {
      readonly kind: "grouped";
      readonly cte: string;
      readonly n: string;
      readonly f?: string;
      /** The answer so far, or the upper half of a sum. */
      readonly s?: string;
      readonly low?: string;
      readonly byCur: boolean;
      readonly split: boolean;
    };
/**
 * What a formula is worked out over. Absent, everything. Else the records this person may open, seen
 * through these grants for each kind; `named` is over all of those, for a value a role's card names.
 */
export type Lens = { readonly id: string; readonly only: Sight.Lens; readonly named?: true };
type How = {
  readonly lens?: Lens | undefined;
  /** The one currency being worked out, as SQL, while an amount in several is taken apart. */
  readonly cur?: string | undefined;
  readonly period?: Period;
  /** Top-level aggregates already pre-aggregated into CTEs (optionally split into buckets). */
  readonly pre?: { readonly bucket?: string; readonly aggs: ReadonlyMap<Agg, ReadyAgg> };
};
/** Where a formula stands: a row, its kind, and the values already worked out on that row. */
type Place = {
  readonly a: string;
  readonly kind: string;
  readonly ready: ReadonlyMap<string, string>;
  readonly aggs?: ReadonlyMap<string, Hoisted>;
  /** The row a formula stands on while a sum inside it reads other rows: what `this.` names. */
  readonly outer?: Place | undefined;
  /** The alias of one group, while `by ... as ...` is worked out for it. */
  readonly group?: string | undefined;
  /** The lens its row is known to be seen through. */
  readonly seen?: string | undefined;
  readonly up?: Up | undefined;
};
/** The row a linked sum stands on: what this link of each record it reads leads back to. */
type Up = { readonly link: string; readonly at: Place };
type Want = { readonly name: string; readonly lens: Lens | undefined };
type FromOptions = {
  readonly few?: boolean;
  /** Reads records already chosen, not a kind through, so what they link to is asked for each. */
  readonly picked?: boolean;
  readonly filtered?: boolean;
  readonly usePass?: boolean;
  readonly known?: { readonly link: string; readonly truth: Truth };
  readonly up?: Up | undefined;
  /** What is asked of them keeps to steps at which none is finished. */
  readonly going?: boolean | undefined;
  readonly passCheck?: ReadonlyArray<Node>;
};
/** One way to be given a value: on records seen through `grants`, worked out over `lens`. */
type Way = { readonly grants: Grants | undefined; readonly lens: Lens | undefined };
/** A column, given on records seen through `grants`; `all` when that is every record they can open. */
export type Col = {
  readonly node: Node;
  readonly grants: Grants;
  readonly lens: Lens | undefined;
  readonly all: boolean;
};
/** What a list comes in order by, for this asker. */
type Order = { readonly col: Col; readonly down: boolean; readonly at: (place: Place) => string };
export type After = { readonly v: Bound; readonly rid: number };

const LISTS: ReadonlySet<string> = new Set(["people", "texts", "links", "files"]);
const ALL: Sight.Lens = new Map();
export const SHOWN: Lens = { id: "shown", only: ALL };
/** Beside a kind, who may see its unfinished records alone. */
export const GOING = "going";
const NAMED: Lens = { id: "named", only: ALL, named: true };
const NOWHERE: Place = { a: "", kind: "", ready: new Map() };
const OWN_COLUMN =
  /\b(x\d+)\.(f_\d+|v_\d+|rid|rev|stage|cur|gone_at|added_by|added_at|changed_at|stage_since)\b/g;
/** Making a table for a few records costs about as much as this much reading. */
const A_SMALL_TABLE = 80;
/** Up to a page of records, asking for each what its links lead to beats asking for all there are. */
const A_FEW = 200;
const FACTS = {
  added_by: "added_by",
  added_at: "added_at",
  changed_at: "changed_at",
  stage_since: "stage_since",
} as const;
const COMPARE = { "=": "=", "!=": "<>", "<": "<", "<=": "<=", ">": ">", ">=": ">=" } as const;

const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const isNumber = (ty: T) => ty.t === "money" || ty.t === "num";
const inside = (n: Node): ReadonlyArray<Node> => {
  switch (n.op) {
    case "and":
    case "or":
    case "bin":
    case "cmp":
    case "has":
    case "days":
    case "workdays":
    case "add_workdays":
    case "workhours":
    case "add_workhours":
      return [n.a, n.b];
    case "not":
    case "round":
    case "blank":
    case "state_of":
    case "days_in":
    case "in":
      return [n.a];
    case "if":
      return [n.c, n.a, n.b];
    default:
      return [];
  }
};
/** What a formula inside a sum reads through `this.`; a sum further in has its own `this`. */
const throughThis = (n: Node): ReadonlyArray<Node> =>
  n.op === "this" ? [n.x] : n.op === "agg" ? [] : inside(n).flatMap(throughThis);
/** What a sum reads on the row it stands on, besides that row's own number. */
const onItsRow = (n: Agg): ReadonlyArray<Node> => [
  ...[n.from, n.to].flatMap((m) => m ?? []),
  ...[n.on, n.where, n.each].flatMap((m) => (m ? throughThis(m) : [])),
];
/**
 * Whether a linked sum can be worked out for every row at once and joined on. Only when its rows and
 * the link settle it: `this.` and `from ... to ...` differ from row to row, `first` and `last` need
 * an order, and `by` a second round of adding.
 */
const standsAlone = (n: Agg): n is Agg & { readonly link: string } =>
  n.link !== undefined &&
  n.on === undefined &&
  n.by === undefined &&
  !isPick(n) &&
  onItsRow(n).length === 0;
/**
 * The nearest row outside a sum that its SQL reads, for each of which SQLite works it out again: a
 * place to stop a long read. One that reads none is worked out once, and asking would undo that.
 */
const outerRead = (at: Place | undefined, text: string): string | undefined => {
  for (let place = at; place !== undefined; place = place.outer)
    if (place.a !== "" && new RegExp(`\\b${place.a}\\.`).test(text)) return place.a;
  return undefined;
};
/** Values a formula reads on its own record, not those behind a link or of the records a sum adds. */
const valuesIn = (nodes: ReadonlyArray<Node>, out: Array<Value> = []): Array<Value> => {
  for (const n of nodes) {
    if (n.op === "value") out.push(n);
    else valuesIn(n.op === "agg" ? onItsRow(n) : inside(n), out);
  }
  return out;
};
/** The link a record's money takes its currency through, which is then a column of its own row. */
const currencyLink = (kind: string, ty: T) =>
  ty.t === "money" && ty.cur.startsWith("@") && ty.cur.length > 1
    ? [
        {
          op: "field" as const,
          kind,
          name: ty.cur.slice(1).split(".")[0]!,
          ty: { t: "text" as const },
        },
      ]
    : [];
/** Plain fields and facts a formula reads directly on its own record, plus whether it uses `via`/`agg`. */
const ownNeeds = (
  nodes: ReadonlyArray<Node>,
  fields: Set<string> = new Set(),
): { readonly fields: Set<string>; readonly extra: boolean } => {
  let extra = false;
  for (const n of nodes) {
    if (n.op === "field") fields.add(n.name);
    else if (n.op === "currency") {
      for (const link of currencyLink(n.kind, { t: "money", cur: n.cur })) fields.add(link.name);
    } else if (n.op === "fact" || n.op === "via" || n.op === "agg") extra = true;
    else if (ownNeeds(inside(n), fields).extra) extra = true;
  }
  return { fields, extra };
};
/** Child aggregates a formula reads directly on its own record, not inside `via`, `agg` or `value`. */
const childAggsIn = (nodes: ReadonlyArray<Node>, out: Array<Agg> = []): Array<Agg> => {
  for (const n of nodes) {
    if (n.op === "agg") out.push(n);
    else childAggsIn(inside(n), out);
  }
  return out;
};
/**
 * True when a formula reads only plain columns on its own row, so it can sit in the base WHERE. What
 * it reads through `this.` is fixed for all of them.
 */
const isSimple = (n: Node, value?: (n: Value) => boolean): boolean => {
  switch (n.op) {
    case "lit":
    case "today":
    case "now":
    case "me":
    case "company":
    case "stage":
    case "fact":
    case "field":
    case "this":
      return true;
    case "currency":
      return !n.cur.startsWith("@") || n.cur.length === 1;
    case "value":
      return value?.(n) ?? false;
    case "via":
    case "group":
    case "agg":
    case "has":
      return false;
    default:
      return inside(n).every((m) => isSimple(m, value));
  }
};
/** The same for every row a statement reads. */
const STEADY: ReadonlySet<Node["op"]> = new Set(["lit", "me", "today", "now", "company"]);
/** A test of one thing a link leads to, against what no row changes. */
const isBeyond = (
  n: Node,
): n is Extract<Node, { op: "cmp" | "in" }> & { readonly a: Extract<Node, { op: "via" }> } =>
  (n.op === "in" || (n.op === "cmp" && STEADY.has(n.b.op))) && n.a.op === "via";
/** Every formula a condition tests. */
const testsOf = (truth: Truth): ReadonlyArray<Node> =>
  truth.t === "test" ? [truth.node] : truth.of.flatMap(testsOf);
const isPick = (n: Agg) => n.fn === "first" || n.fn === "last";
const conjuncts = (n: Node): ReadonlyArray<Node> =>
  n.op === "and" ? [...conjuncts(n.a), ...conjuncts(n.b)] : [n];
/** A grant's rule belongs to one compiled company, so what it asks is worked out once. */
const sights = new WeakMap<Node, Truth>();
const aggIds = new WeakMap<Agg, number>();
let nextAggId = 0;
const aggId = (n: Agg): number => {
  let id = aggIds.get(n);
  if (id === undefined) aggIds.set(n, (id = ++nextAggId));
  return id;
};
const lensKey = (lens: Lens | undefined) => lens?.id ?? "open";
const aggKey = (n: Agg, lens: Lens | undefined) => `${lensKey(lens)}:${aggId(n)}`;
const key = (want: Want) => `${want.lens?.id ?? "open"}.${want.name}`;
const joined = (parts: ReadonlyArray<string | undefined | false>) =>
  parts.filter(Boolean).join(" AND ") || "1";
const rescaled = (text: string, from: number, to: number) => {
  if (from === to) return text;
  const by = String(10 ** Math.abs(to - from));
  return to > from ? `(${text} * ${by})` : `(${text} / ${by})`;
};
/**
 * A number that still fits at its places, else blank, as the in-memory reader has it. Every step is
 * held to it, so what goes into a step always fits; past 64 bits SQLite gives a fraction of about
 * the right size, which this leaves blank too. It names the text once, so nesting doesn't grow.
 */
const exactly = (n: string, places: number) => {
  const past = BigInt(largest(places)) + 1n;
  return `nullif(nullif(max(-${past}, min(${past}, ${n})), ${past}), -${past})`;
};
/**
 * A sum in two halves. SQLite stops the whole statement when a sum passes 64 bits, which about a
 * thousand of the largest amounts do; each half here has room for two billion of them.
 */
type Halves = { readonly up: string; readonly low: string };
const halves = (v: string, only = ""): Halves => ({
  up: `COALESCE(SUM((${v}) >> 32)${only}, 0)`,
  low: `COALESCE(SUM((${v}) & 4294967295)${only}, 0)`,
});
const together = ({ up, low }: Halves) => `(${up} * 4294967296 + ${low})`;
const summed = (v: string, only = "") => together(halves(v, only));
/** The two halves as one text, for `tallied`, which adds groups up without a limit. */
const asText = ({ up, low }: Halves) => `${up} || ' ' || ${low}`;
/** One row for each group and currency in `matches`: how many, how many have an amount, and the sum. */
export const counted = (path: string) => {
  const tally = "COUNT(*) AS n, COUNT(v) AS filled, COALESCE(SUM(o), 0) AS open";
  const head = "SELECT NULL, NULL, NULL, g";
  return path === "each"
    ? `${head}, NULL AS k, ${tally}, NULL AS v FROM matches GROUP BY g UNION ALL ${head}, e.key, 0, 0, 0, ${asText(halves("e.value"))} FROM matches, json_each(matches.v) e GROUP BY g, e.key`
    : `${head}, k, ${tally}, ${asText(halves("v"))} AS v FROM matches GROUP BY g, k`;
};
/** Whether every whole number in these rows fits, as a test over a group of them. */
const allFit = (n: string, places: number) => `COALESCE(MAX(abs(${n})), 0) <= ${largest(places)}`;
/** A fraction in its lowest terms. */
const lowest = (top: number, under: number): readonly [number, number] => {
  const common = (a: number, b: number): number => (b === 0 ? a : common(b, a % b));
  const by = common(top, under);
  return [top / by, under / by];
};
const soFar = (pre: Extract<ReadyAgg, { kind: "grouped" }>): Halves => ({
  up: pre.s!,
  low: pre.low!,
});
/** Whether every record summed had an amount, in a currency it could tell. */
const filled = (pre: Extract<ReadyAgg, { kind: "grouped" }>, bag = true) =>
  `COALESCE(SUM(${pre.n}), 0) = COALESCE(SUM(${pre.f!})${bag ? ` FILTER (WHERE k IS NOT NULL)` : ""}, 0)`;
/** A date's day, counted as `workdays.ts` counts them. */
const dayNumber = (date: string) => `(unixepoch(substr(${date}, 1, 10)) / 86400 + ${FROM_1970})`;
/** The minute of the day a moment says, as `minuteOf` reads it. */
const minuteIn = (moment: string) =>
  `(CASE WHEN length(${moment}) > 10 THEN CAST(substr(${moment}, 12, 2) AS INTEGER) * 60 + CAST(substr(${moment}, 15, 2) AS INTEGER) ELSE 0 END)`;
/** Works a text out once under a short name, unless repeating it costs nothing. */
const once = (
  parts: Readonly<Record<string, string>>,
  use: (names: Record<string, string>) => string,
) => {
  const texts = Object.entries(parts);
  if (texts.every(([, text]) => text.length < 120 && !text.includes("SELECT")))
    return use(Object.fromEntries(texts.map(([name, text]) => [name, `(${text})`])));
  const names = Object.fromEntries(texts.map(([name]) => [name, name]));
  // LIMIT -1 stops SQLite's flattener from re-evaluating the subquery for each reference.
  return `(SELECT ${use(names)} FROM (SELECT ${texts.map(([name, text]) => `${text} AS ${name}`).join(", ")} LIMIT -1))`;
};

/**
 * `a * 10^shift / b`, half away from zero. What fits in 64 bits is done at once; the rest a few
 * digits at a time, as long division is done by hand.
 */
const divided = (a: string, b: string, shift: number, places: number) =>
  once({ a, b }, ({ a, b }) => {
    const sign = `CASE WHEN (${a} < 0) <> (${b} < 0) THEN -1 ELSE 1 END`;
    if (shift < 0) {
      const by = 10 ** -shift;
      return `(CASE WHEN ${b} <> 0 THEN (abs(${a}) / abs(${b}) + ${by / 2}) / ${by} * ${sign} END)`;
    }
    const top = `2 * abs(${a}) * ${10 ** shift}`;
    const atOnce = `(${top} + abs(${b})) / (2 * abs(${b}))`;
    const most = Math.floor(2 ** 61 / 10 ** shift);
    let step = `SELECT abs(${a}) / abs(${b}) AS q, abs(${a}) % abs(${b}) AS r, abs(${b}) AS u`;
    for (let left = shift; left > 0; left -= 3) {
      const by = 10 ** Math.min(3, left);
      const most = Math.floor(largest(0) / by);
      step = `SELECT CASE WHEN q <= ${most} THEN q * ${by} + r * ${by} / u END AS q, r * ${by} % u AS r, u FROM (${step} LIMIT -1)`;
    }
    const slowly = `(SELECT q + (2 * r >= u) FROM (${step} LIMIT -1))`;
    const text = `CASE WHEN ${b} <> 0 THEN CASE WHEN abs(${a}) <= ${most} THEN ${atOnce} ELSE ${slowly} END * ${sign} END`;
    return exactly(text, places);
  });

/** A product over a number, where the product itself may be past 64 bits. */
const productOver = (left: string, right: string, divisor: string, shift: number, places: number) =>
  `${PRODUCT_OVER}(${left}, ${right}, ${divisor}, ${10 ** Math.max(0, shift)}, ${10 ** Math.max(0, -shift)}, ${largest(places)})`;

export class Query {
  readonly #values: Array<Bound> = [];
  readonly #bound = new Map<Bound, string>();
  /** For each alias of a layer, the table row it began as. */
  readonly #layered = new Map<string, string>();
  readonly #worked = new Map<Node, number>();
  readonly #same = new Map<string, boolean>();
  readonly #passes: ReadonlyMap<string, PreparedPass> | undefined;
  #aliases = 0;
  #depth = 0;

  readonly c: C;
  readonly names: Names;
  readonly who: Who;
  readonly today: string;
  readonly now: string;
  /** Every currency this company has a record in; an amount in several is worked out for each. */
  readonly currencies: ReadonlyArray<string>;
  readonly company: CompanyDetails | undefined;
  readonly home: string;

  constructor(
    c: C,
    names: Names,
    who: Who,
    /** The moment it is for this company, on its own clock: `2026-12-22T10:05`. */
    moment: string,
    currencies: ReadonlyArray<string>,
    /** What `company.<detail>` says. Without it those formulas are blank, so every asker has to say. */
    company: CompanyDetails | undefined,
    passes?: ReadonlyMap<string, PreparedPass>,
  ) {
    this.currencies = currencies;
    this.company = company;
    this.home = company?.home_currency ?? AVALON_DEFAULT_HOME_CURRENCY;
    this.#passes = passes;
    this.c = c;
    this.names = names;
    this.who = who;
    this.today = moment.slice(0, 10);
    this.now = moment.length > 10 ? moment : `${moment}T00:00`;
  }

  bind(value: string | number | null): string {
    // A plain number is bound as a fraction, which would turn whole-number sums into fractions.
    const v = typeof value === "number" && Number.isSafeInteger(value) ? BigInt(value) : value;
    return this.#bound.get(v) ?? this.#keep(v);
  }
  #keep(v: Bound): string {
    this.#values.push(v);
    const at = `?${this.#values.length}`;
    this.#bound.set(v, at);
    return at;
  }
  done(written: string): Statement {
    const text = this.#carried(written);
    // SQLite refuses more values than the text names, and one Query can write several statements.
    const last = Math.max(0, ...[...text.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    return { text, values: this.#values.slice(0, last) };
  }
  /**
   * Layers carry a kind's rows from one to the next, and a wide row is slow to carry, so the first
   * takes only the columns something later reads. That is known once the whole text is written.
   */
  #carried(text: string): string {
    if (this.#layered.size === 0) return text;
    const read = new Map<string, Set<string>>();
    for (const [, alias, column] of text.matchAll(OWN_COLUMN)) {
      const base = this.#layered.get(alias!);
      if (base === undefined) continue;
      const columns = read.get(base) ?? new Set(["rid"]);
      read.set(base, columns.add(column!));
    }
    return text.replace(/\{(x\d+)\}/g, (_, base: string) =>
      [...(read.get(base) ?? ["rid"])].map((column) => `${base}.${column}`).join(", "),
    );
  }
  alias(): string {
    this.#aliases += 1;
    return `x${this.#aliases}`;
  }

  /** Everything this asker may open; undefined for an owner. */
  get #mine(): Lens | undefined {
    return this.who.owner ? undefined : SHOWN;
  }
  /** What a formula over these reads may stand on, or nothing if some of it is closed to them. */
  #lensOf(only: Sight.Lens | undefined): { readonly lens: Lens | undefined } | undefined {
    if (this.who.owner) return { lens: undefined };
    if (!only) return undefined;
    const narrowed = [...only].flatMap(([top, grants]) => {
      const every = Sight.grantsOf(this.c, this.who, top);
      return !this.showsAll(top, grants)
        ? [`${top}:${grants.map((g) => every.indexOf(g)).join()}`]
        : [];
    });
    return { lens: narrowed.length === 0 ? this.#mine : { id: narrowed.join(";"), only } };
  }
  lensFor(node: Node, kind: string): { readonly lens: Lens | undefined } | undefined {
    return this.#lensOf(this.who.owner ? undefined : Sight.lensOf(this.c, this.who, node, kind));
  }
  #lensForSplit(node: Node, field: string): { readonly lens: Lens | undefined } | undefined {
    return this.#lensOf(
      this.who.owner ? undefined : Sight.splitLens(this.c, this.who, node, field),
    );
  }
  /**
   * Where a value is worked out when a formula over `lens` reads it: what the record itself would show
   * this person. The first way whose grants open the record is the one, and the last needs no asking.
   */
  #ways(lens: Lens | undefined, kind: string, name: string): ReadonlyArray<Way> {
    if (lens === undefined) return [{ grants: undefined, lens: undefined }];
    const every = Sight.grantsOf(this.c, this.who, kind);
    const by = (way: Sight.Way) =>
      every.filter((g) => Sight.wayOf(this.c, this.who, g, kind, name) === way);
    const full = by("full");
    const asked: Array<Way> = full.length > 0 ? [{ grants: full, lens: undefined }] : [];
    if (lens.named) asked.push({ grants: every, lens });
    else {
      const named = by("named");
      if (named.length > 0) asked.push({ grants: named, lens: NAMED });
      const worked = by("worked");
      const own = worked.length > 0 && this.lensFor(this.c.kinds[kind]!.values[name]!.node, kind);
      if (own) asked.push({ grants: worked, lens: own.lens });
    }
    const opened = lens.only.get(Sight.topKind(this.c, kind)) ?? every;
    const enough = asked.findIndex((way) =>
      this.showsAll(Sight.topKind(this.c, kind), way.grants!, opened),
    );
    return enough < 0 ? asked : asked.slice(0, enough + 1);
  }
  /**
   * Whether a record is seen through any of these grants; undefined when it always is. Over many
   * rows, what a link leads to is asked once for all of them and not again for each row.
   */
  through(
    grants: Grants,
    kind: string,
    a: string,
    many = false,
    /** What already holds for the record this link of theirs leads to. */
    known?: { readonly link: string; readonly truth: Truth },
  ): string | undefined {
    const k = this.c.kinds[kind]!;
    const blocked = (k.follows ?? []).map((field) => {
      const ty = k.fields[field]!.ty;
      if (ty.t !== "link") return undefined;
      const p = this.alias();
      const seen = this.through(Sight.grantsOf(this.c, this.who, ty.to), ty.to, p, many);
      if (seen === undefined) return undefined;
      const [table, at] = [this.names.table(ty.to), `${a}.${this.names.column(kind, field)}`];
      return many
        ? `(${at} IS NULL OR ${at} IN (SELECT ${p}.rid FROM ${table} ${p} WHERE ${seen}))`
        : `NOT EXISTS (SELECT 1 FROM ${table} ${p} WHERE ${p}.rid = ${at} AND NOT ${seen})`;
    });
    const own = () => {
      if (k.part) {
        if (known?.link === k.part.field && implies(known.truth, this.#shown(grants)))
          return undefined;
        const p = this.alias();
        const up = this.through(grants, k.part.to, p, many);
        const [table, at] = [
          this.names.table(k.part.to),
          `${a}.${this.names.column(kind, k.part.field)}`,
        ];
        return many
          ? `${at} IN (SELECT ${p}.rid FROM ${table} ${p} WHERE ${joined([up])})`
          : `EXISTS (SELECT 1 FROM ${table} ${p} WHERE ${joined([`${p}.rid = ${at}`, up])})`;
      }
      if (grants.length === 0) return "0";
      if (grants.some((g) => !g.see)) return undefined;
      const prev = this.#depth;
      this.#depth += 2;
      try {
        // Taken together, so what one role shows is not asked again for the next.
        const seen = knowing(
          this.#shown(grants),
          (test) =>
            known !== undefined &&
            isBeyond(test) &&
            test.a.link === known.link &&
            implies(known.truth, this.#truth({ ...test, a: test.a.x }, {})),
        );
        return `COALESCE(${this.#holds(seen, this.#plain(kind, a), {}, many)}, 0)`;
      } finally {
        this.#depth = prev;
      }
    };
    const parts = [...blocked, own()].filter((part) => part !== undefined);
    return parts.length === 0 ? undefined : `(${parts.join(" AND ")})`;
  }
  /** What makes some of these grants show a record. Roles often overlap, and then it is said once. */
  #shown(grants: Grants): Truth {
    return any(
      grants.map(({ see }) => {
        if (see === undefined) return ALWAYS;
        let truth = sights.get(see);
        if (truth === undefined) sights.set(see, (truth = this.#truth(see, {})));
        return truth;
      }),
    );
  }
  /** Whether these grants show every record that `opened` do, all of the asker's when it isn't said. */
  showsAll(
    top: string,
    grants: Grants,
    opened: Grants = Sight.grantsOf(this.c, this.who, top),
  ): boolean {
    if (opened.every((grant) => grants.includes(grant))) return true;
    const every = Sight.grantsOf(this.c, this.who, top);
    const named = (some: Grants) => some.map((grant) => every.indexOf(grant)).join();
    const which = `${top}:${named(opened)}:${named(grants)}`;
    let same = this.#same.get(which);
    if (same === undefined)
      this.#same.set(which, (same = implies(this.#shown(opened), this.#shown(grants))));
    return same;
  }
  /** What makes a formula true, with each value it reads opened up when that reads the same. */
  #truth(node: Node, how: How): Truth {
    return truthOf(node, (value) => {
      const ways = this.#ways(how.lens, value.kind, value.name);
      const behind = this.#behind(value);
      if (ways.length === 1 && lensKey(ways[0]!.lens) === lensKey(how.lens)) return behind;
      return this.#isOwn(value, how.lens)
        ? spelled(value, (inner) => this.#behind(inner))
        : undefined;
    });
  }
  #behind(value: Value): Node {
    return this.c.kinds[value.kind]!.values[value.name]!.node;
  }
  /** Whether a formula reads only the record itself, which is the same whoever it is worked out for. */
  #isOwn(node: Node, lens: Lens | undefined): boolean {
    return isSimple(node, (value) => {
      const ways = this.#ways(lens, value.kind, value.name);
      return ways.length > 0 && ways.every((way) => this.#isOwn(this.#behind(value), way.lens));
    });
  }
  /** A condition as SQL, 1 only when it holds: the tests that cost least are asked first. */
  #holds(truth: Truth, at: Place, how: How, many: boolean): string {
    if (truth.t !== "test") {
      if (truth.of.length === 0) return truth.t === "all" ? "1" : "0";
      const some = truth.of
        .map((one) => [this.#cost(one), one] as const)
        .toSorted(([a], [b]) => a - b);
      const parts = some.map(([, one]) => this.#holds(one, at, how, many));
      return `(${parts.join(truth.t === "all" ? " AND " : " OR ")})`;
    }
    const { node } = truth;
    if (many) {
      const far = this.#beyond(node, at, how);
      if (far !== undefined) return far;
    }
    const text = this.expr(node, at, how);
    // Unasked, SQLite takes a step to hold some ten records, and joins thousands by reading them over.
    return (node.op === "in" || node.op === "cmp") && node.a.op === "stage"
      ? `likelihood(${text}, 0.25)`
      : text;
  }
  /**
   * What has to hold, split in two: what a row's own columns and links answer, for the statement to
   * leave rows out by before anything is worked out on them, and the rest.
   */
  #sifted(kind: string, where: Node, how: How) {
    const first = (one: Truth): boolean =>
      one.t === "test"
        ? this.#isOwn(one.node, how.lens) || isBeyond(one.node)
        : one.of.every(first);
    const whole = this.#truth(where, how);
    const parts = whole.t === "all" ? whole.of : [whole];
    return {
      first: parts.filter(first).map((part) => this.#atSteps(kind, part)),
      rest: parts.filter((part) => !first(part)),
    };
  }
  /**
   * What a record has to pass before these are worth working out on it: `holds` can only be true
   * where these are, and `over` can only be other than true. The formulas themselves still decide.
   */
  narrowed(
    kind: string,
    a: string,
    asked: {
      readonly holds: ReadonlyArray<{ readonly node: Node; readonly lens: Lens | undefined }>;
      readonly over?: { readonly node: Node; readonly lens: Lens | undefined };
      readonly many: boolean;
    },
  ): ReadonlyArray<string> {
    const at = this.#plain(kind, a);
    const { over, many } = asked;
    const out = asked.holds.flatMap(({ node, lens }) =>
      this.#sifted(kind, node, { lens }).first.map((one) => this.#holds(one, at, { lens }, many)),
    );
    if (over === undefined) return out;
    const { lens } = over;
    const whole = this.#truth(over.node, { lens });
    for (const one of whole.t === "any" ? whole.of : [whole]) {
      const tests = testsOf(one);
      if (tests.length === 0 || !tests.every((test) => this.#isOwn(test, lens))) continue;
      // A step is never blank, so not being at the last ones is being at the others.
      const [test] = tests;
      const left =
        one.t === "test" && (test!.op === "in" || test!.op === "cmp") && test!.a.op === "stage"
          ? this.#atSteps(
              kind,
              truthOf({ op: "not", a: test!, ty: test!.ty }, () => undefined),
            )
          : undefined;
      out.push(
        left
          ? this.#holds(left, at, { lens }, many)
          : `NOT COALESCE(${this.#holds(one, at, { lens }, many)}, 0)`,
      );
    }
    return out;
  }
  /**
   * Whether a condition keeps to steps that no finished record is at. Those stay few however long a
   * company keeps records, so what is worked out on them needs no preparing.
   */
  staysFew(kind: string, where: Node | undefined): boolean {
    if (where === undefined || this.c.kinds[kind]!.done === undefined) return false;
    const have = this.lensFor(where, kind);
    if (!have) return false;
    const going = new Set(this.#going(kind));
    return this.#sifted(kind, where, have).first.some((one) => {
      const steps = one.t === "test" ? this.#steps(kind, one.node) : undefined;
      return steps !== undefined && steps.every((stage) => going.has(stage));
    });
  }
  /** The steps at which no record of a kind can be finished. */
  #going(kind: string): ReadonlyArray<string> {
    const { done, stages } = this.c.kinds[kind]!;
    if (done === undefined) return [];
    const last = new Set(
      testsOf(this.#truth(done, {})).flatMap((one) => this.#steps(kind, one) ?? []),
    );
    return stages.filter((stage) => !last.has(stage));
  }
  /** The steps a test of a record's step lets through; undefined when it tests something else. */
  #steps(kind: string, n: Node): ReadonlyArray<string> | undefined {
    const { stages } = this.c.kinds[kind]!;
    if (n.op === "in" && n.a.op === "stage")
      return stages.filter((stage) => n.of.includes(stage) !== n.not);
    if (n.op !== "cmp" || n.a.op !== "stage" || n.b.op !== "lit") return undefined;
    const { v } = n.b;
    if (n.o !== "=" && n.o !== "!=") return undefined;
    return stages.filter((stage) => (stage === v) === (n.o === "="));
  }
  /**
   * "Not one of the last steps" as the steps that leaves, which an index finds. What is unfinished
   * stays few however long a company keeps records; what is finished doesn't, so it is left alone.
   */
  #atSteps(kind: string, truth: Truth): Truth {
    if (truth.t !== "test") return truth;
    const { node } = truth;
    const k = this.c.kinds[kind]!;
    const steps = this.#steps(kind, node);
    if (steps === undefined || k.done === undefined) return truth;
    const whole = this.#truth(k.done, {});
    const over = (whole.t === "any" ? whole.of : [whole]).flatMap((one) =>
      one.t === "test" ? (this.#steps(kind, one.node) ?? []) : [],
    );
    if (over.length === 0 || steps.some((stage) => over.includes(stage))) return truth;
    return {
      ...truth,
      node: { op: "in", not: false, a: this.node(kind, "stage"), of: [...steps], ty: node.ty },
    };
  }
  #cost(truth: Truth): number {
    return truth.t === "test"
      ? this.#work(truth.node, true)
      : truth.of.reduce((all, one) => all + this.#cost(one), 0);
  }
  /**
   * A test of what a link leads to, as the set of records that pass it: SQLite works such a set out
   * once, where the same test written for one row is worked out again on each.
   */
  #beyond(node: Node, at: Place, how: How): string | undefined {
    if (!isBeyond(node)) return undefined;
    const via = node.a;
    const p = this.alias();
    const there = this.#truth({ ...node, a: via.x }, how);
    const passes = this.#holds(there, this.#plain(via.to, p), how, true);
    return `${at.a}.${this.names.column(at.kind, via.link)} IN (SELECT ${p}.rid FROM ${this.names.table(via.to)} ${p} WHERE ${this.live(via.to, p, how.lens, true)} AND ${passes})`;
  }
  #grantsIn(lens: Lens, kind: string): Grants {
    const top = Sight.topKind(this.c, kind);
    return lens.only.get(top) ?? Sight.grantsOf(this.c, this.who, top);
  }
  live(
    kind: string,
    a: string,
    lens: Lens | undefined,
    many = false,
    known?: { readonly link: string; readonly truth: Truth },
    /** Asked only of records at a step where none is finished. */
    going = false,
  ): string {
    // Whoever may see what was worked out once for this whole read.
    const seen =
      many && lens?.id === SHOWN.id
        ? (this.#passes?.get(`${kind}:${SHOWN.id}`) ??
          (going ? this.#passes?.get(`${kind}:${GOING}`) : undefined))
        : undefined;
    if (seen) return `${a}.gone_at IS NULL AND ${a}.rid IN (SELECT rid FROM ${seen.table})`;
    return joined([
      `${a}.gone_at IS NULL`,
      lens && this.through(this.#grantsIn(lens, kind), kind, a, many, known),
    ]);
  }

  #plain(kind: string, a: string): Place {
    return { a, kind, ready: new Map() };
  }
  /** Records of a kind that link to a row through a field, whether it holds one link or several. */
  linksTo(kind: string, field: string, a: string, rid: string): string {
    if (!this.c.kinds[kind]!.fields[field]!.d.many)
      return `${a}.${this.names.column(kind, field)} = ${rid}`;
    return `${a}.rid IN (SELECT from_rid FROM avalon_engine_links WHERE to_rid = ${rid} AND field = ${this.bind(this.names.field(kind, field))})`;
  }
  /** The currency a record's money is in, following the path its type names. */
  currency(kind: string, a: string, path: string): string {
    if (path === "home") return this.bind(this.home);
    const [link, ...rest] = path.slice(1).split(".").filter(Boolean);
    if (link === undefined) return `${a}.cur`;
    const ty = this.c.kinds[kind]!.fields[link]!.ty;
    if (ty.t !== "link") return "NULL";
    const p = this.alias();
    return `(SELECT ${this.currency(ty.to, p, `@${rest.join(".")}`)} FROM ${this.names.table(ty.to)} ${p} WHERE ${p}.rid = ${a}.${this.names.column(kind, link)})`;
  }
  /**
   * `FROM` the live records of a kind. Each value the given formulas need is worked out once per
   * record, one layer on another; child aggregates over single links are grouped once and joined.
   */
  from(
    kind: string,
    where: (a: string) => ReadonlyArray<string | undefined | false>,
    needs: ReadonlyArray<{ readonly node: Node; readonly lens: Lens | undefined }>,
    opts: FromOptions & {
      readonly baseLens?: { readonly live: true; readonly lens: Lens | undefined };
    } = {},
  ): {
    readonly ctes: ReadonlyArray<string>;
    readonly with: string;
    readonly from: string;
    readonly place: Place;
  } {
    const few = opts.few === true;
    const filtered = opts.filtered === true;
    const picked = opts.picked ?? few;
    const candidate =
      opts.usePass !== false && opts.baseLens !== undefined
        ? this.#passes?.get(`${kind}:${lensKey(opts.baseLens.lens)}`)
        : undefined;
    const base = this.alias();
    const values = this.c.kinds[kind]!.values;
    const wanted = (nodes: ReadonlyArray<Node>, lens: Lens | undefined) =>
      valuesIn(nodes).flatMap(({ name }) =>
        this.#ways(lens, kind, name).map((way): Want => ({ name, lens: way.lens })),
      );
    const passFits = (() => {
      if (!candidate) return false;
      const checkNodes = [...needs.map((n) => n.node), ...(opts.passCheck ?? [])];
      const own = ownNeeds(checkNodes);
      if (own.extra) return false;
      for (const f of own.fields) if (!candidate.fields.has(f)) return false;
      return needs.every((need) =>
        valuesIn([need.node]).every(({ name }) => {
          const ways = this.#ways(need.lens, kind, name);
          // Choosing between ways reads the record itself, which the pass doesn't carry whole.
          return ways.length === 1 && candidate.ready.has(key({ name, lens: ways[0]!.lens }));
        }),
      );
    })();
    const pass = passFits ? candidate : undefined;
    const row = {
      kind,
      up: opts.up,
      ...(opts.baseLens ? { seen: lensKey(opts.baseLens.lens) } : {}),
    };
    const table = pass ? pass.table : this.names.table(kind);
    const layerOf = new Map<string, number>();
    const layers: Array<Array<Want>> = [];
    const visit = (want: Want): number => {
      if (pass?.ready.has(key(want))) return -1;
      const known = layerOf.get(key(want));
      if (known !== undefined) return known;
      const below = wanted([values[want.name]!.node], want.lens);
      const layer = Math.max(-1, ...below.map(visit)) + 1;
      layerOf.set(key(want), layer);
      (layers[layer] ??= []).push(want);
      return layer;
    };
    for (const need of needs) for (const want of wanted([need.node], need.lens)) visit(want);

    const canHoist = (n: Agg) =>
      !few &&
      this.#depth < 2 &&
      standsAlone(n) &&
      !this.c.kinds[n.kind]!.fields[n.link]!.d.many &&
      (!n.item || !isBag(n.item.ty));
    const groups = new Map<
      string,
      {
        readonly childKind: string;
        readonly linkField: string;
        readonly lens: Lens | undefined;
        readonly aggs: Map<string, Agg>;
      }
    >();
    const collect = (node: Node, lens: Lens | undefined) => {
      for (const agg of childAggsIn([node])) {
        if (!canHoist(agg)) continue;
        const gKey = `${agg.kind}|${agg.link!}|${lensKey(lens)}`;
        let group = groups.get(gKey);
        if (!group)
          groups.set(
            gKey,
            (group = { childKind: agg.kind, linkField: agg.link!, lens, aggs: new Map() }),
          );
        group.aggs.set(aggKey(agg, lens), agg);
      }
    };
    for (const need of needs) collect(need.node, need.lens);
    for (const want of layers.flat()) collect(values[want.name]!.node, want.lens);

    const baseConds = (a: string) => [
      opts.baseLens &&
        !pass &&
        this.live(kind, a, opts.baseLens.lens, !picked, opts.known, opts.going),
      ...where(a),
    ];
    const conditions = joined(baseConds(base));
    const totalHoisted = [...groups.values()].reduce((n, g) => n + g.aggs.size, 0);
    const hasBagHoisted = [...groups.values()].some((g) =>
      [...g.aggs.values()].some((a) => isBag(a.ty)),
    );
    const readyInit = new Map(pass?.ready ?? []);
    const onceWork = layers
      .flat()
      .reduce((all, want) => all + this.#work(values[want.name]!.node, false), 0);
    const inPlace = needs.reduce((all, need) => all + this.#work(need.node, true), 0);
    if (
      layers.length === 0 &&
      (totalHoisted === 0 || (few && totalHoisted === 1 && !hasBagHoisted))
    )
      return {
        ctes: [],
        with: "",
        from: `FROM ${table} ${base} WHERE ${conditions}`,
        place: { ...row, a: base, ready: readyInit },
      };
    if (totalHoisted === 0 && few && inPlace <= onceWork + layers.length * A_SMALL_TABLE)
      return {
        ctes: [],
        with: "",
        from: `FROM ${table} ${base} WHERE ${conditions}`,
        place: { ...row, a: base, ready: readyInit },
      };

    const ctes: Array<string> = [];
    let at: string;
    const aggsMap = new Map<string, Hoisted>();
    if (totalHoisted > 0) {
      let baseCte: string | undefined;
      if (filtered) {
        baseCte = this.alias();
        ctes.push(
          `${baseCte} AS MATERIALIZED (SELECT {${base}} FROM ${table} ${base} WHERE ${conditions})`,
        );
      }
      const joins: Array<string> = [];
      const selectAggs: Array<string> = [];
      const rowAlias = baseCte ? this.alias() : base;
      if (baseCte) this.#layered.set(rowAlias, base);
      for (const group of groups.values()) {
        const built = this.#hoistGroup(
          group.childKind,
          group.linkField,
          group.lens,
          [...group.aggs.entries()].map(([k, agg]) => ({ key: k, agg })),
          baseCte,
          ctes,
          picked,
          opts.baseLens?.lens && {
            link: group.linkField,
            truth: this.#shown(this.#grantsIn(opts.baseLens.lens, kind)),
          },
        );
        for (const one of built) {
          const j = this.alias();
          joins.push(`LEFT JOIN ${one.cte} ${j} ON ${j}._p = ${rowAlias}.rid`);
          for (const col of one.cols) {
            const outCol = this.alias();
            const expr =
              col.fn === "count"
                ? `COALESCE(${j}.${col.col}, 0)`
                : col.fn === "sum"
                  ? `(CASE WHEN ${j}._p IS NULL THEN ${col.bag ? "'{}'" : "0"} ELSE ${j}.${col.col} END)`
                  : `${j}.${col.col}`;
            selectAggs.push(`${expr} AS ${outCol}`);
            aggsMap.set(col.key, { col: outCol, bag: col.bag });
          }
        }
      }
      at = this.alias();
      const head = baseCte ? `${rowAlias}.*` : `{${base}}`;
      const tail = baseCte
        ? `FROM ${baseCte} ${rowAlias} ${joins.join(" ")}`
        : `FROM ${table} ${base} ${joins.join(" ")} WHERE ${conditions}`;
      ctes.push(`${at} AS NOT MATERIALIZED (SELECT ${head}, ${selectAggs.join(", ")} ${tail})`);
    } else {
      at = this.alias();
      ctes.push(
        `${at} AS NOT MATERIALIZED (SELECT {${base}} FROM ${table} ${base} WHERE ${conditions})`,
      );
    }

    const ready = new Map(readyInit);
    for (const [idx, layer] of layers.entries()) {
      const from = this.alias();
      const next = this.alias();
      this.#layered.set(from, base);
      const made = layer.map((want) => {
        const how = { lens: want.lens };
        const { node } = values[want.name]!;
        const place: Place = { ...row, a: from, ready, aggs: aggsMap };
        // A number is checked where it is read, which is cheaper than here.
        const text = isBag(node.ty) ? this.answer(node, place, how) : this.expr(node, place, how);
        return { want, column: this.alias(), text };
      });
      const columns = made.map((m) => `${m.text} AS ${m.column}`).join(", ");
      // Only the first scalar layer is inlined; flattening deeper chains expands `exactly()` exponentially.
      const inline =
        idx === 0 && made.every((m) => !m.text.includes("SELECT")) && columns.length < 2000;
      ctes.push(
        inline
          ? `${next} AS NOT MATERIALIZED (SELECT ${from}.*, ${columns} FROM ${at} ${from})`
          : `${next} AS (SELECT ${from}.*, ${columns} FROM ${at} ${from} LIMIT -1)`,
      );
      for (const m of made) ready.set(key(m.want), m.column);
      at = next;
    }
    const last = this.alias();
    this.#layered.set(last, base);
    return {
      ctes,
      with: `WITH ${ctes.join(", ")} `,
      from: `FROM ${at} ${last} WHERE 1`,
      place: { ...row, a: last, ready, aggs: aggsMap },
    };
  }
  /** Groups child aggregates over one single-link column into materialized CTEs. */
  #hoistGroup(
    childKind: string,
    linkField: string,
    lens: Lens | undefined,
    aggs: ReadonlyArray<{ readonly key: string; readonly agg: Agg }>,
    baseCte: string | undefined,
    ctes: Array<string>,
    picked: boolean,
    known: { readonly link: string; readonly truth: Truth } | undefined,
  ) {
    const linkCol = this.names.column(childKind, linkField);
    const childNeeds = aggs.flatMap(({ agg }) =>
      [agg.item, agg.where].flatMap((node) => (node ? [{ node, lens }] : [])),
    );
    // Each sum counts only some of them, so whatever none of them counts is never read.
    const counted = any(
      aggs.map(({ agg }) => {
        if (!agg.where) return ALWAYS;
        return allOf(this.#sifted(childKind, agg.where, { lens }).first);
      }),
    );
    this.#depth += 1;
    let childSrc: ReturnType<Query["from"]>;
    try {
      childSrc = this.from(
        childKind,
        (p) => [
          baseCte !== undefined
            ? `${p}.${linkCol} IN (SELECT rid FROM ${baseCte})`
            : `${p}.${linkCol} IS NOT NULL`,
          counted !== ALWAYS && this.#holds(counted, this.#plain(childKind, p), { lens }, !picked),
        ],
        childNeeds,
        {
          picked,
          filtered: baseCte !== undefined,
          usePass: false,
          baseLens: { live: true, lens },
          ...(known ? { known } : {}),
        },
      );
    } finally {
      this.#depth -= 1;
    }
    ctes.push(...childSrc.ctes);
    const scalars = aggs.filter(({ agg }) => !isBag(agg.ty));
    const bagsByCur = new Map<string, Array<{ readonly key: string; readonly agg: Agg }>>();
    for (const entry of aggs) {
      if (!isBag(entry.agg.ty)) continue;
      const curPath = entry.agg.item?.ty.t === "money" ? entry.agg.item.ty.cur : "@";
      let list = bagsByCur.get(curPath);
      if (!list) bagsByCur.set(curPath, (list = []));
      list.push(entry);
    }
    const fltOf = (agg: Agg, place: Place) => {
      if (!agg.where) return "";
      return ` FILTER (WHERE ${this.expr(agg.where, place, { lens })})`;
    };
    const itemOf = (agg: Agg, place: Place) =>
      agg.item ? this.expr(agg.item, place, { lens }) : "1";

    if (bagsByCur.size === 0) {
      const cte = this.alias();
      const cols: Array<{
        readonly key: string;
        readonly col: string;
        readonly bag: boolean;
        readonly fn: Agg["fn"];
      }> = [];
      const exprs = scalars.map(({ key: k, agg }) => {
        const col = this.alias();
        cols.push({ key: k, col, bag: false, fn: agg.fn });
        const flt = fltOf(agg, childSrc.place);
        if (agg.fn === "count") return `COUNT(*)${flt} AS ${col}`;
        const item = itemOf(agg, childSrc.place);
        if (agg.fn !== "sum")
          return `${agg.fn === "earliest" ? "MIN" : "MAX"}(${item})${flt} AS ${col}`;
        const sum = exactly(summed(item, flt), placesOf(agg.ty));
        return `CASE WHEN COUNT(*)${flt} = COUNT(${item})${flt} THEN ${sum} END AS ${col}`;
      });
      ctes.push(
        `${cte} AS MATERIALIZED (SELECT ${childSrc.place.a}.${linkCol} AS _p, ${exprs.join(", ")} ${childSrc.from} GROUP BY ${childSrc.place.a}.${linkCol})`,
      );
      return [{ cte, cols }];
    }

    const out: Array<{
      readonly cte: string;
      readonly cols: ReadonlyArray<{
        readonly key: string;
        readonly col: string;
        readonly bag: boolean;
        readonly fn: Agg["fn"];
      }>;
    }> = [];
    let first = true;
    for (const [curPath, bagAggs] of bagsByCur) {
      const byCur = this.alias();
      const cte = this.alias();
      const curSql = this.currency(childKind, childSrc.place.a, curPath);
      const innerCols: Array<string> = [];
      const outerCols: Array<string> = [];
      const cols: Array<{
        readonly key: string;
        readonly col: string;
        readonly bag: boolean;
        readonly fn: Agg["fn"];
      }> = [];
      for (const { key: k, agg } of bagAggs) {
        const col = this.alias();
        const n = this.alias();
        const f = this.alias();
        const half: Halves = { up: this.alias(), low: this.alias() };
        const flt = fltOf(agg, childSrc.place);
        const item = itemOf(agg, childSrc.place);
        innerCols.push(
          `COUNT(*)${flt} AS ${n}`,
          `COUNT(${item})${flt} AS ${f}`,
          `${halves(item, flt).up} AS ${half.up}`,
          `${halves(item, flt).low} AS ${half.low}`,
        );
        const s = together(half);
        outerCols.push(
          `CASE WHEN SUM(${n}) = COALESCE(SUM(${f}) FILTER (WHERE _k IS NOT NULL), 0) AND ${allFit(s, placesOf(agg.ty))} THEN COALESCE(json_group_object(_k, ${s}) FILTER (WHERE ${s} <> 0), '{}') END AS ${col}`,
        );
        cols.push({ key: k, col, bag: true, fn: agg.fn });
      }
      if (first) {
        first = false;
        for (const { key: k, agg } of scalars) {
          const col = this.alias();
          const flt = fltOf(agg, childSrc.place);
          if (agg.fn === "count") {
            const c = this.alias();
            innerCols.push(`COUNT(*)${flt} AS ${c}`);
            outerCols.push(`COALESCE(SUM(${c}), 0) AS ${col}`);
          } else if (agg.fn !== "sum") {
            const m = this.alias();
            const fn = agg.fn === "earliest" ? "MIN" : "MAX";
            innerCols.push(`${fn}(${itemOf(agg, childSrc.place)})${flt} AS ${m}`);
            outerCols.push(`${fn}(${m}) AS ${col}`);
          } else {
            const n = this.alias();
            const f = this.alias();
            const half: Halves = { up: this.alias(), low: this.alias() };
            const item = itemOf(agg, childSrc.place);
            innerCols.push(
              `COUNT(*)${flt} AS ${n}`,
              `COUNT(${item})${flt} AS ${f}`,
              `${halves(item, flt).up} AS ${half.up}`,
              `${halves(item, flt).low} AS ${half.low}`,
            );
            const sum = exactly(
              `(SUM(${half.up}) * 4294967296 + SUM(${half.low}))`,
              placesOf(agg.ty),
            );
            outerCols.push(`CASE WHEN SUM(${n}) = SUM(${f}) THEN ${sum} END AS ${col}`);
          }
          cols.push({ key: k, col, bag: false, fn: agg.fn });
        }
      }
      ctes.push(
        `${byCur} AS (SELECT ${childSrc.place.a}.${linkCol} AS _p, ${curSql} AS _k, ${innerCols.join(", ")} ${childSrc.from} GROUP BY ${childSrc.place.a}.${linkCol}, _k)`,
      );
      ctes.push(
        `${cte} AS MATERIALIZED (SELECT _p, ${outerCols.join(", ")} FROM ${byCur} GROUP BY _p)`,
      );
      out.push({ cte, cols });
    }
    return out;
  }
  /** Roughly how much a formula reads, with the values it uses written out in place or not. */
  #work(n: Node, whole: boolean): number {
    const below = (nodes: ReadonlyArray<Node | undefined>, all: boolean): number =>
      nodes.reduce((sum, m) => sum + (m ? this.#work(m, all) : 0), 0);
    if (n.op === "agg")
      return 3 + below([n.item, n.where, n.on, n.from, n.to, n.by, n.alsoBy, n.each], true);
    if (n.op === "via") return 2 + below([n.x], true);
    if (n.op === "this") return 0.1 + below([n.x], true);
    if (n.op === "group") return 0.1;
    if (n.op === "currency") return n.cur.length > 1 && n.cur.startsWith("@") ? 2 : 0.1;
    if (n.op !== "value") return 0.1 + below(inside(n), whole);
    if (!whole) return 0.1;
    let work = this.#worked.get(n);
    if (work === undefined) {
      work = this.#work(this.c.kinds[n.kind]!.values[n.name]!.node, true);
      this.#worked.set(n, work);
    }
    return work;
  }
  /** A whole answer: an amount in several currencies becomes one JSON object, currency to amount. */
  answer(n: Node, at: Place, how: How): string {
    if (!isBag(n.ty)) return this.expr(n, at, how);
    if (n.op === "agg" && n.fn === "sum" && n.item !== undefined && !isBag(n.item.ty)) {
      const hoisted = !how.period && !how.pre ? at.aggs?.get(aggKey(n, how.lens)) : undefined;
      if (hoisted) return `${at.a}.${hoisted.col}`;
      const pre = how.pre?.aggs.get(n);
      if (pre?.kind === "grouped") return this.#bagFromPre(n, pre, how.pre?.bucket);
      if (pre === undefined) return this.#bagAgg(n, at, how);
    }
    const v = this.alias();
    const each = this.expr(n, at, { ...how, cur: `${v}.column1` });
    if (this.currencies.length === 0) return this.#blankBag(n, at, how);
    const codes = this.currencies.map((code) => `(${this.bind(code)})`);
    return `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN json_group_object(k, v) FILTER (WHERE v <> 0) END FROM (SELECT ${v}.column1 AS k, ${each} AS v FROM (VALUES ${codes.join(", ")}) ${v} LIMIT -1))`;
  }
  #bagFromPre(
    n: Agg,
    pre: Extract<ReadyAgg, { kind: "grouped" }>,
    bucket: string | undefined,
  ): string {
    const where = pre.split && bucket !== undefined ? ` WHERE m IS ${bucket}` : "";
    const s = together(soFar(pre));
    return `(SELECT CASE WHEN ${filled(pre)} AND ${allFit(s, placesOf(n.ty))} THEN COALESCE(json_group_object(k, ${s}) FILTER (WHERE ${s} <> 0), '{}') END FROM ${pre.cte}${where})`;
  }
  #bagAgg(n: Agg, at: Place, how: How): string {
    const rows = this.#rows(n, at, { ...how, cur: undefined });
    const sum = exactly(summed("v"), placesOf(n.ty));
    return `(${rows.with}SELECT CASE WHEN COUNT(*) = COUNT(v) AND COUNT(*) = COUNT(k) THEN COALESCE(json_group_object(k, v) FILTER (WHERE v <> 0), '{}') END FROM (SELECT k, CASE WHEN COUNT(*) = COUNT(v) THEN ${sum} END AS v FROM (${rows.select}) GROUP BY k))`;
  }
  /** With no currency in use there is no amount yet, but the answer can still be blank. */
  #blankBag(n: Node, at: Place, how: How): string {
    return `(CASE WHEN ${this.expr(n, at, { ...how, cur: "''" })} IS NOT NULL THEN '{}' END)`;
  }
  /** What goes out to a reader: a link as an id rather than a row number. */
  output(n: Node, at: Place, how: How): string {
    const text = this.answer(n, at, how);
    return n.ty.t === "link" ? `(SELECT id FROM avalon_engine_ids WHERE rid = ${text})` : text;
  }
  /** A number at the given count of places, blank when it no longer fits there. */
  #scaled(n: Node, at: Place, how: How, places: number): string {
    const text = this.expr(n, at, how);
    const from = placesOf(n.ty);
    return from === places ? text : exactly(rescaled(text, from, places), places);
  }
  expr(n: Node, at: Place, how: How): string {
    const go = (m: Node) => this.expr(m, at, how);
    const product = fusedProduct(n);
    if (product)
      return productOver(
        go(product.a),
        go(product.b),
        go(product.d),
        product.shift,
        product.places,
      );
    switch (n.op) {
      case "lit":
        return this.bind(typeof n.v === "number" ? whole(n.v, placesOf(n.ty)) : n.v);
      case "today":
        return this.bind(this.today);
      case "now":
        return this.bind(this.now);
      case "me":
        return this.bind(this.who.id);
      case "company": {
        const v = companyDetailValue(this.company, this.today, this.home, n.name);
        return this.bind(typeof v === "number" ? whole(v, placesOf(n.ty)) : v);
      }
      case "stage":
        return `${at.a}.stage`;
      case "currency":
        return this.currency(n.kind, at.a, n.cur);
      case "fact":
        return `${at.a}.${FACTS[n.name]}`;
      case "field": {
        const column = `${at.a}.${this.names.column(n.kind, n.name)}`;
        if (!isNumber(n.ty)) return column;
        return rescaled(column, this.names.places(n.kind, n.name), placesOf(n.ty));
      }
      case "value": {
        const ways = this.#ways(how.lens, n.kind, n.name);
        const last = ways.at(-1);
        if (!last) return "NULL";
        const cases = ways.slice(0, -1).map((way) => {
          const seen = this.through(way.grants!, n.kind, at.a) ?? "1";
          return `WHEN ${seen} THEN ${this.#worth(n, at, how, way.lens)}`;
        });
        const rest = this.#worth(n, at, how, last.lens);
        return cases.length === 0 ? rest : `(CASE ${cases.join(" ")} ELSE ${rest} END)`;
      }
      case "via": {
        if (at.up?.link === n.link && at.up.at.seen === lensKey(how.lens))
          return this.expr(n.x, at.up.at, how);
        const src = this.from(
          n.to,
          (p) => [`${p}.rid = ${at.a}.${this.names.column(at.kind, n.link)}`],
          [{ node: n.x, lens: how.lens }],
          { few: true, filtered: true, usePass: false, baseLens: { live: true, lens: how.lens } },
        );
        return `(${src.with}SELECT ${this.expr(n.x, src.place, how)} ${src.from})`;
      }
      case "this":
        return this.expr(n.x, at.outer!, { lens: how.lens });
      case "group":
        return `${at.group!}.${n.which === "item" ? "v" : n.which === "by" ? "g" : "h"}`;
      case "and":
        return `(${go(n.a)} AND ${go(n.b)})`;
      case "or":
        return `(${go(n.a)} OR ${go(n.b)})`;
      case "not":
        return `(NOT ${go(n.a)})`;
      case "if": {
        const side = (m: Node) =>
          isNumber(n.ty) ? this.#scaled(m, at, how, placesOf(n.ty)) : go(m);
        return `(CASE ${go(n.c)} WHEN 1 THEN ${side(n.a)} WHEN 0 THEN ${side(n.b)} END)`;
      }
      case "round": {
        const unit = 10 ** placesOf(n.a.ty);
        if (unit === 1) return go(n.a);
        return once(
          { v: go(n.a) },
          ({ v }) =>
            `((${v} + CASE WHEN ${v} < 0 THEN -${unit / 2} ELSE ${unit / 2} END) / ${unit})`,
        );
      }
      case "blank":
        return `(${this.answer(n.a, at, { ...how, cur: undefined })} IS NULL)`;
      case "state_of": {
        const book = stateBookOf(this.company?.country);
        if (book === undefined) return "NULL";
        const p = this.alias();
        return once(
          { v: go(n.a) },
          ({ v }) =>
            `(SELECT ${p}.value FROM json_each(${this.bind(JSON.stringify(book.named))}) ${p} WHERE ${p}.key = CASE WHEN ${v} GLOB ${this.bind(book.number)} THEN substr(${v}, 1, 2) WHEN ${v} GLOB '[0-9]*' THEN NULL ELSE ${v} END)`,
        );
      }
      case "days_in": {
        const p = this.alias();
        const without = (v: string) =>
          AROUND_DAYS.reduce((held, one) => `replace(${held}, '${one}', '')`, v);
        return once({ v: `trim(lower(${go(n.a)}))` }, ({ v }) =>
          once(
            { left: without(v!) },
            ({ left }) =>
              `(CASE WHEN length(${left}) BETWEEN 1 AND 3 AND ${left} NOT GLOB '*[^0-9]*' AND EXISTS (SELECT 1 FROM json_each(${this.bind(JSON.stringify(DAYS_SAID))}) ${p} WHERE replace(${p}.value, '#', ${left}) = ${v}) THEN CAST(${left} AS INTEGER) END)`,
          ),
        );
      }
      case "days": {
        const day = (m: Node) => `unixepoch(substr(${go(m)}, 1, 10))`;
        return `((${day(n.b)} - ${day(n.a)}) / 86400)`;
      }
      case "workdays":
        return once({ a: dayNumber(go(n.a)), b: dayNumber(go(n.b)) }, ({ a, b }) => {
          const { holidays } = workWeekOf(this.company);
          const off = this.#counted(holidays, (day) => `${day} BETWEEN ${a} AND ${b}`);
          return `(CASE WHEN ${b} < ${a} THEN 0 ELSE ${this.#passed(b!)} - ${this.#passed(`(${a} - 1)`)}${off} END)`;
        });
      case "add_workdays":
        return this.#afterWorkdays(go(n.a), go(n.b));
      case "workhours":
        return once({ a: go(n.a), b: go(n.b) }, ({ a, b }) => {
          const minutes = `MAX(0, ${this.#openBy(b!)} - ${this.#openBy(a!)})`;
          return `((10 * ${minutes} + 3) / 6)`;
        });
      case "add_workhours":
        return this.#afterWorkhours(go(n.a), go(n.b), placesOf(n.b.ty));
      case "in":
        return `(${go(n.a)} ${n.not ? "NOT IN" : "IN"} (${n.of.map((v) => this.bind(v)).join(", ")}))`;
      case "has": {
        const p = this.alias();
        const one =
          n.b.ty.t === "link"
            ? `(SELECT id FROM avalon_engine_ids WHERE rid = ${go(n.b)})`
            : go(n.b);
        const list = go(n.a);
        const held = `EXISTS (SELECT 1 FROM json_each(COALESCE(${list}, '[]')) ${p} WHERE ${p}.value = ${one})`;
        // Most lists are blank, and reading a list costs far more than seeing that.
        return n.a.op === "field" ? `(${list} IS NOT NULL AND ${held})` : held;
      }
      case "cmp": {
        const some = this.#anyOf(n, at, how);
        if (some !== undefined) return some;
        const places = Math.max(placesOf(n.a.ty), placesOf(n.b.ty));
        const side = (m: Node) => {
          if (n.day) return `substr(${go(m)}, 1, 10)`;
          // Only one side is ever widened, and past 64 bits it is still the larger one.
          return isNumber(m.ty) ? rescaled(go(m), placesOf(m.ty), places) : go(m);
        };
        if (n.day || n.a.ty.t !== "date" || n.b.ty.t !== "date")
          return `(${side(n.a)} ${COMPARE[n.o]} ${side(n.b)})`;
        // A day with no time lasts until it is over, so against a moment only the days count.
        return once({ p: go(n.a), q: go(n.b) }, ({ p, q }) => {
          const days = `substr(${p}, 1, 10) ${COMPARE[n.o]} substr(${q}, 1, 10)`;
          return `(CASE WHEN length(${p}) = 10 OR length(${q}) = 10 THEN ${days} ELSE ${p} ${COMPARE[n.o]} ${q} END)`;
        });
      }
      case "bin":
        return this.#arithmetic(n, at, how);
      case "agg":
        return this.#aggregate(n, at, how);
    }
  }
  /** Weekdays worked up to a day, that day counted, before any holiday is left out. */
  #passed(day: string): string {
    const { worked, by } = workWeekOf(this.company);
    return `(${day} / 7 * ${worked} + CAST(substr('${by.join("")}', ${day} % 7 + 1, 1) AS INTEGER))`;
  }
  /** Takes off how many of these numbers a test lets through; nothing at all where there are none. */
  #counted(of: ReadonlyArray<number>, test: (one: string) => string, sign = "-"): string {
    if (of.length === 0) return "";
    const p = this.alias();
    return ` ${sign} (SELECT COUNT(*) FROM json_each(${this.bind(JSON.stringify(of))}) ${p} WHERE ${test(`${p}.value`)})`;
  }
  /** `workdayAfter` in SQL, step by step: the day, how many are worked by the one looked for, that day. */
  #afterWorkdays(from: string, steps: string): string {
    const { worked, on, holidays, before } = workWeekOf(this.company);
    const by = (day: string) =>
      `${this.#passed(day)}${this.#counted(holidays, (one) => `${one} <= ${day}`)}`;
    const nth = `CASE WHEN n > 0 THEN ${by("t")} + n ELSE ${by("(t - 1)")} + n + 1 END`;
    const at = `nth${this.#counted(before, (one) => `${one} < nth`, "+")} - 1`;
    const day = `(i / ${worked} * 7 + CAST(substr('${on.join("")}', i % ${worked} + 1, 1) AS INTEGER) - ${FROM_1970}) * 86400`;
    const text = `CASE WHEN n = 0 THEN d WHEN nth > 0 AND s BETWEEN ${FIRST_SECOND} AND ${LAST_SECOND} THEN strftime('%Y-%m-%d', s, 'unixepoch') || substr(d, 11) END`;
    const layers = [
      `d, n, nth, ${day} AS s`,
      `d, n, nth, ${at} AS i`,
      `d, n, ${nth} AS nth`,
      `d, n, ${dayNumber("d")} AS t`,
    ];
    const start = `(SELECT ${from} AS d, ${steps} AS n LIMIT -1)`;
    const inner = layers.reduceRight(
      (of, columns, i) =>
        `(SELECT ${columns} FROM ${of}${i === layers.length - 1 ? ` WHERE n BETWEEN -${MOST_STEPS} AND ${MOST_STEPS}` : ""} LIMIT -1)`,
      start,
    );
    return `(SELECT ${text} FROM ${inner})`;
  }
  /** Days worked up to one, that day counted. */
  #workedBy(day: string): string {
    const { holidays } = workWeekOf(this.company);
    return `(${this.#passed(day)}${this.#counted(holidays, (one) => `${one} <= ${day}`)})`;
  }
  /** `openBy` in SQL, of a day `t` and a minute `c` that are columns. */
  #openAt(): string {
    const { opens, open } = workWeekOf(this.company);
    const before = this.#workedBy("(t - 1)");
    return `(${before} * ${open} + (${this.#workedBy("t")} - ${before}) * MIN(MAX(c - ${opens}, 0), ${open}))`;
  }
  #openBy(moment: string): string {
    return `(SELECT ${this.#openAt()} FROM (SELECT ${dayNumber(moment)} AS t, ${minuteIn(moment)} AS c LIMIT -1))`;
  }
  /** `momentAfter` in SQL, step by step. */
  #afterWorkhours(from: string, hours: string, places: number): string {
    const { worked, on, before, opens, open } = workWeekOf(this.company);
    const most = MOST_STEPS * 60;
    const at = `nth${this.#counted(before, (one) => `${one} < nth`, "+")} - 1`;
    const day = `(i / ${worked} * 7 + CAST(substr('${on.join("")}', i % ${worked} + 1, 1) AS INTEGER) - ${FROM_1970}) * 86400`;
    const layers = [
      `d, m, ${day} + (${opens} + x - (nth - 1) * ${open}) * 60 AS s`,
      `d, m, x, nth, ${at} AS i`,
      `d, m, x, CASE WHEN x >= 0 AND m BETWEEN -${most} AND ${most} THEN (CASE WHEN m > 0 THEN x - 1 ELSE x END) / ${open} + 1 END AS nth`,
      `d, m, ${this.#openAt()} + m AS x`,
      `d, m, ${dayNumber("d")} AS t, ${minuteIn("d")} AS c`,
    ];
    const start = `(SELECT ${from} AS d, ${hours} * 60 / ${10 ** places} AS m LIMIT -1)`;
    const inner = layers.reduceRight(
      (of, columns) => `(SELECT ${columns} FROM ${of} LIMIT -1)`,
      start,
    );
    return `(SELECT CASE WHEN m = 0 THEN d WHEN s BETWEEN ${FIRST_SECOND} AND ${LAST_SECOND} THEN strftime('%Y-%m-%dT%H:%M', s, 'unixepoch') END FROM ${inner})`;
  }
  /** A value worked out over one lens: already there on the row, or written out in place. */
  #worth(n: Value, at: Place, how: How, lens: Lens | undefined): string {
    const ready = at.ready.get(key({ name: n.name, lens }));
    if (ready === undefined)
      return this.expr(this.c.kinds[n.kind]!.values[n.name]!.node, at, {
        lens,
        ...(how.cur ? { cur: how.cur } : {}),
      });
    if (!how.cur || !isBag(n.ty)) return `${at.a}.${ready}`;
    return `(CASE WHEN ${at.a}.${ready} IS NOT NULL THEN COALESCE((SELECT value FROM json_each(${at.a}.${ready}) WHERE key = ${how.cur}), 0) END)`;
  }
  #arithmetic(n: Extract<Node, { op: "bin" }>, at: Place, how: How): string {
    if (n.ty.t === "date") {
      const unit = (n.b.ty.t === "num" && n.b.ty.unit) || "days";
      const [seconds, parts] = lowest(UNIT[unit]!, 10 ** placesOf(n.b.ty));
      const by = `(${this.expr(n.b, at, how)} * ${n.o === "-" ? "-" : ""}${seconds} / ${parts})`;
      return `(SELECT CASE WHEN t BETWEEN ${FIRST_SECOND} AND ${LAST_SECOND} THEN strftime(CASE WHEN length(d) > 10 THEN '%Y-%m-%dT%H:%M' ELSE '%Y-%m-%d' END, t, 'unixepoch') END FROM (SELECT d, unixepoch(d) + b AS t FROM (SELECT ${this.expr(n.a, at, how)} AS d, ${by} AS b LIMIT -1) LIMIT -1))`;
    }
    const places = placesOf(n.ty);
    const [a, b] = [this.expr(n.a, at, how), this.expr(n.b, at, how)];
    const [pa, pb] = [placesOf(n.a.ty), placesOf(n.b.ty)];
    if (n.o === "*") return exactly(`${a} * ${b}`, places);
    if (n.o === "/") return divided(a, b, places + pb - pa, places);
    // One side is widened at most, so past 64 bits the other can't bring it back into range.
    return exactly(`${rescaled(a, pa, places)} ${n.o} ${rescaled(b, pb, places)}`, places);
  }
  /** Group key expression for a split field; links to hidden records collapse to NULL. */
  #groupKeyExpr(node: Node, at: Place, lens: Lens | undefined): string {
    const raw = this.expr(node, at, { lens });
    if (node.ty.t !== "link") return node.op === "value" ? `NULLIF(${raw}, '')` : raw;
    if (node.ty.to === ANY) return "NULL";
    const lt = this.alias();
    const visible = this.live(node.ty.to, lt, lens);
    return `(CASE WHEN ${raw} IS NOT NULL AND EXISTS (SELECT 1 FROM ${this.names.table(node.ty.to)} ${lt} WHERE ${lt}.rid = ${raw} AND ${visible}) THEN (SELECT id FROM avalon_engine_ids WHERE rid = ${raw}) END)`;
  }
  /** Date bounds on a plain date field can compare the column directly so its B-tree index is used. */
  #periodBounds(
    on: Node | undefined,
    at: Place,
    lens: Lens | undefined,
    period: Period | undefined,
  ): ReadonlyArray<string | false | undefined> {
    if (!on || !period) return [];
    const { from, before } = period;
    const raw =
      (on.op === "field" || on.op === "fact") && on.ty.t === "date"
        ? this.expr(on, at, { lens })
        : undefined;
    const day = `substr(${this.expr(on, at, { lens })}, 1, 10)`;
    return [
      from !== undefined &&
        (raw && from.length === 10
          ? `${raw} >= ${this.bind(from)}`
          : `${day} >= ${this.bind(from)}`),
      before !== undefined &&
        (raw && before.length === 10
          ? `${raw} < ${this.bind(before)}`
          : `${day} < ${this.bind(before)}`),
    ];
  }
  /**
   * The days `from ... to ...` names, worked out on the row the sum stands on. A plain date is
   * compared as it is stored, so its index can be used for the first day.
   */
  #spanBounds(n: Agg, at: Place, row: Place, lens: Lens | undefined): ReadonlyArray<string> {
    if (!n.on || !n.from || !n.to) return [];
    const on = this.expr(n.on, row, { lens });
    const first = `substr(${this.expr(n.from, at, { lens })}, 1, 10)`;
    const last = `substr(${this.expr(n.to, at, { lens })}, 1, 10)`;
    // A moment on the last day sorts after the day itself and before the day with a "U" behind it.
    if (n.on.op === "field" || n.on.op === "fact")
      return [`${on} >= ${first}`, `${on} < ${last} || 'U'`];
    return [`substr(${on}, 1, 10) >= ${first}`, `substr(${on}, 1, 10) <= ${last}`];
  }
  /**
   * The rows an aggregate reads: `v` the amount, `k` its currency where that matters, `m` its bucket,
   * `d` and `rid` the order `first` and `last` go by, `g` the group of `by`.
   */
  #rows(n: Agg, at: Place | undefined, how: How, split?: Split) {
    const { lens } = how;
    const cur = how.cur && !split ? { cur: how.cur } : {};
    const bucket = typeof split === "object" ? fieldNode(this.c, n.kind, split.field) : undefined;
    const whereParts = n.where ? conjuncts(n.where) : [];
    const isPassed =
      n.link === undefined && this.#passes?.has(`${n.kind}:${lensKey(lens)}`) === true;
    const sifted = n.where && !isPassed ? this.#sifted(n.kind, n.where, { lens }) : undefined;
    const pushedWhere = sifted ? [] : whereParts.filter((part) => isSimple(part));
    const restWhere = sifted
      ? sifted.rest.flatMap(testsOf)
      : whereParts.filter((part) => !isSimple(part));
    const many = n.link === undefined;
    const ordered = isPick(n);
    const period = n.from ? undefined : how.period;
    const bounded = n.from || period?.from !== undefined || period?.before !== undefined;
    const pushOn = Boolean(n.on && isSimple(n.on) && bounded);
    const bounds = (row: Place) => [
      ...this.#spanBounds(n, at ?? NOWHERE, row, lens),
      ...this.#periodBounds(n.on, row, lens, period),
    ];
    const filtered =
      n.link !== undefined ||
      pushedWhere.length + (sifted?.first.length ?? 0) > 0 ||
      pushOn ||
      lens !== undefined;
    const mixed = !!n.item && isBag(n.ty) && !isBag(n.item.ty);
    const readsOn = !pushOn || split === "month" || ordered;
    const up =
      n.link !== undefined && at && !this.c.kinds[n.kind]!.fields[n.link]!.d.many
        ? { link: n.link, at }
        : undefined;
    const src = this.from(
      n.kind,
      (p) => {
        const plain: Place = { ...this.#plain(n.kind, p), outer: at, up };
        return [
          n.link !== undefined && at && this.linksTo(n.kind, n.link, p, `${at.a}.rid`),
          ...pushedWhere.map((part) => this.expr(part, plain, { lens })),
          ...(sifted?.first ?? []).map((part) => this.#holds(part, plain, { lens }, many)),
          ...(pushOn ? bounds(plain) : []),
        ];
      },
      [n.item, ...restWhere, ...(readsOn ? [n.on] : []), n.by, n.alsoBy, bucket].flatMap((node) =>
        node ? [{ node, lens }] : [],
      ),
      {
        // Worked out again for each row it stands on, so nothing is grouped ahead for it.
        few: !many || onItsRow(n).length > 0,
        picked: !many,
        filtered,
        usePass: n.link === undefined,
        passCheck: [
          ...pushedWhere,
          ...(pushOn && n.on ? [n.on] : []),
          ...(mixed ? currencyLink(n.kind, n.item!.ty) : []),
        ],
        baseLens: { live: true, lens },
        up,
        going: many && this.staysFew(n.kind, n.where),
      },
    );
    const row: Place = { ...src.place, outer: at };
    const on = readsOn && n.on ? this.expr(n.on, row, { lens }) : undefined;
    const conditions = joined([
      ...(sifted
        ? sifted.rest.map((part) => this.#holds(part, row, { lens }, many))
        : restWhere.map((part) => this.expr(part, row, { lens }))),
      ordered && `${on} IS NOT NULL`,
      ...(!pushOn ? bounds(row) : []),
    ]);
    const columns = ["1 AS v"];
    if (n.item) {
      const text =
        split && !ordered
          ? this.answer(n.item, row, { lens })
          : this.expr(n.item, row, { lens, ...(ordered ? {} : cur) });
      columns[0] = `${text} AS v`;
    }
    if (mixed && n.item?.ty.t === "money")
      columns.push(`${this.currency(n.kind, row.a, n.item.ty.cur)} AS k`);
    if (ordered) columns.push(`${on} AS d`, `${row.a}.rid AS rid`);
    if (n.alsoBy) columns.push(`${this.expr(n.alsoBy, row, { lens })} AS h`);
    if (n.by) columns.push(`${this.expr(n.by, row, { lens })} AS g`);
    if (split === "month") columns.push(`${on ? `substr(${on}, 1, 7)` : "NULL"} AS m`);
    else if (bucket) columns.push(`${this.#groupKeyExpr(bucket, row, lens)} AS m`);
    const body = `SELECT ${columns.join(", ")} ${src.from} AND ${conditions}`;
    const again = outerRead(at, `${src.with}${body}`);
    const select = again === undefined ? body : `${body} AND ${GO_ON}(${again}.rid)`;
    return { mixed, with: src.with, ctes: src.ctes, select, text: `${src.with}${select}` };
  }
  /** `count(…) > 0` and `count(…) = 0` need only the first record, not how many there are. */
  #anyOf(n: Extract<Node, { op: "cmp" }>, at: Place, how: How): string | undefined {
    const { a: agg, b: none } = n;
    if (agg.op !== "agg" || agg.fn !== "count" || none.op !== "lit" || none.v !== 0)
      return undefined;
    if ((n.o !== ">" && n.o !== "=") || how.period || how.pre) return undefined;
    if (at.aggs?.has(aggKey(agg, how.lens))) return undefined;
    return `${n.o === "=" ? "NOT " : ""}EXISTS (${this.#rows(agg, at, how).text})`;
  }
  #aggregate(n: Agg, at: Place, how: How): string {
    if (!how.period && !how.pre) {
      const hoisted = at.aggs?.get(aggKey(n, how.lens));
      if (hoisted) {
        if (!hoisted.bag || !how.cur) return `${at.a}.${hoisted.col}`;
        return `(CASE WHEN ${at.a}.${hoisted.col} IS NOT NULL THEN COALESCE((SELECT value FROM json_each(${at.a}.${hoisted.col}) WHERE key = ${how.cur}), 0) END)`;
      }
    }
    const pre = how.pre?.aggs.get(n);
    if (pre?.kind === "grouped") {
      const own = pre.split && how.pre?.bucket !== undefined ? `m IS ${how.pre.bucket}` : undefined;
      if (n.fn === "count")
        return `(SELECT COALESCE(SUM(${pre.n}), 0) FROM ${pre.cte} WHERE ${joined([own])})`;
      if (n.fn !== "sum") {
        const fn = n.fn === "earliest" ? "MIN" : "MAX";
        return `(SELECT ${fn}(${pre.s!}) FROM ${pre.cte} WHERE ${joined([own])})`;
      }
      const mine = isBag(n.ty) && how.cur ? ` FILTER (WHERE k = ${how.cur})` : "";
      const { up, low } = soFar(pre);
      const sum = exactly(
        `(COALESCE(SUM(${up})${mine}, 0) * 4294967296 + COALESCE(SUM(${low})${mine}, 0))`,
        placesOf(n.ty),
      );
      return `(SELECT CASE WHEN ${filled(pre, isBag(n.ty))} THEN ${sum} END FROM ${pre.cte} WHERE ${joined([own])})`;
    }
    const rows = pre === undefined ? this.#rows(n, at, how) : undefined;
    const source = rows
      ? `(${rows.text})`
      : `${pre!.cte} WHERE ${joined([how.pre?.bucket !== undefined && `m IS ${how.pre.bucket}`])}`;
    if (n.fn === "count") return `(SELECT COUNT(*) FROM ${source})`;
    if (isPick(n)) {
      const dir = n.fn === "last" ? "DESC" : "ASC";
      const pick = `SELECT v${isBag(n.ty) ? ", k" : ""} FROM ${source} ORDER BY d ${dir}, rid ${dir} LIMIT 1`;
      if (isBag(n.ty) && how.cur)
        return `(SELECT CASE WHEN k = ${how.cur} THEN v WHEN v IS NOT NULL AND k IS NOT NULL THEN 0 END FROM (${pick}))`;
      return `(${pick})`;
    }
    if (n.fn !== "sum") return `(SELECT ${n.fn === "earliest" ? "MIN" : "MAX"}(v) FROM ${source})`;
    if (n.by && n.each) {
      const grp = this.alias();
      const groupPlace: Place = { a: "", kind: "", ready: new Map(), outer: at, group: grp };
      const eachSql = this.expr(n.each, groupPlace, { lens: how.lens });
      const keys = n.alsoBy ? "g, h" : "g";
      const grouped = `SELECT ${keys}, CASE WHEN COUNT(*) = COUNT(v) THEN ${exactly(summed("v"), placesOf(n.item!.ty))} END AS v FROM ${source} GROUP BY ${keys}`;
      return `(SELECT CASE WHEN COUNT(*) = COUNT(e) THEN ${exactly(summed("e"), placesOf(n.ty))} END FROM (SELECT ${eachSql} AS e FROM (${grouped}) ${grp}))`;
    }
    let v = "v";
    if (isBag(n.ty) && how.cur) {
      if (!isBag(n.item!.ty))
        v = `CASE WHEN k = ${how.cur} THEN v WHEN v IS NOT NULL AND k IS NOT NULL THEN 0 END`;
      else if (pre !== undefined)
        v = `CASE WHEN v IS NOT NULL THEN COALESCE((SELECT value FROM json_each(v) WHERE key = ${how.cur}), 0) END`;
    }
    return `(SELECT CASE WHEN COUNT(*) = COUNT(${v}) THEN ${exactly(summed(v), placesOf(n.ty))} END FROM ${source})`;
  }

  /** Pre-aggregates top-level figure aggregates once per kind (and optional bucket/currency). */
  #preAggregate(aggs: ReadonlyArray<Agg>, lens: Lens | undefined, period: Period, split?: Split) {
    const ctes: Array<string> = [];
    const ready = new Map<Agg, ReadyAgg>();
    const buckets: Array<string> = [];
    const groups = new Map<string, Array<Agg>>();
    const how: How = { lens, period };
    for (const agg of aggs) {
      // Only plain sums share one pass; the others need their own rows, picked or grouped later.
      if ((agg.item && isBag(agg.item.ty)) || agg.from || agg.by || isPick(agg)) {
        const name = this.alias();
        ready.set(agg, { kind: "raw", cte: name });
        const rows = this.#rows(agg, undefined, how, split);
        ctes.push(...rows.ctes, `${name} AS MATERIALIZED (${rows.select})`);
        const key = split && this.#bucketOf(agg, split);
        if (key) {
          const dated = agg.from ? undefined : agg.on;
          const src = this.from(
            agg.kind,
            () => [],
            [key, dated].flatMap((node) => (node ? [{ node, lens }] : [])),
            { baseLens: { live: true, lens } },
          );
          const days = joined(this.#periodBounds(dated, src.place, lens, period));
          buckets.push(
            `SELECT DISTINCT m FROM (${src.with}SELECT ${this.#bucket(key, split, src.place, lens)} AS m ${src.from} AND ${days})`,
          );
        }
        continue;
      }
      const curPath = agg.item && isBag(agg.ty) && agg.item.ty.t === "money" ? agg.item.ty.cur : "";
      const onKey = agg.on ? JSON.stringify(agg.on) : "";
      const gKey = `${agg.kind}|${onKey}|${curPath}`;
      let list = groups.get(gKey);
      if (!list) groups.set(gKey, (list = []));
      list.push(agg);
    }

    for (const list of groups.values()) {
      const sample = list[0]!;
      const kind = sample.kind;
      const on = sample.on;
      const key = split && this.#bucketOf(sample, split);
      const curPath = list.find((a) => a.item && isBag(a.ty) && a.item.ty.t === "money")?.item?.ty;
      const byCur = curPath !== undefined && curPath.t === "money";
      const pushOn = Boolean(
        on && isSimple(on) && (period.from !== undefined || period.before !== undefined),
      );
      const src = this.from(
        kind,
        (p) => (pushOn ? this.#periodBounds(on, this.#plain(kind, p), lens, period) : []),
        [
          ...list.flatMap((a) =>
            [a.item, a.where].flatMap((node) => (node ? [{ node, lens }] : [])),
          ),
          ...(on && !pushOn ? [{ node: on, lens }] : []),
          ...(key ? [{ node: key, lens }] : []),
        ],
        {
          filtered: pushOn || lens !== undefined,
          passCheck: [...(pushOn && on ? [on] : []), ...(byCur ? currencyLink(kind, curPath) : [])],
          baseLens: { live: true, lens },
        },
      );
      ctes.push(...src.ctes);
      const groupCols: Array<string> = [];
      const selectCols: Array<string> = [];
      if (split && key) {
        selectCols.push(`${this.#bucket(key, split, src.place, lens)} AS m`);
        groupCols.push("m");
      }
      if (byCur) {
        selectCols.push(`${this.currency(kind, src.place.a, curPath.cur)} AS k`);
        groupCols.push("k");
      }
      const cte = this.alias();
      for (const agg of list) {
        const cond = agg.where ? this.expr(agg.where, src.place, { lens }) : undefined;
        const flt = cond ? ` FILTER (WHERE ${cond})` : "";
        const n = this.alias();
        if (agg.fn === "count") {
          selectCols.push(`COUNT(*)${flt} AS ${n}`);
          ready.set(agg, { kind: "grouped", cte, n, byCur, split: key !== undefined });
        } else if (agg.fn !== "sum") {
          const s = this.alias();
          const fn = agg.fn === "earliest" ? "MIN" : "MAX";
          selectCols.push(
            `COUNT(*)${flt} AS ${n}`,
            `${fn}(${this.expr(agg.item!, src.place, { lens })})${flt} AS ${s}`,
          );
          ready.set(agg, { kind: "grouped", cte, n, s, byCur, split: key !== undefined });
        } else {
          const f = this.alias();
          const s = this.alias();
          const low = this.alias();
          const item = this.expr(agg.item!, src.place, { lens });
          selectCols.push(
            `COUNT(*)${flt} AS ${n}`,
            `COUNT(${item})${flt} AS ${f}`,
            `${halves(item, flt).up} AS ${s}`,
            `${halves(item, flt).low} AS ${low}`,
          );
          ready.set(agg, { kind: "grouped", cte, n, f, s, low, byCur, split: key !== undefined });
        }
      }
      const within = joined(!pushOn ? this.#periodBounds(on, src.place, lens, period) : []);
      const groupBy = groupCols.length > 0 ? ` GROUP BY ${groupCols.join(", ")}` : "";
      ctes.push(
        `${cte} AS MATERIALIZED (SELECT ${selectCols.join(", ")} ${src.from} AND ${within}${groupBy})`,
      );
      if (key) buckets.push(`SELECT DISTINCT m FROM ${cte}`);
    }
    return { ctes, ready, buckets };
  }
  /** The formula a figure's sum is split by: its own date, or the field of that name on its kind. */
  #bucketOf(n: Agg, split: Split): Node | undefined {
    return split === "month" ? n.on : fieldNode(this.c, n.kind, split.field);
  }
  #bucket(key: Node, split: Split, at: Place, lens: Lens | undefined): string {
    return split === "month"
      ? `substr(${this.expr(key, at, { lens })}, 1, 7)`
      : this.#groupKeyExpr(key, at, lens);
  }

  /** Undefined when some of what the figure reads is closed to this asker. */
  figure(n: Node, period: Period): Statement | undefined {
    const have = this.lensFor(n, "");
    if (!have) return undefined;
    const aggs = topAggs(n) as ReadonlyArray<Agg>;
    if (aggs.length > 1) {
      const { ctes, ready } = this.#preAggregate(aggs, have.lens, period);
      const withClause = ctes.length > 0 ? `WITH ${ctes.join(", ")} ` : "";
      return this.done(
        `${withClause}SELECT ${this.answer(n, NOWHERE, { lens: have.lens, period, pre: { aggs: ready } })} AS v`,
      );
    }
    return this.done(`SELECT ${this.answer(n, NOWHERE, { lens: have.lens, period })} AS v`);
  }
  /** One row for each month with a dated record the asker can open, and one for those with no date. */
  months(n: Node, period: Period): Statement | undefined {
    const have = this.lensFor(n, "");
    return have && this.#parts(n, have.lens, period, "month");
  }
  /** One row for each value of `field` on visible records, plus NULL when any record has none. */
  byField(n: Node, field: string, period: Period): Statement | undefined {
    const have = this.#lensForSplit(n, field);
    return have && this.#parts(n, have.lens, period, { field });
  }
  #parts(n: Node, lens: Lens | undefined, period: Period, split: Split): Statement | undefined {
    const aggs = topAggs(n) as ReadonlyArray<Agg>;
    const { ctes, ready, buckets } = this.#preAggregate(aggs, lens, period, split);
    if (buckets.length === 0) return undefined;
    // The records with no value have a part too, except that a period leaves out those with no date.
    if (split !== "month" || (period.from === undefined && period.before === undefined))
      buckets.push("SELECT NULL");
    const b = this.alias();
    const text = this.answer(n, NOWHERE, {
      lens,
      period,
      pre: { bucket: `${b}.m`, aggs: ready },
    });
    return this.done(
      `WITH ${ctes.join(", ")}, buckets AS MATERIALIZED (${buckets.join(" UNION ")}) SELECT ${b}.m AS m, ${text} AS v FROM buckets ${b} ORDER BY 1`,
    );
  }

  /**
   * What makes a record of a kind one of those a figure counts, or one part of it: the tests its own
   * sums make, as far as this asker sees it, so its list holds just the records the number does. One
   * that adds nothing to a sum is left out.
   */
  behind(asked: Behind, kind: string) {
    const { node } = this.c.figures[asked.figure]!;
    const { currency, part } = asked;
    const split: Split | undefined = part && (part.by === "month" ? "month" : { field: part.by });
    const have =
      typeof split === "object" ? this.#lensForSplit(node, split.field) : this.lensFor(node, "");
    if (!have) return undefined;
    const { lens } = have;
    const sums = (topAggs(node) as ReadonlyArray<Agg>).filter((one) => one.kind === kind);
    const keyOf = (n: Agg) => split && this.#bucketOf(n, split);
    const adds = (item: Node, at: Place): string => {
      const text = this.answer(item, at, { lens });
      if (isBag(item.ty))
        return currency === undefined
          ? `${text} <> '{}'`
          : `(SELECT value FROM json_each(${text}) WHERE key = ${this.bind(currency)}) <> 0`;
      const isIts =
        currency !== undefined &&
        item.ty.t === "money" &&
        `${this.currency(kind, at.a, item.ty.cur)} = ${this.bind(currency)}`;
      return joined([`${text} <> 0`, isIts]);
    };
    return {
      grants: lens?.only.get(Sight.topKind(this.c, kind)),
      needs: sums.flatMap((n) =>
        [n.where, n.on, n.item, keyOf(n)].flatMap((one) => (one ? [{ node: one, lens }] : [])),
      ),
      holds: (at: Place): string => {
        const ways = sums.map((n) => {
          const key = keyOf(n);
          return joined([
            n.where && this.expr(n.where, at, { lens }),
            ...this.#spanBounds(n, NOWHERE, at, lens),
            ...this.#periodBounds(n.on, at, lens, n.from ? undefined : asked),
            n.item && adds(n.item, at),
            key &&
              `${this.#bucket(key, split!, at, lens)} IS ${part!.key === null ? "NULL" : this.bind(part!.key)}`,
          ]);
        });
        return `COALESCE((${ways.map((one) => `(${one})`).join(" OR ")}), 0)`;
      },
    };
  }

  node(kind: string, name: string): Node {
    const k = this.c.kinds[kind]!;
    if (name === "stage") return { op: "stage", kind, ty: { t: "choice", of: k.stages } };
    const fact = k.facts?.[name];
    if (fact) return fact;
    const value = k.values[name];
    if (value) return { op: "value", kind, name, ty: value.node.ty };
    return { op: "field", kind, name, ty: k.fields[name]!.ty };
  }
  /** A column this asker may be given, and on which records. */
  column(kind: string, name: string): Col | undefined {
    const k = this.c.kinds[kind]!;
    const known =
      k.fields[name] ||
      k.values[name] ||
      k.facts?.[name] ||
      (name === "stage" && k.stages.length > 0);
    if (!known || !isListed(this.c, kind, name)) return undefined;
    const node = this.node(kind, name);
    if (this.who.owner) return { node, grants: [], lens: undefined, all: true };
    const grants = Sight.givers(this.c, this.who, kind, name);
    if (grants.length === 0) return undefined;
    return { node, grants, lens: SHOWN, all: this.showsAll(Sight.topKind(this.c, kind), grants) };
  }
  /** What these come in order by: what was asked for, or how the list itself comes. "shut" when that isn't theirs to ask for. */
  order(kind: string, def: CList | undefined, asked: ListAsk["sort"]): Order | "shut" | undefined {
    const usual = asked ?? (def && usualOrder(this.c, this.who, def));
    if (usual === undefined) return undefined;
    if (usual === "newest step") {
      const col = this.column(kind, "stage");
      return col && { col, down: true, at: (place: Place) => this.#lastStep(col, place) };
    }
    const col = this.column(kind, usual.name);
    if (!col) return asked === undefined ? undefined : "shut";
    return { col, down: usual.down === true, at: (place: Place) => this.given(col, place) };
  }
  /** The last step of a record its history shows this asker. */
  #lastStep(stage: Col, at: Place): string {
    const open = this.open(stage, at);
    const theirs = this.who.owner
      ? ""
      : ` AND (step.owner_only = 0 OR step.by_id = ${this.bind(this.who.id)})`;
    const last = `(SELECT step.seq FROM avalon_engine_changes step WHERE step.rid = ${at.a}.rid AND step.op IN ('add', 'move')${theirs} ORDER BY step.seq DESC LIMIT 1)`;
    return open === undefined ? last : `(CASE WHEN ${open} THEN ${last} END)`;
  }
  #needs(cols: ReadonlyArray<Col | undefined>) {
    return cols.flatMap((col) => (col ? [{ node: col.node, lens: col.lens }] : []));
  }
  given(col: Col, at: Place): string {
    const text = this.output(col.node, at, { lens: col.lens });
    const open = this.open(col, at);
    return open === undefined ? text : `(CASE WHEN ${open} THEN ${text} END)`;
  }
  /** Whether a row's cell is open at all; undefined when it is on every row the asker can see. */
  open(col: Col, at: Place): string | undefined {
    return col.all ? undefined : this.through(col.grants, at.kind, at.a);
  }
  /** Records as this asker may see them. For column n, `g<n>` says if it is open and `k<n>` its currency. */
  records(
    kind: string,
    pick: { readonly rids: ReadonlyArray<number> } | { readonly ids: ReadonlyArray<string> },
    only?: ReadonlyArray<string>,
  ) {
    const k = this.c.kinds[kind]!;
    const names = [
      ...(k.stages.length > 0 ? ["stage"] : []),
      ...Object.keys(k.fields),
      ...Object.keys(k.values),
      ...Object.keys(k.facts),
    ].filter((name) => only === undefined || only.includes(name));
    const cols = names.flatMap((name) => {
      const col = this.column(kind, name);
      return col ? [{ name, col }] : [];
    });
    const src = this.from(
      kind,
      (a) => [
        "rids" in pick
          ? `${a}.rid IN (SELECT value FROM json_each(${this.bind(JSON.stringify(pick.rids))}))`
          : `${a}.rid IN (SELECT rid FROM avalon_engine_ids WHERE kind = ${this.bind(this.names.kind(kind))} AND id IN (SELECT value FROM json_each(${this.bind(JSON.stringify(pick.ids))})))`,
      ],
      this.#needs(cols.map((one) => one.col)),
      {
        picked: ("rids" in pick ? pick.rids : pick.ids).length <= A_FEW,
        filtered: true,
        usePass: false,
        baseLens: { live: true, lens: this.#mine },
      },
    );
    const a = src.place.a;
    const grants = this.who.owner ? [] : Sight.grantsOf(this.c, this.who, kind);
    const parts = [
      `${a}.rid AS rid`,
      `(SELECT id FROM avalon_engine_ids WHERE rid = ${a}.rid) AS id`,
      `${a}.rev AS rev`,
      `${a}.cur AS cur`,
      ...(this.who.owner
        ? []
        : [`(${a}.rev = 1 AND ${a}.added_by = ${this.bind(this.who.id)}) AS as_added`]),
      ...grants.map((grant, at) => `${this.through([grant], kind, a) ?? "1"} AS r${at}`),
      ...k.closings.flatMap(({ rule }, at) => {
        const have = this.lensFor(rule.node, kind);
        if (!have) return [];
        const seen = have.lens && this.through(this.#grantsIn(have.lens, kind), kind, a);
        const isShut = `COALESCE(NOT ${this.expr(rule.node, src.place, have)}, 0)`;
        return [`${joined([seen, isShut])} AS x${at}`];
      }),
    ];
    for (const [at, { col }] of cols.entries()) {
      parts.push(`${this.given(col, src.place)} AS c${at}`);
      const open = this.open(col, src.place);
      if (open !== undefined) parts.push(`${open} AS g${at}`);
      const ty = col.node.ty;
      if (ty.t === "money" && ty.cur.length > 1 && ty.cur.startsWith("@"))
        parts.push(`${this.currency(kind, a, ty.cur)} AS k${at}`);
    }
    const columns: ReadonlyArray<Column> = cols.map(({ name, col }, at) => ({
      name,
      ty: col.node.ty,
      at,
    }));
    return { ...this.done(`${src.with}SELECT ${parts.join(", ")} ${src.from}`), columns, grants };
  }

  /** Whether who sees a record of a kind has to be asked of each: an owner sees them all. */
  asksSight(kind: string): boolean {
    if (this.#mine === undefined) return false;
    return this.through(this.#grantsIn(this.#mine, kind), kind, "x", true) !== undefined;
  }
  /**
   * Materializes `valueNames` and `fieldNames` once for every live record of `kind` visible under
   * this asker's default sight, so repeated reads in the same read-only transaction reuse them.
   * With no values it still says which records those are.
   */
  materialize(
    kind: string,
    valueNames: ReadonlyArray<string>,
    fieldNames: ReadonlyArray<string>,
    tempTable: string,
    going = false,
  ):
    | { readonly statement: Statement; readonly fill: Statement; readonly pass: PreparedPass }
    | undefined {
    const k = this.c.kinds[kind];
    if (!k) return undefined;
    const lens = this.#mine;
    const readable = valueNames.filter(
      (name) => k.values[name] !== undefined && Sight.canHave(this.c, this.who, kind, name),
    );
    if (readable.length === 0 && !this.asksSight(kind)) return undefined;
    const needs = readable.map((name) => ({ node: this.node(kind, name), lens }));
    const steps = going
      ? `stage IN (${this.#going(kind)
          .map((stage) => this.bind(stage))
          .join(", ")})`
      : undefined;
    const src = this.from(kind, (a) => [steps && `${a}.${steps}`], needs, {
      // Whoever sees only some records needs only those records' own sums.
      filtered: lens !== undefined,
      usePass: false,
      baseLens: { live: true, lens },
    });
    const a = src.place.a;
    const keptFields = fieldNames.filter((name) => k.fields[name] !== undefined);
    const baseCols = [
      "rid",
      "stage",
      "cur",
      ...keptFields.map((name) => this.names.column(kind, name)),
    ];
    const wantedKeys = new Set(
      readable.flatMap((name) =>
        this.#ways(lens, kind, name).map((way) => key({ name, lens: way.lens })),
      ),
    );
    const ready = new Map<string, string>();
    const valueCols: Array<string> = [];
    for (const [wantKey, col] of src.place.ready) {
      if (!wantedKeys.has(wantKey)) continue;
      const out = `v_${ready.size}`;
      valueCols.push(`${a}.${col} AS ${out}`);
      ready.set(wantKey, out);
    }
    const select = `SELECT ${[...baseCols.map((col) => `${a}.${col}`), ...valueCols].join(", ")} ${src.from}`;
    const rows = this.done(`${src.with}${select}`);
    return {
      statement: { ...rows, text: `CREATE TEMP TABLE ${tempTable} AS ${rows.text}` },
      fill: { ...rows, text: `INSERT INTO temp.${tempTable} ${rows.text}` },
      pass: {
        table: `temp.${tempTable}`,
        kind,
        lensId: lensKey(lens),
        fields: new Set(keptFields),
        ready,
      },
    };
  }

  /** Undefined when a name in the ask isn't this asker's to use. */
  list(
    ask: ListAsk,
    after: After | undefined,
    size: number,
    people?: ReadonlyArray<Called>,
    /** What `matched` said for each of the others who read the answer. */
    others: ReadonlyArray<Statement> = [],
  ) {
    const { kind } = ask;
    const def =
      ask.list === undefined
        ? undefined
        : this.c.lists.find((l) => l.id === ask.list && l.kind === kind);
    if (ask.list !== undefined && !def) return undefined;
    const listed = def && this.listed(def);
    if (def && !listed) return undefined;
    const col = (name: string) => this.column(kind, name);
    const ordered = this.order(kind, def, ask.sort);
    if (ordered === "shut") return undefined;
    const sort = size === 0 ? undefined : ordered;
    const group = ask.group === undefined ? undefined : col(ask.group);
    const total = def?.total === undefined ? undefined : col(def.total);
    const filters = (ask.filters ?? []).map((filter) => ({ filter, col: col(filter.name) }));
    if (ask.group !== undefined && !group) return undefined;
    if (filters.some((f) => !f.col)) return undefined;
    const linked = ask.linked && this.c.kinds[kind]!.fields[ask.linked.field]?.ty;
    const link = ask.linked && col(ask.linked.field);
    const to = linked?.t === "link" || linked?.t === "links" ? linked.to : undefined;
    if (ask.linked && (to === undefined || !link)) return undefined;
    const from = ask.linked && to === ANY ? kindOfId(ask.linked.to) : to;
    if (from !== undefined && !this.c.kinds[from]) return undefined;
    const whereParts = def?.where && listed ? conjuncts(def.where) : [];
    const canPushWhere = listed !== undefined && listed.grants === undefined;
    const canPushFilter = (col: Col) =>
      col.all && isSimple(col.node) && col.node.ty.t !== "link" && !LISTS.has(col.node.ty.t);
    const pushedFilters = filters.filter((f) => canPushFilter(f.col!));
    const restFilters = filters.filter((f) => !canPushFilter(f.col!));
    const usePass =
      !ask.linked &&
      !ask.search?.trim() &&
      (this.who.owner ||
        (!listed?.grants &&
          [sort?.col, group, total, ...filters.map((f) => f.col)].every((c) => !c || c.all)));
    // Values already worked out for this page are read as they are; else the condition is opened up.
    const isPassed = usePass && this.#passes?.has(`${kind}:${lensKey(this.#mine)}`) === true;
    const whereHow = { lens: listed?.lens };
    const sifted =
      def?.where && canPushWhere && !isPassed ? this.#sifted(kind, def.where, whereHow) : undefined;
    const pushedWhere = canPushWhere && !sifted ? whereParts.filter((part) => isSimple(part)) : [];
    const restWhere = sifted
      ? sifted.rest.flatMap(testsOf)
      : whereParts.filter((part) => !pushedWhere.includes(part));
    const filtered =
      Boolean(ask.linked) ||
      Boolean(ask.search?.trim()) ||
      pushedWhere.length + (sifted?.first.length ?? 0) > 0 ||
      pushedFilters.length > 0 ||
      this.#mine !== undefined;
    const passCheck = [
      ...pushedWhere,
      ...pushedFilters.map((f) => f.col!.node),
      ...filters.flatMap((f) => currencyLink(kind, f.col!.node.ty)),
      ...(total ? currencyLink(kind, total.node.ty) : []),
    ];
    const src = this.from(
      kind,
      (a) => {
        const plain = this.#plain(kind, a);
        return [
          ask.linked &&
            from !== undefined &&
            this.linksTo(
              kind,
              ask.linked.field,
              a,
              `(SELECT rid FROM avalon_engine_ids WHERE id = ${this.bind(ask.linked.to)} AND kind = ${this.bind(this.names.kind(from))})`,
            ),
          link && this.open(link, plain),
          ...this.searched(kind, a, ask.search, people),
          ...pushedWhere.map((part) => this.expr(part, plain, whereHow)),
          ...(sifted?.first ?? []).map((part) => this.#holds(part, plain, whereHow, !ask.linked)),
          ...pushedFilters.map((f) => this.#filter(f.filter, f.col!, plain)),
        ];
      },
      [
        ...restWhere.map((node) => ({ node, lens: listed!.lens })),
        ...this.#needs([sort?.col, group, total, ...restFilters.map((f) => f.col)]),
      ],
      {
        picked: ask.linked !== undefined,
        filtered,
        usePass,
        passCheck,
        baseLens: { live: true, lens: this.#mine },
        going: canPushWhere && !ask.linked && this.staysFew(kind, def?.where),
      },
    );
    const at = src.place;
    const conditions = joined([
      listed?.grants && this.through(listed.grants, kind, at.a),
      ...(sifted
        ? sifted.rest.map((part) => this.#holds(part, at, whereHow, !ask.linked))
        : restWhere.map((part) => `COALESCE(${this.expr(part, at, whereHow)}, 0)`)),
      ...restFilters.map((f) => this.#filter(f.filter, f.col!, at)),
    ]);
    const rows = (columns: ReadonlyArray<string>) =>
      `SELECT ${columns.join(", ")} ${src.from} AND ${conditions}`;
    const down = ordered?.down === true;
    const ty = total?.node.ty;
    const path = ty?.t === "money" ? ty.cur : "home";
    const found = rows([
      `${at.a}.rid AS rid`,
      `${sort ? sort.at(at) : "NULL"} AS s`,
      `${group ? this.given(group, at) : "NULL"} AS g`,
      `${total ? this.given(total, at) : "0"} AS v`,
      `${path !== "home" && path !== "each" ? this.currency(kind, at.a, path) : "NULL"} AS k`,
      `${(total && this.open(total, at)) ?? "1"} AS o`,
    ]);
    const order = `ORDER BY s IS NULL, s ${down ? "DESC" : "ASC"}, rid`;
    const page = `SELECT rid, s FROM matches WHERE ${this.after(after, down)} ${order} LIMIT ${this.bind(size === 0 ? 0 : size + 1)}`;
    const matches =
      others.length === 0
        ? [`matches AS MATERIALIZED (${found})`]
        : [`mine AS MATERIALIZED (${found})`, `matches AS MATERIALIZED ({others})`];
    const withMatches = [...src.ctes, ...matches].join(", ");
    const written = `WITH ${withMatches} SELECT row_number() OVER (${order}) AS place, rid, s, NULL AS g, NULL AS k, NULL AS n, NULL AS filled, NULL AS open, NULL AS v FROM (${page}) UNION ALL ${counted(path)}`;
    return {
      /** Every match and what it is ordered by, for an answer others read too. */
      matched: () =>
        this.done(`WITH ${[...src.ctes, `mine AS (${found})`].join(", ")} SELECT rid, s FROM mine`),
      // One statement, so what every match needs is worked out once: a page's rows have a place.
      asked: this.done(
        // Theirs names its own layers, so it goes in once this one's columns are written out.
        others.length === 0
          ? written
          : this.#carried(written).replace("{others}", () => this.#shared(others)),
      ),
      group: group?.node.ty,
      total: total && { ty: total.node.ty },
    };
  }
  /**
   * The matches everyone has. Ordered by what isn't the same for all of them, a record would tell
   * what it is for one, so it counts as blank there, as it is on the answer itself.
   */
  #shared(others: ReadonlyArray<Statement>): string {
    const arms = others.map(({ text, values }) => {
      const at = values.map((value) => this.#bound.get(value) ?? this.#keep(value));
      return `SELECT rid, s FROM (${text.replace(/\?(\d+)/g, (_, n: string) => at[Number(n) - 1]!)})`;
    });
    const all = 1 + others.length;
    return `SELECT rid, CASE WHEN COUNT(s) = ${all} AND MIN(s) = MAX(s) THEN MIN(s) END AS s, NULL AS g, 0 AS v, NULL AS k, 1 AS o FROM (SELECT rid, s FROM mine UNION ALL ${arms.join(" UNION ALL ")}) GROUP BY rid HAVING COUNT(*) = ${all}`;
  }
  /** What a list's test stands on for this asker, and the grants that open its records to it. */
  listed(def: CList): Way | undefined {
    if (!Sight.listOpen(this.c, this.who, def)) return undefined;
    const have =
      def.where && this.#lensOf(this.who.owner ? undefined : Sight.listLens(this.c, this.who, def));
    const top = Sight.topKind(this.c, def.kind);
    return { grants: have?.lens?.only.get(top), lens: have?.lens };
  }
  // Blanks come last whichever way it goes, as the in-memory reader sorts them: a task with no day
  // never stands above one that is late.
  after(after: After | undefined, down: boolean): string {
    if (!after) return "1";
    const rid = this.bind(after.rid);
    if (after.v === null) return `(s IS NULL AND rid > ${rid})`;
    const v = this.bind(typeof after.v === "bigint" ? Number(after.v) : after.v);
    return `(s ${down ? "<" : ">"} ${v} OR s IS NULL OR (s = ${v} AND rid > ${rid}))`;
  }
  #filter(filter: NonNullable<ListAsk["filters"]>[number], col: Col, at: Place): string {
    const text = this.given(col, at);
    const open = this.open(col, at);
    if (!("is" in filter)) {
      const day = `substr(${text}, 1, 10)`;
      return joined([
        `${text} IS NOT NULL`,
        filter.from !== undefined && `${day} >= ${this.bind(filter.from)}`,
        filter.before !== undefined && `${day} < ${this.bind(filter.before)}`,
      ]);
    }
    const plain = filter.is.flatMap((v) =>
      typeof v === "number"
        ? [this.bind(whole(v, placesOf(col.node.ty)))]
        : typeof v === "string"
          ? [this.bind(v)]
          : typeof v === "boolean"
            ? [v ? "1" : "0"]
            : [],
    );
    const ways = filter.is.includes(null) ? [`${text} IS NULL`] : [];
    const ty = col.node.ty;
    if (ty.t === "money" && ty.cur.startsWith("@")) {
      for (const want of filter.is) {
        if (!want || typeof want !== "object" || Array.isArray(want)) continue;
        for (const [code, minor] of Object.entries(want))
          ways.push(
            joined([
              `${this.currency(at.kind, at.a, ty.cur)} = ${this.bind(code)}`,
              `${text} = ${this.bind(whole(minor, placesOf(ty)))}`,
            ]),
          );
      }
    }
    if (plain.length > 0)
      ways.push(
        LISTS.has(col.node.ty.t)
          ? `EXISTS (SELECT 1 FROM json_each(COALESCE(${text}, '[]')) WHERE value IN (${plain.join(", ")}))`
          : `COALESCE(${text} IN (${plain.join(", ")}), 0)`,
      );
    return ways.length === 0 ? "0" : joined([`(${ways.join(" OR ")})`, open]);
  }
  /**
   * Every word must begin a word in some text field the asker may read on that record, or in the
   * name of a person or a record it is called by.
   */
  searched(
    kind: string,
    a: string,
    search: string | undefined,
    people: ReadonlyArray<Called> = [],
    above: ReadonlyArray<string> = [],
  ): ReadonlyArray<string> {
    const words = (search ?? "").normalize("NFC").match(/[\p{L}\p{N}\p{M}\p{Co}]+/gu) ?? [];
    if (words.length === 0) return search?.trim() ? ["0"] : [];
    const fields = Object.values(this.c.kinds[kind]!.fields)
      .filter((f) => f.ty.t === "text" || f.ty.t === "texts")
      .flatMap((f) => {
        const have = this.column(kind, f.name);
        if (!have) return [];
        return [
          {
            number: this.names.field(kind, f.name),
            gate: this.open(have, this.#plain(kind, a)),
            phone: f.d.as === "phone" ? `${a}.${this.names.column(kind, f.name)}` : undefined,
          },
        ];
      });
    const called = this.#calledBy(kind, a, people, [...above, kind]);
    if (fields.length === 0 && called.length === 0) return ["0"];
    const digits = phoneTyped(search ?? "");
    const rings =
      digits === undefined
        ? []
        : fields.flatMap(({ phone, gate }) =>
            phone === undefined ? [] : [`(${joined([ringsIn(phone, this.bind(digits)), gate])})`],
          );
    const alwaysOpen: Array<number> = [];
    const byGate = new Map<string, Array<number>>();
    for (const { number, gate } of fields) {
      if (gate === undefined) alwaysOpen.push(number);
      else {
        let nums = byGate.get(gate);
        if (!nums) byGate.set(gate, (nums = []));
        nums.push(number);
      }
    }
    const allFieldNumbers = fields.map((f) => f.number);
    const written = (word: string) => {
      const boundWord = this.bind(`"${word}"*`);
      const boundKind = this.bind(this.names.kind(kind));
      const ftsIn = (nums: ReadonlyArray<number>) => {
        const w = this.alias();
        const filter =
          nums.length === 1
            ? `${w}.field = ${this.bind(nums[0]!)}`
            : `${w}.field IN (${nums.map((n) => this.bind(n)).join(", ")})`;
        return `${a}.rid IN (SELECT ${w}.rid FROM avalon_engine_words f JOIN avalon_engine_words_of ${w} ON ${w}.word_id = f.rowid WHERE avalon_engine_words MATCH ${boundWord} AND ${w}.kind = ${boundKind} AND ${filter})`;
      };
      if (byGate.size === 0) return ftsIn(alwaysOpen);
      const only = [...byGate.entries()][0];
      if (alwaysOpen.length === 0 && byGate.size === 1 && only !== undefined) {
        const [gate, nums] = only;
        return `(${ftsIn(nums)} AND COALESCE(${gate}, 0))`;
      }
      // Keep FTS5 uncorrelated so SQLite runs MATCH once per word/gate instead of once per row.
      const branches: Array<string> = [];
      if (alwaysOpen.length > 0) branches.push(ftsIn(alwaysOpen));
      for (const [gate, nums] of byGate) {
        branches.push(`(COALESCE(${gate}, 0) AND ${ftsIn(nums)})`);
      }
      return `(${ftsIn(allFieldNumbers)} AND (${branches.join(" OR ")}))`;
    };
    const worded = words.map((word) => {
      const ways = [
        ...(fields.length === 0 ? [] : [written(word)]),
        ...called.map((named) => named(word)),
      ];
      return ways.length === 1 ? ways[0]! : `(${ways.join(" OR ")})`;
    });
    return rings.length === 0 ? worded : [`((${joined(worded)}) OR ${rings.join(" OR ")})`];
  }
  /** For each person or record this kind is called by, how a word is looked for in that one's name. */
  #calledBy(
    kind: string,
    a: string,
    people: ReadonlyArray<Called>,
    above: ReadonlyArray<string>,
  ): ReadonlyArray<(word: string) => string> {
    return titleFields(this.c.kinds[kind]!).flatMap((name) => {
      const ty = this.c.kinds[kind]!.fields[name]?.ty;
      const col = ty && this.column(kind, name);
      if (!col) return [];
      const at = this.#plain(kind, a);
      const gate = this.open(col, at);
      const held = `${a}.${this.names.column(kind, name)}`;
      if (ty.t === "person")
        return [
          (word: string) => {
            const ids = people.filter(
              (one) =>
                matchedWordsForPerson({ ...one, handle: "" }, [normalizeSearch(word)]).length > 0,
            );
            const list = this.bind(JSON.stringify(ids.map(({ id }) => id)));
            return `(${joined([`COALESCE(${held} IN (SELECT value FROM json_each(${list})), 0)`, gate])})`;
          },
        ];
      if (ty.t !== "link" || ty.to === ANY || above.includes(ty.to)) return [];
      return [
        (word: string) => {
          const l = this.alias();
          const those = joined([
            this.live(ty.to, l, this.who.owner ? undefined : SHOWN, true),
            ...this.searched(ty.to, l, word, people, above),
          ]);
          return `(${joined([`COALESCE(${held} IN (SELECT ${l}.rid FROM ${this.names.table(ty.to)} ${l} WHERE ${those}), 0)`, gate])})`;
        },
      ];
    });
  }
}

/** A stored or worked-out answer as the engine holds it: decimals, lists and bags of currencies. */
export const fromSql = (ty: T | undefined, v: unknown): Raw => {
  if (v === null || v === undefined) return null;
  if (ty?.t === "bool") return v === 1;
  const unit = ty === undefined ? 1 : 10 ** placesOf(ty);
  if (typeof v === "number") return v / unit;
  if (typeof v !== "string" || ty === undefined) return v as Raw;
  if (isBag(ty))
    return Object.fromEntries(
      Object.entries(JSON.parse(v) as Record<string, number>).map(([code, n]) => [code, n / unit]),
    );
  return LISTS.has(ty.t) ? (JSON.parse(v) as Raw) : v;
};
