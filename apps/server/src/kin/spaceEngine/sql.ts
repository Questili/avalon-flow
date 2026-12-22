import { KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";

import { companyDetailValue, type CompanyDetails } from "./companyDetails.ts";
import { DECIMALS, placesOf } from "./reader.ts";
import { kindOfId, topAggs } from "./engine.ts";
import { ANY, fieldNode, type C, type CGrant, type CList, type Node, type T } from "./lang.ts";
import * as Sight from "./sight.ts";
import type { ListAsk, Raw, Who } from "./types.ts";

/**
 * Writes SQL from the same typed tree the in-memory reader walks. Tables and columns are named by
 * number, and every word or number from a definition or a person is bound, never joined into the
 * text. Numbers are whole at a fixed count of decimal places, so every step stays exact.
 */
export type Bound = string | number | bigint | null;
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

type Agg = Extract<Node, { op: "agg" }>;
type Value = Extract<Node, { op: "value" }>;
type Period = { readonly from?: string; readonly before?: string };
type Grants = ReadonlyArray<CGrant>;
/**
 * What a formula is worked out over. Absent, everything. Else the records this person may open, seen
 * through these grants for each kind; `named` is over all of those, for a value a role's card names.
 */
type Lens = { readonly id: string; readonly only: Sight.Lens; readonly named?: true };
type How = {
  readonly lens?: Lens | undefined;
  /** The one currency being worked out, as SQL, while an amount in several is taken apart. */
  readonly cur?: string;
  readonly period?: Period;
  /** Sums already split by month: the month being asked for, as SQL, and the sums. */
  readonly month?: { readonly is: string; readonly sums: ReadonlyMap<Agg, string> };
};
/** Where a formula stands: a row, its kind, and the values already worked out on that row. */
type Place = {
  readonly a: string;
  readonly kind: string;
  readonly ready: ReadonlyMap<string, string>;
};
type Want = { readonly name: string; readonly lens: Lens | undefined };
/** One way to be given a value: on records seen through `grants`, worked out over `lens`. */
type Way = { readonly grants: Grants | undefined; readonly lens: Lens | undefined };
/** A column, given on records seen through `grants`; `all` when that is every record they can open. */
type Col = {
  readonly node: Node;
  readonly grants: Grants;
  readonly lens: Lens | undefined;
  readonly all: boolean;
};
export type After = { readonly v: Bound; readonly rid: number };

const LISTS: ReadonlySet<string> = new Set(["people", "texts", "links", "files"]);
const ALL: Sight.Lens = new Map();
const SHOWN: Lens = { id: "shown", only: ALL };
const NAMED: Lens = { id: "named", only: ALL, named: true };
const NOWHERE: Place = { a: "", kind: "", ready: new Map() };
/** Past this a whole number is no longer exact in JavaScript, so the answer is blank. */
const EXACT = Number.MAX_SAFE_INTEGER;
const OWN_COLUMN =
  /\b(x\d+)\.(f_\d+|rid|rev|stage|cur|gone_at|added_by|added_at|changed_at|stage_since)\b/g;
/** Making a table for a few records costs about as much as this much reading. */
const A_SMALL_TABLE = 80;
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
      return [n.a, n.b];
    case "not":
    case "round":
    case "blank":
    case "in":
      return [n.a];
    case "if":
      return [n.c, n.a, n.b];
    default:
      return [];
  }
};
/** Values a formula reads on its own record, not those behind a link or inside a sum. */
const valuesIn = (nodes: ReadonlyArray<Node>, out: Array<Value> = []): Array<Value> => {
  for (const n of nodes) {
    if (n.op === "value") out.push(n);
    else valuesIn(inside(n), out);
  }
  return out;
};
const key = (want: Want) => `${want.lens?.id ?? "open"}.${want.name}`;
const joined = (parts: ReadonlyArray<string | undefined | false>) =>
  parts.filter(Boolean).join(" AND ") || "1";
const rescaled = (text: string, from: number, to: number) => {
  if (from === to) return text;
  const by = String(10 ** Math.abs(to - from));
  return to > from ? `(${text} * ${by})` : `(${text} / ${by})`;
};

const exactly = (n: string) => `(CASE WHEN abs(${n}) <= ${EXACT} THEN ${n} END)`;
/** Works a text out once under a short name, unless repeating it costs nothing. */
const once = (
  parts: Readonly<Record<string, string>>,
  use: (names: Record<string, string>) => string,
) => {
  const texts = Object.entries(parts);
  if (texts.every(([, text]) => text.length < 120 && !text.includes("SELECT")))
    return use(Object.fromEntries(texts.map(([name, text]) => [name, `(${text})`])));
  const names = Object.fromEntries(texts.map(([name]) => [name, name]));
  return `(SELECT ${use(names)} FROM (SELECT ${texts.map(([name, text]) => `${text} AS ${name}`).join(", ")}))`;
};

