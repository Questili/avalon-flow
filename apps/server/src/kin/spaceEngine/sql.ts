import { DECIMALS, HOME, topAggs } from "./engine.ts";
import type { C, Node, T } from "./lang.ts";
import * as Access from "./store/access.ts";
import type { ListAsk, Raw, Who } from "./types.ts";

/**
 * Writes SQL from the same typed tree engine.ts reads. Tables and columns are named by number, and
 * every word or number that came from a definition or a person is bound, never joined into the text.
 */
export type Bound = string | number | bigint | null;
export type Names = {
  readonly table: (kind: string) => string;
  readonly column: (kind: string, field: string) => string;
  /** The numbers of a kind, and of its text fields, as the search index files them. */
  readonly kind: (kind: string) => number;
  readonly field: (kind: string, field: string) => number;
};
export type Statement = { readonly text: string; readonly values: ReadonlyArray<Bound> };
export type Column = { readonly name: string; readonly ty: T; readonly at: number };

type Agg = Extract<Node, { op: "agg" }>;
type Value = Extract<Node, { op: "value" }>;
type Period = { readonly from?: string; readonly before?: string };
type Roles = ReadonlyArray<string> | undefined;
type How = {
  /** Read only what these roles may open; absent for an owner, or a value the owner named for a role. */
  readonly as?: Roles;
  /** The one currency being worked out, as SQL, while an amount in several is taken apart. */
  readonly cur?: string;
  readonly period?: Period;
  /** Sums already split by month: the month being asked for, as SQL, and the sums. */
  readonly month?: { readonly is: string; readonly sums: Map<Agg, string> };
};
/** Where a formula stands: a row, its kind, and the values already worked out on that row. */
type Place = { readonly a: string; readonly kind: string; readonly ready: ReadonlyMap<string, string> };
type Col = {
  readonly node: Node;
  readonly ways: ReadonlyArray<Access.Way>;
  readonly all: boolean;
};
export type After = { readonly v: Bound; readonly rid: number };
type Want = { readonly name: string; readonly as: Roles };

const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const inside = (n: Node): ReadonlyArray<Node> => {
  switch (n.op) {
    case "and":
    case "or":
    case "bin":
    case "cmp":
    case "has":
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
const key = (want: Want) => `${JSON.stringify(want.as ?? null)}.${want.name}`;
const reading = (as: Roles): { readonly as?: Roles } => (as === undefined ? {} : { as });
const joined = (parts: ReadonlyArray<string | undefined | false>) =>
  parts.filter(Boolean).join(" AND ") || "1";

export class Query {
  readonly #values: Array<Bound> = [];
  readonly #bound = new Map<Bound, string>();
  #aliases = 0;

  constructor(
    readonly c: C,
    readonly names: Names,
    readonly who: Who,
    readonly today: string,
  ) {}

  bind(value: string | number | null): string {
    // A plain number is bound as a fraction, which turns whole-number sums into fractions.
    const v = typeof value === "number" && Number.isSafeInteger(value) ? BigInt(value) : value;
    let at = this.#bound.get(v);
    if (at === undefined) {
      this.#values.push(v);
      at = `?${this.#values.length}`;
      this.#bound.set(v, at);
    }
    return at;
  }
  done(text: string): Statement {
    // SQLite refuses more values than the text names, and one Query can write several statements.
    const last = Math.max(0, ...[...text.matchAll(/\?(\d+)/g)].map((m) => Number(m[1])));
    return { text, values: this.#values.slice(0, last) };
  }
  alias(): string {
    this.#aliases += 1;
    return `x${this.#aliases}`;
  }

  // ---------- who may see which records ----------
  get #mine(): Roles {
    return this.who.owner ? undefined : this.who.roles;
  }
  /** Undefined when these roles open every record of the kind. */
  seenAs(roles: Roles, kind: string, a: string): string | undefined {
    if (roles === undefined) return undefined;
    const part = this.c.kinds[kind]!.part;
    if (part) {
      const p = this.alias();
      const up = this.seenAs(roles, part.to, p);
      return `EXISTS (SELECT 1 FROM ${this.names.table(part.to)} ${p} WHERE ${joined([
        `${p}.rid = ${a}.${this.names.column(kind, part.field)}`,
        up,
      ])})`;
    }
    const ways: Array<string> = [];
    for (const role of roles) {
      const grant = this.c.roles[role]?.[kind];
      if (!grant) continue;
      if (!grant.see) return undefined;
      ways.push(this.expr(grant.see, { a, kind, ready: new Map() }, {}));
    }
    return ways.length === 0 ? "0" : `COALESCE(${ways.map((w) => `COALESCE(${w}, 0)`).join(" OR ")}, 0)`;
  }
  live(kind: string, a: string, as: Roles): string {
    return joined([`${a}.gone_at IS NULL`, this.seenAs(as, kind, a)]);
  }

  // ---------- formulas ----------
  #plain(kind: string): (a: string) => Place {
    return (a) => ({ a, kind, ready: new Map() });
  }
  /** The currency a record's money is in, following the path its type names. */
  currency(kind: string, a: string, path: string): string {
    if (path === "home") return this.bind(HOME);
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
    needs: ReadonlyArray<{ readonly node: Node; readonly as?: Roles }>,
  ): { readonly with: string; readonly from: string; readonly place: Place } {
    const base = this.alias();
    const table = this.names.table(kind);
    const layerOf = new Map<string, number>();
    const wants: Array<Array<Want>> = [];
    const visit = (want: Want): number => {
      const known = layerOf.get(key(want));
      if (known !== undefined) return known;
      const deps = valuesIn([this.c.kinds[kind]!.values[want.name]!.node]);
      const layer = Math.max(-1, ...deps.map((d) => visit({ name: d.name, as: want.as }))) + 1;
      layerOf.set(key(want), layer);
      (wants[layer] ??= []).push(want);
      return layer;
    };
    for (const need of needs)
      for (const v of valuesIn([need.node])) visit({ name: v.name, as: need.as });
    const conditions = joined(where(base));
    if (wants.length === 0)
      return { with: "", from: `FROM ${table} ${base} WHERE ${conditions}`, place: this.#plain(kind)(base) };
    let at = this.alias();
    const ctes = [
      `${at} AS MATERIALIZED (SELECT ${base}.* FROM ${table} ${base} WHERE ${conditions})`,
    ];
    const ready = new Map<string, string>();
    for (const layer of wants) {
      const row = this.alias();
      const next = this.alias();
      const made = layer.map((want) => {
        const column = this.alias();
        const node = this.c.kinds[kind]!.values[want.name]!.node;
        const text = this.answer(node, { a: row, kind, ready }, reading(want.as));
        return { want, column, text };
      });
      ctes.push(
        `${next} AS MATERIALIZED (SELECT ${row}.*, ${made
          .map((m) => `${m.text} AS ${m.column}`)
          .join(", ")} FROM ${at} ${row})`,
      );
      for (const m of made) ready.set(key(m.want), m.column);
      at = next;
    }
    const last = this.alias();
    return { with: `WITH ${ctes.join(", ")} `, from: `FROM ${at} ${last} WHERE 1`, place: { a: last, kind, ready } };
  }
  /** A whole answer: an amount in several currencies becomes one JSON object, currency to amount. */
  answer(n: Node, at: Place, how: How): string {
    if (!isBag(n.ty)) return this.expr(n, at, how);
    const v = this.alias();
    const each = this.expr(n, at, { ...how, cur: `${v}.column1` });
    return `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN json_group_object(k, v) FILTER (WHERE v <> 0) END FROM (SELECT ${v}.column1 AS k, ${each} AS v FROM (VALUES ${Object.keys(
      DECIMALS,
    )
      .map((code) => `(${this.bind(code)})`)
      .join(", ")}) ${v}))`;
  }
  /** What goes out to a reader: links as ids rather than row numbers. */
  output(n: Node, at: Place, how: How): string {
    const text = this.answer(n, at, how);
    return n.ty.t === "link" ? `(SELECT id FROM kin_engine_ids WHERE rid = ${text})` : text;
  }
  expr(n: Node, at: Place, how: How): string {
    const go = (m: Node) => this.expr(m, at, how);
    switch (n.op) {
      case "lit":
        return this.bind(n.v);
      case "today":
        return this.bind(this.today);
      case "me":
        return this.bind(this.who.id);
      case "stage":
        return `${at.a}.stage`;
      case "field":
        return `${at.a}.${this.names.column(n.kind, n.name)}`;
      case "value": {
        const ready = at.ready.get(key({ name: n.name, as: how.as }));
        if (ready === undefined)
          return this.expr(this.c.kinds[n.kind]!.values[n.name]!.node, at, { ...reading(how.as), ...(how.cur ? { cur: how.cur } : {}) });
        if (!how.cur || !isBag(n.ty)) return `${at.a}.${ready}`;
        return `(CASE WHEN ${at.a}.${ready} IS NOT NULL THEN COALESCE((SELECT value FROM json_each(${at.a}.${ready}) WHERE key = ${how.cur}), 0) END)`;
      }
      case "via": {
        const src = this.from(
          n.to,
          (p) => [`${p}.rid = ${at.a}.${this.names.column(at.kind, n.link)}`, this.live(n.to, p, how.as)],
          [{ node: n.x, as: how.as }],
        );
        return `(${src.with}SELECT ${this.expr(n.x, src.place, how)} ${src.from})`;
      }
      case "and":
        return `(${go(n.a)} AND ${go(n.b)})`;
      case "or":
        return `(${go(n.a)} OR ${go(n.b)})`;
      case "not":
        return `(NOT ${go(n.a)})`;
      case "if":
        return `(CASE ${go(n.c)} WHEN 1 THEN ${go(n.a)} WHEN 0 THEN ${go(n.b)} END)`;
      case "round":
        return `CAST(round(${go(n.a)}) AS INTEGER)`;
      case "blank":
        return `(${isBag(n.a.ty) && !how.cur ? this.expr(n.a, at, { ...how, cur: this.bind(HOME) }) : go(n.a)} IS NULL)`;
      case "in":
        return `(${go(n.a)} ${n.not ? "NOT IN" : "IN"} (${n.of.map((v) => this.bind(v)).join(", ")}))`;
      case "has": {
        const p = this.alias();
        return `EXISTS (SELECT 1 FROM json_each(COALESCE(${go(n.a)}, '[]')) ${p} WHERE ${p}.value = ${go(n.b)})`;
      }
      case "cmp": {
        const side = (m: Node) => (n.day ? `substr(${go(m)}, 1, 10)` : go(m));
        return `(${side(n.a)} ${{ "=": "=", "!=": "<>", "<": "<", "<=": "<=", ">": ">", ">=": ">=" }[n.o]} ${side(n.b)})`;
      }
      case "bin": {
        if (n.ty.t === "date") return this.#moveDate(n, go);
        if (n.o === "/") return `(${go(n.a)} * 1.0 / NULLIF(${go(n.b)}, 0))`;
        return `(${go(n.a)} ${{ "+": "+", "-": "-", "*": "*" }[n.o]} ${go(n.b)})`;
      }
      case "agg":
        return this.#sum(n, at, how);
    }
  }
  #moveDate(n: Extract<Node, { op: "bin" }>, go: (m: Node) => string): string {
    const unit = (n.b.ty.t === "num" ? n.b.ty.unit : undefined) ?? "days";
    const seconds = { min: "60", hours: "3600", days: "86400" }[unit] ?? "86400";
    const by = `(CAST(round((${go(n.b)}) * ${seconds}) AS INTEGER) * ${n.o === "-" ? "-1" : "1"})`;
    const date = go(n.a);
    const moved = `unixepoch(${date}) + ${by}`;
    return `(CASE WHEN length(${date}) > 10 THEN strftime('%Y-%m-%dT%H:%M', ${moved}, 'unixepoch') ELSE date(${moved}, 'unixepoch') END)`;
  }
  /** The rows a sum adds up: `v` the amount, `k` its currency where that matters, `m` its month. */
  #rows(n: Agg, at: Place | undefined, how: How, byMonth: boolean) {
    const below: How = { ...reading(how.as), ...(how.cur && !byMonth ? { cur: how.cur } : {}) };
    const src = this.from(
      n.kind,
      (p) => [
        n.link && at && `${p}.${this.names.column(n.kind, n.link)} = ${at.a}.rid`,
        this.live(n.kind, p, how.as),
      ],
      [n.item, n.where, n.on].flatMap((node) => (node ? [{ node, as: how.as }] : [])),
    );
    const day = n.on && `substr(${this.expr(n.on, src.place, reading(how.as))}, 1, 10)`;
    const { from, before } = how.period ?? {};
    const conditions = joined([
      n.where && this.expr(n.where, src.place, reading(how.as)),
      day && from !== undefined && `${day} >= ${this.bind(from)}`,
      day && before !== undefined && `${day} < ${this.bind(before)}`,
    ]);
    const mixed = !!n.item && isBag(n.ty) && !isBag(n.item.ty);
    const columns: Array<string> = [];
    if (n.item)
      columns.push(
        `${byMonth ? this.answer(n.item, src.place, below) : this.expr(n.item, src.place, below)} AS v`,
      );
    else columns.push("1 AS v");
    if (mixed && n.item!.ty.t === "money")
      columns.push(`${this.currency(n.kind, src.place.a, n.item!.ty.cur)} AS k`);
    if (byMonth) columns.push(`substr(${day ?? "NULL"}, 1, 7) AS m`);
    return { mixed, text: `${src.with}SELECT ${columns.join(", ")} ${src.from} AND ${conditions}` };
  }
  #sum(n: Agg, at: Place, how: How): string {
    const ready = how.month?.sums.get(n);
    const bagged = !!n.item && isBag(n.item.ty);
    const amount = (mixed: boolean) => (mixed ? `CASE WHEN k = ${how.cur ?? "k"} THEN v ELSE 0 END` : "v");
    if (ready !== undefined && how.month) {
      const v = bagged
        ? `CASE WHEN v IS NOT NULL THEN COALESCE((SELECT value FROM json_each(v) WHERE key = ${how.cur}), 0) END`
        : amount(isBag(n.ty));
      return `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN COALESCE(SUM(${v}), 0) END FROM ${ready} WHERE m IS ${how.month.is})`;
    }
    const rows = this.#rows(n, at, how, false);
    if (n.fn === "count") return `(SELECT COUNT(*) FROM (${rows.text}))`;
    return `(SELECT CASE WHEN COUNT(*) = COUNT(v) THEN COALESCE(SUM(${amount(rows.mixed)}), 0) END FROM (${rows.text}))`;
  }

  // ---------- figures ----------
  figure(n: Node, as: Roles, period?: Period): Statement {
    const nowhere: Place = { a: "", kind: "", ready: new Map() };
    const text = this.answer(n, nowhere, { ...reading(as), ...(period ? { period } : {}) });
    return this.done(`SELECT ${text} AS v`);
  }
  /** One row for each month that has a dated record the asker can open, and one for no date. */
  months(n: Node, as: Roles, period: Period): Statement {
    const how: How = { ...reading(as), period };
    const aggs = topAggs(n) as ReadonlyArray<Agg>;
    const sums = new Map<Agg, string>();
    const ctes: Array<string> = [];
    const months: Array<string> = [];
    for (const agg of aggs) {
      const name = this.alias();
      sums.set(agg, name);
      const rows = this.#rows(agg, undefined, how, true);
      ctes.push(
        agg.item && isBag(agg.item.ty)
          ? `${name} AS MATERIALIZED (${rows.text})`
          : `${name} AS MATERIALIZED (SELECT m, ${rows.mixed ? "k, " : ""}CASE WHEN COUNT(*) = COUNT(v) THEN SUM(v) END AS v FROM (${rows.text}) GROUP BY ${rows.mixed ? "m, k" : "m"})`,
      );
      if (!agg.on) continue;
      const src = this.from(agg.kind, (p) => [this.live(agg.kind, p, how.as)], [
        { node: agg.on, as: how.as },
      ]);
      const day = `substr(${this.expr(agg.on, src.place, reading(how.as))}, 1, 10)`;
      const within = joined([
        period.from !== undefined && `${day} >= ${this.bind(period.from)}`,
        period.before !== undefined && `${day} < ${this.bind(period.before)}`,
      ]);
      months.push(`SELECT * FROM (${src.with}SELECT substr(${day}, 1, 7) AS m ${src.from} AND ${within})`);
    }
    const m = this.alias();
    const nowhere: Place = { a: "", kind: "", ready: new Map() };
    const text = this.answer(n, nowhere, { ...how, month: { is: `${m}.m`, sums } });
    return this.done(
      `WITH ${ctes.join(", ")}, months AS MATERIALIZED (${months.join(" UNION ")}) SELECT ${m}.m AS m, ${text} AS v FROM months ${m} ORDER BY 1`,
    );
  }

  // ---------- records ----------
  node(kind: string, name: string): Node {
    const k = this.c.kinds[kind]!;
    if (name === "stage") return { op: "stage", kind, ty: { t: "choice", of: k.stages } };
    const value = k.values[name];
    if (value) return { op: "value", kind, name, ty: value.node.ty };
    return { op: "field", kind, name, ty: k.fields[name]!.ty };
  }
  /** A column this asker may be given; `ways` when their roles show it on different records. */
  #column(kind: string, name: string): Col | undefined {
    const ways = Access.waysTo(this.c, this.who, kind, name);
    if (ways.length === 0) return undefined;
    const all = this.who.owner || Access.rolesOn(this.c, this.who, kind).every((r) => ways.some((w) => w.roles?.includes(r)));
    return { node: this.node(kind, name), ways, all };
  }
  #needs(cols: ReadonlyArray<Col | undefined>) {
    return cols.flatMap((col) => (col ? col.ways.map((way) => ({ node: col.node, as: way.as })) : []));
  }
  #given(col: Col, at: Place): string {
    if (col.all && col.ways.length === 1) return this.output(col.node, at, reading(col.ways[0]!.as));
    const cases = col.ways.map(
      (way) =>
        `WHEN ${this.seenAs(way.roles, at.kind, at.a) ?? "1"} THEN ${this.output(col.node, at, reading(way.as))}`,
    );
    return `(CASE ${cases.join(" ")} END)`;
  }
  /** Whether a row's cell is open at all; undefined when it is on every row the asker can see. */
  #open(col: Col, at: Place): string | undefined {
    if (col.all) return undefined;
    return this.seenAs(col.ways.flatMap((way) => way.roles ?? []), at.kind, at.a);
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
    const roles = this.who.owner ? [] : Access.rolesOn(this.c, this.who, kind);
    const parts = [
      `${a}.rid AS rid`,
      `(SELECT id FROM kin_engine_ids WHERE rid = ${a}.rid) AS id`,
      `${a}.rev AS rev`,
      `${a}.cur AS cur`,
      ...roles.map((role, at) => `${this.seenAs([role], kind, a) ?? "1"} AS r${at}`),
    ];
    for (const [at, { col }] of cols.entries()) {
      parts.push(`${this.#given(col, src.place)} AS c${at}`);
      const open = this.#open(col, src.place);
      if (open !== undefined) parts.push(`${open} AS g${at}`);
      const ty = col.node.ty;
      if (ty.t === "money" && ty.cur.length > 1 && ty.cur.startsWith("@"))
        parts.push(`${this.currency(kind, a, ty.cur)} AS k${at}`);
    }
    const columns: ReadonlyArray<Column> = cols.map(({ name, col }, at) => ({ name, ty: col.node.ty, at }));
    return { ...this.done(`${src.with}SELECT ${parts.join(", ")} ${src.from}`), columns, roles };
  }

  // ---------- lists ----------
  /** Undefined when a name in the ask isn't this asker's to use. */
  list(ask: ListAsk, after: After | undefined, size: number) {
    const { kind } = ask;
    const def =
      ask.list === undefined
        ? undefined
        : this.c.lists.find((l) => l.id === ask.list && l.kind === kind);
    if (ask.list !== undefined && !def) return undefined;
    const listed = def && Access.waysToList(this.c, this.who, def);
    if (listed?.length === 0) return undefined;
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
    const src = this.from(
      kind,
      (a) => [
        this.live(kind, a, this.#mine),
        ask.linked &&
          linked?.t === "link" &&
          `${a}.${this.names.column(kind, ask.linked.field)} = (SELECT rid FROM kin_engine_ids WHERE id = ${this.bind(ask.linked.to)} AND kind = ${this.bind(this.names.kind(linked.to))})`,
        link && this.#open(link, this.#plain(kind)(a)),
        ...this.#search(kind, a, ask.search),
      ],
      [
        ...(def?.where && listed ? listed.map((way) => ({ node: def.where!, as: way.as })) : []),
        ...this.#needs([sort, group, total, ...filters.map((f) => f.col)]),
      ],
    );
    const at = src.place;
    const inList = listed?.map((way) =>
      joined([
        this.seenAs(way.roles, kind, at.a),
        def?.where && `COALESCE(${this.expr(def.where, at, reading(way.as))}, 0)`,
      ]),
    );
    const conditions = joined([
      inList && `(${inList.map((way) => `(${way})`).join(" OR ")})`,
      ...filters.map((f) => this.#filter(f.filter, f.col!, at)),
    ]);
    const rows = (columns: ReadonlyArray<string>) =>
      `${src.with}SELECT ${columns.join(", ")} ${src.from} AND ${conditions}`;
    const down = ask.sort?.down === true;
    const sorted = rows([`${at.a}.rid AS rid`, `${sort ? this.#given(sort, at) : "NULL"} AS s`]);
    const page = `SELECT rid, s FROM (${sorted}) WHERE ${this.#after(after, down)} ORDER BY s ${down ? "DESC" : "ASC"}, rid LIMIT ${this.bind(size + 1)}`;
    const ty = total?.node.ty;
    const path = ty?.t === "money" ? ty.cur : "home";
    const counted = rows([
      `${group ? this.#given(group, at) : "NULL"} AS g`,
      `${total ? this.#given(total, at) : "0"} AS v`,
      `${path !== "home" && path !== "each" ? this.currency(kind, at.a, path) : "NULL"} AS k`,
      `${(total && this.#open(total, at)) ?? "1"} AS o`,
    ]);
    const tally = "COUNT(*) AS n, COUNT(v) AS filled, COALESCE(SUM(o), 0) AS open";
    return {
      page: this.done(page),
      sums: this.done(
        path === "each"
          ? `WITH r AS MATERIALIZED (${`SELECT * FROM (${counted})`}) SELECT g, NULL AS k, ${tally}, 0 AS v FROM r GROUP BY g UNION ALL SELECT r.g, e.key, 0, 0, 0, SUM(e.value) FROM r, json_each(r.v) e GROUP BY 1, 2`
          : `SELECT g, k, ${tally}, SUM(v) AS v FROM (${counted}) GROUP BY g, k`,
      ),
      group: group?.node.ty,
      total: total && { bag: path !== "home" },
    };
  }
  // Blanks come first going up and last going down, as the in-memory reader sorts them.
  #after(after: After | undefined, down: boolean): string {
    if (!after) return "1";
    const rid = this.bind(after.rid);
    if (after.v === null) return down ? `(s IS NULL AND rid > ${rid})` : `(s IS NOT NULL OR rid > ${rid})`;
    const v = this.bind(typeof after.v === "bigint" ? Number(after.v) : after.v);
    return down
      ? `(s < ${v} OR s IS NULL OR (s = ${v} AND rid > ${rid}))`
      : `(s > ${v} OR (s = ${v} AND rid > ${rid}))`;
  }
  #filter(
    filter: NonNullable<ListAsk["filters"]>[number],
    col: Col,
    at: Place,
  ): string {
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
      typeof v === "string" || typeof v === "number" ? [this.bind(v)] : typeof v === "boolean" ? [v ? "1" : "0"] : [],
    );
    const ways = filter.is.includes(null) ? [`${text} IS NULL`] : [];
    if (plain.length > 0)
      ways.push(
        col.node.ty.t === "people"
          ? `EXISTS (SELECT 1 FROM json_each(COALESCE(${text}, '[]')) WHERE value IN (${plain.join(", ")}))`
          : `COALESCE(${text} IN (${plain.join(", ")}), 0)`,
      );
    return ways.length === 0 ? "0" : joined([`(${ways.join(" OR ")})`, open]);
  }
  /** Every word must begin a word in some text field the asker may read on that record. */
  #search(kind: string, a: string, search: string | undefined): ReadonlyArray<string> {
    const words = (search ?? "").normalize("NFC").match(/[\p{L}\p{N}\p{M}\p{Co}]+/gu)?.slice(0, 8) ?? [];
    if (words.length === 0) return search?.trim() ? ["0"] : [];
    const fields = Object.values(this.c.kinds[kind]!.fields)
      .filter((f) => f.ty.t === "text")
      .flatMap((f) => {
        const have = this.#column(kind, f.name);
        if (!have) return [];
        return [{ number: this.names.field(kind, f.name), gate: this.#open(have, this.#plain(kind)(a)) }];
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

/** A stored or worked-out answer as the engine holds it. */
export const fromSql = (ty: T | undefined, v: unknown): Raw => {
  if (v === null || v === undefined) return null;
  if (ty?.t === "bool") return v === 1;
  if (typeof v === "string" && (ty?.t === "people" || (ty !== undefined && isBag(ty)))) return JSON.parse(v) as Raw;
  return v as Raw;
};