export class Query {
  readonly #values: Array<Bound> = [];
  readonly #bound = new Map<Bound, string>();
  /** For each alias of a layer, the table row it began as. */
  readonly #layered = new Map<string, string>();
  readonly #worked = new Map<Node, number>();
  #aliases = 0;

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
    /** The moment it is, or just the day: then it is the start of it. */
    moment: string,
    currencies: ReadonlyArray<string> = Object.keys(DECIMALS),
    company?: CompanyDetails,
  ) {
    this.currencies = currencies;
    this.company = company;
    this.home = company?.home_currency ?? KIN_DEFAULT_HOME_CURRENCY;
    this.c = c;
    this.names = names;
    this.who = who;
    this.today = moment.slice(0, 10);
    this.now = moment.length > 10 ? moment : `${moment}T00:00`;
  }

  bind(value: string | number | null): string {
    // A plain number is bound as a fraction, which would turn whole-number sums into fractions.
    const v = typeof value === "number" && Number.isSafeInteger(value) ? BigInt(value) : value;
    let at = this.#bound.get(v);
    if (at === undefined) {
      this.#values.push(v);
      at = `?${this.#values.length}`;
      this.#bound.set(v, at);
    }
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
      return grants.length < every.length
        ? [`${top}:${grants.map((g) => every.indexOf(g)).join()}`]
        : [];
    });
    return { lens: narrowed.length === 0 ? this.#mine : { id: narrowed.join(";"), only } };
  }
  #lensFor(node: Node, kind: string): { readonly lens: Lens | undefined } | undefined {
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
      const own = worked.length > 0 && this.#lensFor(this.c.kinds[kind]!.values[name]!.node, kind);
      if (own) asked.push({ grants: worked, lens: own.lens });
    }
    const opened = lens.only.get(Sight.topKind(this.c, kind)) ?? every;
    const enough = asked.findIndex((way) => opened.every((g) => way.grants!.includes(g)));
    return enough < 0 ? asked : asked.slice(0, enough + 1);
  }
  /** Whether a record is seen through any of these grants; undefined when it always is. */
  #through(grants: Grants, kind: string, a: string): string | undefined {
    const k = this.c.kinds[kind]!;
    const blocked = (k.follows ?? []).map((field) => {
      const ty = k.fields[field]!.ty;
      if (ty.t !== "link") return undefined;
      const p = this.alias();
      const seen = this.#through(Sight.grantsOf(this.c, this.who, ty.to), ty.to, p);
      if (seen === undefined) return undefined;
      return `NOT EXISTS (SELECT 1 FROM ${this.names.table(ty.to)} ${p} WHERE ${p}.rid = ${a}.${this.names.column(kind, field)} AND NOT ${seen})`;
    });
    const own = () => {
      if (k.part) {
        const p = this.alias();
        const up = this.#through(grants, k.part.to, p);
        return `EXISTS (SELECT 1 FROM ${this.names.table(k.part.to)} ${p} WHERE ${joined([
          `${p}.rid = ${a}.${this.names.column(kind, k.part.field)}`,
          up,
        ])})`;
      }
      if (grants.length === 0) return "0";
      if (grants.some((g) => !g.see)) return undefined;
      const at = { a, kind, ready: new Map() };
      return `(${grants.map((g) => `COALESCE(${this.expr(g.see!, at, {})}, 0)`).join(" OR ")})`;
    };
    const parts = [...blocked, own()].filter((part) => part !== undefined);
    return parts.length === 0 ? undefined : `(${parts.join(" AND ")})`;
  }
  #seen(lens: Lens | undefined, kind: string, a: string): string | undefined {
    if (lens === undefined) return undefined;
    const top = Sight.topKind(this.c, kind);
    const grants = lens.only.get(top) ?? Sight.grantsOf(this.c, this.who, top);
    return this.#through(grants, kind, a);
  }
  live(kind: string, a: string, lens: Lens | undefined): string {
    return joined([`${a}.gone_at IS NULL`, this.#seen(lens, kind, a)]);
  }

  #plain(kind: string, a: string): Place {
    return { a, kind, ready: new Map() };
  }
  /** Records of a kind that link to a row through a field, whether it holds one link or several. */
  #linksTo(kind: string, field: string, a: string, rid: string): string {
    if (!this.c.kinds[kind]!.fields[field]!.d.many)
      return `${a}.${this.names.column(kind, field)} = ${rid}`;
    return `${a}.rid IN (SELECT from_rid FROM kin_engine_links WHERE to_rid = ${rid} AND field = ${this.bind(this.names.field(kind, field))})`;
  }
  /** The currency a record's money is in, following the path its type names. */
  currency(kind: string, a: string, path: string): string {
    const [link, ...rest] = path.slice(1).split(".").filter(Boolean);
    if (link === undefined) return `${a}.cur`;
    const ty = this.c.kinds[kind]!.fields[link]!.ty;
    if (ty.t !== "link") return "NULL";
    const p = this.alias();
    return `(SELECT ${this.currency(ty.to, p, `@${rest.join(".")}`)} FROM ${this.names.table(ty.to)} ${p} WHERE ${p}.rid = ${a}.${this.names.column(kind, link)})`;
  }
  /**
   * `FROM` the live records of a kind. Each value the given formulas need is worked out once per
   * record, one layer on another; written out in place, a value used twice is worked out twice.
   */
  from(
    kind: string,
    where: (a: string) => ReadonlyArray<string | undefined | false>,
    needs: ReadonlyArray<{ readonly node: Node; readonly lens: Lens | undefined }>,
    /** Few records, found afresh for each row of something larger. */
    few = false,
  ): { readonly with: string; readonly from: string; readonly place: Place } {
    const base = this.alias();
    const table = this.names.table(kind);
    const values = this.c.kinds[kind]!.values;
    const layerOf = new Map<string, number>();
    const layers: Array<Array<Want>> = [];
    const wanted = (nodes: ReadonlyArray<Node>, lens: Lens | undefined) =>
      valuesIn(nodes).flatMap(({ name }) =>
        this.#ways(lens, kind, name).map((way): Want => ({ name, lens: way.lens })),
      );
    const visit = (want: Want): number => {
      const known = layerOf.get(key(want));
      if (known !== undefined) return known;
      const below = wanted([values[want.name]!.node], want.lens);
      const layer = Math.max(-1, ...below.map(visit)) + 1;
      layerOf.set(key(want), layer);
      (layers[layer] ??= []).push(want);
      return layer;
    };
    for (const need of needs) for (const want of wanted([need.node], need.lens)) visit(want);
    const conditions = joined(where(base));
    const once = layers
      .flat()
      .reduce((all, want) => all + this.#work(values[want.name]!.node, false), 0);
    const inPlace = needs.reduce((all, need) => all + this.#work(need.node, true), 0);
    if (layers.length === 0 || (few && inPlace <= once + layers.length * A_SMALL_TABLE))
      return {
        with: "",
        from: `FROM ${table} ${base} WHERE ${conditions}`,
        place: this.#plain(kind, base),
      };
    let at = this.alias();
    const ctes = [
      `${at} AS MATERIALIZED (SELECT {${base}} FROM ${table} ${base} WHERE ${conditions})`,
    ];
    const ready = new Map<string, string>();
    for (const layer of layers) {
      const row = this.alias();
      const next = this.alias();
      this.#layered.set(row, base);
      const made = layer.map((want) => {
        const how = { lens: want.lens };
        const { node } = values[want.name]!;
        const at = { a: row, kind, ready };
        // A number is checked where it is read, which is cheaper than here.
        const text = isBag(node.ty) ? this.answer(node, at, how) : this.expr(node, at, how);
        return { want, column: this.alias(), text };
      });
      const columns = made.map((m) => `${m.text} AS ${m.column}`).join(", ");
      ctes.push(`${next} AS MATERIALIZED (SELECT ${row}.*, ${columns} FROM ${at} ${row})`);
      for (const m of made) ready.set(key(m.want), m.column);
      at = next;
    }
    const last = this.alias();
    this.#layered.set(last, base);
    return {
      with: `WITH ${ctes.join(", ")} `,
      from: `FROM ${at} ${last} WHERE 1`,
      place: { a: last, kind, ready },
    };
  }
  /** Roughly how much a formula reads, with the values it uses written out in place or not. */
  #work(n: Node, whole: boolean): number {
    const below = (nodes: ReadonlyArray<Node | undefined>, all: boolean): number =>
      nodes.reduce((sum, m) => sum + (m ? this.#work(m, all) : 0), 0);
    if (n.op === "agg") return 3 + below([n.item, n.where, n.on], true);
    if (n.op === "via") return 2 + below([n.x], true);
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
    if (isNumber(n.ty) && !isBag(n.ty)) {
      const text = this.expr(n, at, how);
      const made =
        n.op === "value" &&
        this.#ways(how.lens, n.kind, n.name).every((way) =>
          at.ready.has(key({ name: n.name, lens: way.lens })),
        );
      if (made || n.op === "field" || n.op === "lit") return text;
      return once({ v: text }, ({ v }) => exactly(v!));
    }
    if (!isBag(n.ty)) return this.expr(n, at, how);
    const v = this.alias();
    const each = this.expr(n, at, { ...how, cur: `${v}.column1` });
    if (this.currencies.length === 0) return this.#blankBag(n, at, how);
    const codes = this.currencies.map((code) => `(${this.bind(code)})`);
    return `(SELECT CASE WHEN COUNT(*) = COUNT(v) AND MAX(abs(v)) <= ${EXACT} THEN json_group_object(k, v) FILTER (WHERE v <> 0) END FROM (SELECT ${v}.column1 AS k, ${each} AS v FROM (VALUES ${codes.join(", ")}) ${v}))`;
  }
  /** With no currency in use there is no amount yet, but the answer can still be blank. */
  #blankBag(n: Node, at: Place, how: How): string {
    return `(CASE WHEN ${this.expr(n, at, { ...how, cur: "''" })} IS NOT NULL THEN '{}' END)`;
  }
  /** What goes out to a reader: a link as an id rather than a row number. */
  output(n: Node, at: Place, how: How): string {
    const text = this.answer(n, at, how);
    return n.ty.t === "link" ? `(SELECT id FROM kin_engine_ids WHERE rid = ${text})` : text;
  }
  /** A number at the given count of places. */
  #scaled(n: Node, at: Place, how: How, places: number): string {
    return rescaled(this.expr(n, at, how), placesOf(n.ty), places);
  }
  expr(n: Node, at: Place, how: How): string {
    const go = (m: Node) => this.expr(m, at, how);
    switch (n.op) {
      case "lit":
        return this.bind(typeof n.v === "number" ? Math.round(n.v * 10 ** placesOf(n.ty)) : n.v);
      case "today":
        return this.bind(this.today);
      case "now":
        return this.bind(this.now);
      case "me":
        return this.bind(this.who.id);
      case "company": {
        const v = companyDetailValue(this.company, this.today, this.home, n.name);
        return this.bind(typeof v === "number" ? Math.round(v * 10 ** placesOf(n.ty)) : v);
      }
      case "stage":
        return `${at.a}.stage`;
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
          const seen = this.#through(way.grants!, n.kind, at.a) ?? "1";
          return `WHEN ${seen} THEN ${this.#worth(n, at, how, way.lens)}`;
        });
        const rest = this.#worth(n, at, how, last.lens);
        return cases.length === 0 ? rest : `(CASE ${cases.join(" ")} ELSE ${rest} END)`;
      }
      case "via": {
        const src = this.from(
          n.to,
          (p) => [
            `${p}.rid = ${at.a}.${this.names.column(at.kind, n.link)}`,
            this.live(n.to, p, how.lens),
          ],
          [{ node: n.x, lens: how.lens }],
          true,
        );
        return `(${src.with}SELECT ${this.expr(n.x, src.place, how)} ${src.from})`;
      }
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
      case "blank": {
        const cur = isBag(n.a.ty) && !how.cur ? { cur: "''" } : {};
        return `(${this.expr(n.a, at, { ...how, ...cur })} IS NULL)`;
      }
      case "days": {
        const day = (m: Node) => `unixepoch(substr(${go(m)}, 1, 10))`;
        return `((${day(n.b)} - ${day(n.a)}) / 86400)`;
      }
      case "in":
        return `(${go(n.a)} ${n.not ? "NOT IN" : "IN"} (${n.of.map((v) => this.bind(v)).join(", ")}))`;
      case "has": {
        const p = this.alias();
        const one =
          n.b.ty.t === "link" ? `(SELECT id FROM kin_engine_ids WHERE rid = ${go(n.b)})` : go(n.b);
        return `EXISTS (SELECT 1 FROM json_each(COALESCE(${go(n.a)}, '[]')) ${p} WHERE ${p}.value = ${one})`;
      }
      case "cmp": {
        const places = Math.max(placesOf(n.a.ty), placesOf(n.b.ty));
        const side = (m: Node) => {
          if (n.day) return `substr(${go(m)}, 1, 10)`;
          return isNumber(m.ty) ? this.#scaled(m, at, how, places) : go(m);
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
  /** A value worked out over one lens: already there on the row, or written out in place. */
  #worth(n: Value, at: Place, how: How, lens: Lens | undefined): string {
    const ready = at.ready.get(key({ name: n.name, lens }));
    if (ready === undefined)
      return this.expr(this.c.kinds[n.kind]!.values[n.name]!.node, at, {
        lens,
        ...(how.cur ? { cur: how.cur } : {}),
      });
    if (isNumber(n.ty) && !isBag(n.ty)) return exactly(`${at.a}.${ready}`);
    if (!how.cur || !isBag(n.ty)) return `${at.a}.${ready}`;
    return `(CASE WHEN ${at.a}.${ready} IS NOT NULL THEN COALESCE((SELECT value FROM json_each(${at.a}.${ready}) WHERE key = ${how.cur}), 0) END)`;
  }
  #arithmetic(n: Extract<Node, { op: "bin" }>, at: Place, how: How): string {
    if (n.ty.t === "date") {
      const unit = (n.b.ty.t === "num" && n.b.ty.unit) || "days";
      const seconds = { min: 60, hours: 3600, days: 86400 }[unit] ?? 86400;
      const by = `(${this.expr(n.b, at, how)} * ${n.o === "-" ? "-" : ""}${seconds} / ${10 ** placesOf(n.b.ty)})`;
      return `(SELECT CASE WHEN length(d) > 10 THEN strftime('%Y-%m-%dT%H:%M', unixepoch(d) + b, 'unixepoch') ELSE date(unixepoch(d) + b, 'unixepoch') END FROM (SELECT ${this.expr(n.a, at, how)} AS d, ${by} AS b))`;
    }
    const places = placesOf(n.ty);
    const pa = placesOf(n.a.ty);
    const pb = placesOf(n.b.ty);
    if (n.o === "*")
      return rescaled(`(${this.expr(n.a, at, how)} * ${this.expr(n.b, at, how)})`, pa + pb, places);
    if (n.o === "/") {
      const top = `${this.expr(n.a, at, how)} * ${10 ** (places + pb)}`;
      const under = `${this.expr(n.b, at, how)} * ${10 ** pa}`;
      return once(
        { t: top, u: under },
        ({ t, u }) =>
          `(CASE WHEN ${u} <> 0 THEN (2 * abs(${t}) + abs(${u})) / (2 * abs(${u})) * CASE WHEN (${t} < 0) <> (${u} < 0) THEN -1 ELSE 1 END END)`,
      );
    }
    return `(${this.#scaled(n.a, at, how, places)} ${n.o === "-" ? "-" : "+"} ${this.#scaled(n.b, at, how, places)})`;
  }
  /** Group key expression for a split field; links to hidden records collapse to NULL. */
  #groupKeyExpr(node: Node, at: Place, lens: Lens | undefined): string {
    const raw = this.expr(node, at, { lens });
    if (node.ty.t !== "link") return raw;
    if (node.ty.to === ANY) return "NULL";
    const lt = this.alias();
    const visible = this.live(node.ty.to, lt, lens);
    return `(CASE WHEN ${raw} IS NOT NULL AND EXISTS (SELECT 1 FROM ${this.names.table(node.ty.to)} ${lt} WHERE ${lt}.rid = ${raw} AND ${visible}) THEN (SELECT id FROM kin_engine_ids WHERE rid = ${raw}) END)`;
  }
  /** The rows an aggregate reads: `v` the amount, `k` its currency where that matters, `m` its bucket. */
  #rows(n: Agg, at: Place | undefined, how: How, split: false | "month" | { readonly node: Node }) {
    const { lens } = how;
    const grouped = split !== false;
    const cur = how.cur && !grouped ? { cur: how.cur } : {};
    const src = this.from(
      n.kind,
      (p) => [
        n.link !== undefined && at && this.#linksTo(n.kind, n.link, p, `${at.a}.rid`),
        this.live(n.kind, p, lens),
      ],
      [n.item, n.where, n.on, typeof split === "object" ? split.node : undefined].flatMap((node) =>
        node ? [{ node, lens }] : [],
      ),
      n.link !== undefined,
    );
    const day = n.on && `substr(${this.expr(n.on, src.place, { lens })}, 1, 10)`;
    const { from, before } = how.period ?? {};
    const conditions = joined([
      n.where && this.expr(n.where, src.place, { lens }),
      day && from !== undefined && `${day} >= ${this.bind(from)}`,
      day && before !== undefined && `${day} < ${this.bind(before)}`,
    ]);
    const mixed = !!n.item && isBag(n.ty) && !isBag(n.item.ty);
    const columns = ["1 AS v"];
    if (n.item) {
      const text = grouped
        ? this.answer(n.item, src.place, { lens })
        : this.expr(n.item, src.place, { lens, ...cur });
      columns[0] = `${text} AS v`;
    }
    if (mixed && n.item?.ty.t === "money")
      columns.push(`${this.currency(n.kind, src.place.a, n.item.ty.cur)} AS k`);
    if (split === "month") columns.push(`substr(${day ?? "NULL"}, 1, 7) AS m`);
    else if (typeof split === "object")
      columns.push(`${this.#groupKeyExpr(split.node, src.place, lens)} AS m`);
    return {
      mixed,
      text: `${src.with}SELECT ${columns.join(", ")} ${src.from} AND ${conditions}`,
    };
  }
  #aggregate(n: Agg, at: Place, how: How): string {
    const ready = how.month?.sums.get(n);
    const rows = ready === undefined ? this.#rows(n, at, how, false) : undefined;
    const source = rows ? `(${rows.text})` : `${ready} WHERE m IS ${how.month!.is}`;
    if (n.fn === "count") return `(SELECT COUNT(*) FROM ${source})`;
    if (n.fn !== "sum") return `(SELECT ${n.fn === "earliest" ? "MIN" : "MAX"}(v) FROM ${source})`;
    let v = "v";
    if (isBag(n.ty) && how.cur) {
      if (!isBag(n.item!.ty)) v = `CASE WHEN k = ${how.cur} THEN v WHEN v IS NOT NULL THEN 0 END`;
      else if (ready !== undefined)
        v = `CASE WHEN v IS NOT NULL THEN COALESCE((SELECT value FROM json_each(v) WHERE key = ${how.cur}), 0) END`;
    }
    const sum = `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN COALESCE(SUM(${v}), 0) END FROM ${source})`;
    return rescaled(sum, placesOf(n.item!.ty), placesOf(n.ty));
  }

  /** Undefined when some of what the figure reads is closed to this asker. */
  figure(n: Node, period: Period): Statement | undefined {
    const have = this.#lensFor(n, "");
    if (!have) return undefined;
    return this.done(`SELECT ${this.answer(n, NOWHERE, { lens: have.lens, period })} AS v`);
  }
  /** One row for each month with a dated record the asker can open, and one for those with no date. */
  months(n: Node, period: Period): Statement | undefined {
    const have = this.#lensFor(n, "");
    if (!have) return undefined;
    const how: How = { lens: have.lens, period };
    const sums = new Map<Agg, string>();
    const ctes: Array<string> = [];
    const months: Array<string> = [];
    for (const agg of topAggs(n) as ReadonlyArray<Agg>) {
      const name = this.alias();
      sums.set(agg, name);
      ctes.push(
        `${name} AS MATERIALIZED (SELECT * FROM (${this.#rows(agg, undefined, how, "month").text}))`,
      );
      if (!agg.on) continue;
      const src = this.from(agg.kind, (p) => [this.live(agg.kind, p, how.lens)], [
        { node: agg.on, lens: how.lens },
      ]);
      const day = `substr(${this.expr(agg.on, src.place, { lens: how.lens })}, 1, 10)`;
      const within = joined([
        period.from !== undefined && `${day} >= ${this.bind(period.from)}`,
        period.before !== undefined && `${day} < ${this.bind(period.before)}`,
      ]);
      months.push(
        `SELECT DISTINCT m FROM (${src.with}SELECT substr(${day}, 1, 7) AS m ${src.from} AND ${within})`,
      );
    }
    if (months.length === 0) return undefined;
    const m = this.alias();
    const text = this.answer(n, NOWHERE, { ...how, month: { is: `${m}.m`, sums } });
    return this.done(
      `WITH ${ctes.join(", ")}, months AS MATERIALIZED (${months.join(" UNION ")}) SELECT ${m}.m AS m, ${text} AS v FROM months ${m} ORDER BY 1`,
    );
  }
  /** One row for each value of `field` on visible records, plus NULL when any record has none. */
  byField(n: Node, field: string, period: Period): Statement | undefined {
    const have = this.#lensForSplit(n, field);
    if (!have) return undefined;
    const how: How = { lens: have.lens, period };
    const aggs = topAggs(n) as ReadonlyArray<Agg>;
    if (aggs.length === 0) return undefined;
    const sums = new Map<Agg, string>();
    const ctes: Array<string> = [];
    const groups: Array<string> = [];
    for (const agg of aggs) {
      const fNode = fieldNode(this.c, agg.kind, field);
      if (!fNode) return undefined;
      const name = this.alias();
      sums.set(agg, name);
      ctes.push(
        `${name} AS MATERIALIZED (SELECT * FROM (${this.#rows(agg, undefined, how, { node: fNode }).text}))`,
      );
      const src = this.from(agg.kind, (p) => [this.live(agg.kind, p, how.lens)], [
        { node: fNode, lens: how.lens },
        ...(agg.on ? [{ node: agg.on, lens: how.lens }] : []),
      ]);
      const day = agg.on && `substr(${this.expr(agg.on, src.place, { lens: how.lens })}, 1, 10)`;
      const within = joined([
        day && period.from !== undefined && `${day} >= ${this.bind(period.from)}`,
        day && period.before !== undefined && `${day} < ${this.bind(period.before)}`,
      ]);
      groups.push(
        `SELECT DISTINCT m FROM (${src.with}SELECT ${this.#groupKeyExpr(fNode, src.place, how.lens)} AS m ${src.from} AND ${within})`,
      );
    }
    const m = this.alias();
    const text = this.answer(n, NOWHERE, { ...how, month: { is: `${m}.m`, sums } });
    return this.done(
      `WITH ${ctes.join(", ")}, groups AS MATERIALIZED (${groups.join(" UNION ")}) SELECT ${m}.m AS m, ${text} AS v FROM groups ${m} ORDER BY 1`,
    );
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
  #column(kind: string, name: string): Col | undefined {
    const k = this.c.kinds[kind]!;
    const known =
      k.fields[name] ||
      k.values[name] ||
      k.facts?.[name] ||
      (name === "stage" && k.stages.length > 0);
    if (!known) return undefined;
    const node = this.node(kind, name);
    if (this.who.owner) return { node, grants: [], lens: undefined, all: true };
    const every = Sight.grantsOf(this.c, this.who, kind);
    const grants = every.filter(
      (g) =>
        Sight.shows(this.c, g, kind, name) &&
        (!k.values[name] || Sight.wayOf(this.c, this.who, g, kind, name) !== undefined),
    );
    if (grants.length === 0) return undefined;
    return { node, grants, lens: SHOWN, all: grants.length === every.length };
  }
  #needs(cols: ReadonlyArray<Col | undefined>) {
    return cols.flatMap((col) => (col ? [{ node: col.node, lens: col.lens }] : []));
  }
  #given(col: Col, at: Place): string {
    const text = this.output(col.node, at, { lens: col.lens });
    const open = this.#open(col, at);
    return open === undefined ? text : `(CASE WHEN ${open} THEN ${text} END)`;
  }
  /** Whether a row's cell is open at all; undefined when it is on every row the asker can see. */
  #open(col: Col, at: Place): string | undefined {
    return col.all ? undefined : this.#through(col.grants, at.kind, at.a);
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
    ].filter((name) => only === undefined || only.includes(name));
    const cols = names.flatMap((name) => {
      const col = this.#column(kind, name);
      return col ? [{ name, col }] : [];
    });
    const src = this.from(
      kind,
      (a) => [
        "rids" in pick
          ? `${a}.rid IN (SELECT value FROM json_each(${this.bind(JSON.stringify(pick.rids))}))`
          : `${a}.rid IN (SELECT rid FROM kin_engine_ids WHERE kind = ${this.bind(this.names.kind(kind))} AND id IN (SELECT value FROM json_each(${this.bind(JSON.stringify(pick.ids))})))`,
        this.live(kind, a, this.#mine),
      ],
      this.#needs(cols.map((one) => one.col)),
    );
    const a = src.place.a;
    const roles = this.who.owner
      ? []
      : this.who.roles.filter((role) => Sight.grantOf(this.c, role, kind) !== undefined);
    const parts = [
      `${a}.rid AS rid`,
      `(SELECT id FROM kin_engine_ids WHERE rid = ${a}.rid) AS id`,
      `${a}.rev AS rev`,
      `${a}.cur AS cur`,
      ...roles.map(
        (role, at) =>
          `${this.#through([Sight.grantOf(this.c, role, kind)!], kind, a) ?? "1"} AS r${at}`,
      ),
    ];
    for (const [at, { col }] of cols.entries()) {
      parts.push(`${this.#given(col, src.place)} AS c${at}`);
      const open = this.#open(col, src.place);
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
    return { ...this.done(`${src.with}SELECT ${parts.join(", ")} ${src.from}`), columns, roles };
  }

  /** Undefined when a name in the ask isn't this asker's to use. */
  list(ask: ListAsk, after: After | undefined, size: number) {
    const { kind } = ask;
    const def =
      ask.list === undefined
        ? undefined
        : this.c.lists.find((l) => l.id === ask.list && l.kind === kind);
    if (ask.list !== undefined && !def) return undefined;
    const listed = def && this.#listed(def);
    if (def && !listed) return undefined;
    const col = (name: string) => this.#column(kind, name);
    const sortName = ask.sort?.name ?? def?.sort;
    const sort = sortName === undefined ? undefined : col(sortName);
    const group = ask.group === undefined ? undefined : col(ask.group);
    const total = def?.total === undefined ? undefined : col(def.total);
    const filters = (ask.filters ?? []).map((filter) => ({ filter, col: col(filter.name) }));
    if (sortName !== undefined && !sort) return undefined;
    if (ask.group !== undefined && !group) return undefined;
    if (filters.some((f) => !f.col)) return undefined;
    const linked = ask.linked && this.c.kinds[kind]!.fields[ask.linked.field]?.ty;
    const link = ask.linked && col(ask.linked.field);
    if (ask.linked && (linked?.t !== "link" || !link)) return undefined;
    const from =
      ask.linked && linked?.t === "link" && linked.to === ANY
        ? kindOfId(ask.linked.to)
        : linked?.t === "link"
          ? linked.to
          : undefined;
    if (from !== undefined && !this.c.kinds[from]) return undefined;
    const src = this.from(
      kind,
      (a) => [
        this.live(kind, a, this.#mine),
        ask.linked &&
          from !== undefined &&
          this.#linksTo(
            kind,
            ask.linked.field,
            a,
            `(SELECT rid FROM kin_engine_ids WHERE id = ${this.bind(ask.linked.to)} AND kind = ${this.bind(this.names.kind(from))})`,
          ),
        link && this.#open(link, this.#plain(kind, a)),
        ...this.#search(kind, a, ask.search),
      ],
      [
        ...(def?.where && listed ? [{ node: def.where, lens: listed.lens }] : []),
        ...this.#needs([sort, group, total, ...filters.map((f) => f.col)]),
      ],
    );
    const at = src.place;
    const conditions = joined([
      listed?.grants && this.#through(listed.grants, kind, at.a),
      listed && def?.where && `COALESCE(${this.expr(def.where, at, { lens: listed.lens })}, 0)`,
      ...filters.map((f) => this.#filter(f.filter, f.col!, at)),
    ]);
    const rows = (columns: ReadonlyArray<string>) =>
      `${src.with}SELECT ${columns.join(", ")} ${src.from} AND ${conditions}`;
    const down = ask.sort?.down === true;
    const ty = total?.node.ty;
    const path = ty?.t === "money" ? ty.cur : "home";
    const found = rows([
      `${at.a}.rid AS rid`,
      `${sort ? this.#given(sort, at) : "NULL"} AS s`,
      `${group ? this.#given(group, at) : "NULL"} AS g`,
      `${total ? this.#given(total, at) : "0"} AS v`,
      `${path !== "home" && path !== "each" ? this.currency(kind, at.a, path) : "NULL"} AS k`,
      `${(total && this.#open(total, at)) ?? "1"} AS o`,
    ]);
    const order = `ORDER BY s ${down ? "DESC" : "ASC"}, rid`;
    const page = `SELECT rid, s FROM matches WHERE ${this.#after(after, down)} ${order} LIMIT ${this.bind(size + 1)}`;
    const tally = "COUNT(*) AS n, COUNT(v) AS filled, COALESCE(SUM(o), 0) AS open";
    const sums =
      path === "each"
        ? `SELECT NULL, NULL, NULL, g, NULL AS k, ${tally}, 0 AS v FROM matches GROUP BY g UNION ALL SELECT NULL, NULL, NULL, g, e.key, 0, 0, 0, ${exactly("SUM(e.value)")} FROM matches, json_each(matches.v) e GROUP BY g, e.key`
        : `SELECT NULL, NULL, NULL, g, k, ${tally}, ${exactly("SUM(v)")} AS v FROM matches GROUP BY g, k`;
    return {
      // One statement, so what every match needs is worked out once: a page's rows have a place.
      asked: this.done(
        `WITH matches AS MATERIALIZED (${found}) SELECT row_number() OVER (${order}) AS place, rid, s, NULL AS g, NULL AS k, NULL AS n, NULL AS filled, NULL AS open, NULL AS v FROM (${page}) UNION ALL ${sums}`,
      ),
      group: group?.node.ty,
      total: total && { ty: total.node.ty },
    };
  }
  /** What a list's test stands on for this asker, and the grants that open its records to it. */
  #listed(def: CList): Way | undefined {
    if (!Sight.listOpen(this.c, this.who, def)) return undefined;
    const have = def.where && this.#lensFor(def.where, def.kind);
    const top = Sight.topKind(this.c, def.kind);
    return { grants: have?.lens?.only.get(top), lens: have?.lens };
  }
  // Blanks come first going up and last going down, as the in-memory reader sorts them.
  #after(after: After | undefined, down: boolean): string {
    if (!after) return "1";
    const rid = this.bind(after.rid);
    if (after.v === null)
      return down ? `(s IS NULL AND rid > ${rid})` : `(s IS NOT NULL OR rid > ${rid})`;
    const v = this.bind(typeof after.v === "bigint" ? Number(after.v) : after.v);
    return down
      ? `(s < ${v} OR s IS NULL OR (s = ${v} AND rid > ${rid}))`
      : `(s > ${v} OR (s = ${v} AND rid > ${rid}))`;
  }
  #filter(filter: NonNullable<ListAsk["filters"]>[number], col: Col, at: Place): string {
    const text = this.#given(col, at);
    const open = this.#open(col, at);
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
        ? [this.bind(Math.round(v * 10 ** placesOf(col.node.ty)))]
        : typeof v === "string"
          ? [this.bind(v)]
          : typeof v === "boolean"
            ? [v ? "1" : "0"]
            : [],
    );
    const ways = filter.is.includes(null) ? [`${text} IS NULL`] : [];
    if (plain.length > 0)
      ways.push(
        LISTS.has(col.node.ty.t)
          ? `EXISTS (SELECT 1 FROM json_each(COALESCE(${text}, '[]')) WHERE value IN (${plain.join(", ")}))`
          : `COALESCE(${text} IN (${plain.join(", ")}), 0)`,
      );
    return ways.length === 0 ? "0" : joined([`(${ways.join(" OR ")})`, open]);
  }
  /** Every word must begin a word in some text field the asker may read on that record. */
  #search(kind: string, a: string, search: string | undefined): ReadonlyArray<string> {
    const words =
      (search ?? "")
        .normalize("NFC")
        .match(/[\p{L}\p{N}\p{M}\p{Co}]+/gu)
        ?.slice(0, 8) ?? [];
    if (words.length === 0) return search?.trim() ? ["0"] : [];
    const fields = Object.values(this.c.kinds[kind]!.fields)
      .filter((f) => f.ty.t === "text" || f.ty.t === "texts")
      .flatMap((f) => {
        const have = this.#column(kind, f.name);
        if (!have) return [];
        return [
          { number: this.names.field(kind, f.name), gate: this.#open(have, this.#plain(kind, a)) },
        ];
      });
    if (fields.length === 0) return ["0"];
    return words.map((word) => {
      const w = this.alias();
      const open = fields.map(({ number, gate }) =>
        gate === undefined
          ? `${w}.field = ${this.bind(number)}`
          : `(${w}.field = ${this.bind(number)} AND ${gate})`,
      );
      const correlated = fields.some((f) => f.gate !== undefined);
      const hits = `SELECT ${w}.rid FROM kin_engine_words f JOIN kin_engine_words_of ${w} ON ${w}.word_id = f.rowid WHERE kin_engine_words MATCH ${this.bind(`"${word}"*`)} AND ${w}.kind = ${this.bind(this.names.kind(kind))} AND (${open.join(" OR ")})`;
      return correlated ? `EXISTS (${hits} AND ${w}.rid = ${a}.rid)` : `${a}.rid IN (${hits})`;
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
