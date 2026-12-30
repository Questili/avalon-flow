import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import {
  alikeText,
  allReads,
  checksOf,
  grantsOf,
  isKept,
  partsAgain,
  kindOfId,
  nextLike,
  whole,
  eachSteps,
  type Rec,
} from "../engine.ts";
import { throughKey } from "../keyRole.ts";
import {
  ANY,
  type C,
  type CKind,
  type Field,
  type Makes,
  type Node,
  type Read,
  type Step,
  takenAgain,
  walk,
  whoSet,
} from "../lang.ts";
import type { Cmd, Numbers, Raw, Shown, Who } from "../types.ts";
import {
  alikeColumn,
  alikeFields,
  columnOf,
  tableOf,
  type Catalog,
  type KindTable,
} from "./catalog.ts";

export type Loaded = { readonly rec: Rec; readonly rid: number };
type Ids = ReadonlySet<string>;
type Values = Map<string, Set<string>>;
type Fresh = { readonly kind: string; readonly values: Values };
type Judge = (check: number, ids: Ids) => void;

const BLANK = JSON.stringify(null);
/** Records looked at before the server's other work gets a turn. */
const TURN = 200;
const isSaid = (value: unknown): value is { readonly minor: number; readonly currency: string } =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  "minor" in value &&
  "currency" in value;
const linksIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((one) => typeof one === "string")
      : [];
const kindOf = (id: string) => (id.includes(":") ? kindOfId(id) : "");

const columnsOf = (table: KindTable) =>
  [...table.live.values()].map((column) => {
    const at = columnOf(column.field);
    const text =
      column.holds === "link"
        ? `(SELECT id FROM avalon_engine_ids WHERE rid = t.${at})`
        : `t.${at}`;
    return `${text} AS ${at}`;
  });
const fieldsOf = (table: KindTable, row: Readonly<Record<string, unknown>>) => {
  const f: Record<string, Raw> = {};
  for (const [name, column] of table.live) {
    const value = row[columnOf(column.field)];
    if (value === null || value === undefined) continue;
    if (column.holds === "list" || column.holds === "links")
      f[name] = JSON.parse(value as string) as Raw;
    else if (typeof value === "number" && column.holds === "number")
      f[name] = value / 10 ** column.places;
    else f[name] = value as Raw;
  }
  return f;
};

/**
 * Finds the records some commands can touch, or whose rules can notice, and loads only those.
 * A record being changed counts as holding both its old values and the new ones, so whatever order
 * the commands run in, everything they could read is here.
 */
export class Loader {
  readonly recs = new Map<string, Loaded>();
  readonly #missing = new Set<string>();
  readonly #children = new Set<string>();
  readonly #whole = new Set<string>();
  readonly #given = new Map<string, Values>();
  readonly #fresh = new Map<string, Fresh>();
  readonly #unknown = new Set<string>();
  /** What is loaded, by kind, in the order it came. */
  readonly #kinds = new Map<string, Array<Loaded>>();
  /** For each link, who holds it to what, as far into its kind's records as was looked. */
  readonly #holders = new Map<string, { seen: number; readonly to: Map<string, Array<string>> }>();
  #steps = 0;

  readonly sql: SqlClient.SqlClient;
  readonly org: string;
  readonly c: C;
  readonly catalog: Catalog;
  readonly who: Who;

  constructor(sql: SqlClient.SqlClient, org: string, c: C, catalog: Catalog, who: Who) {
    this.sql = sql;
    this.org = org;
    this.c = c;
    this.catalog = catalog;
    this.who = who;
  }

  #table(kind: string): KindTable {
    return this.catalog.get(kind)!;
  }
  /** A place to wait, for a request with thousands of records to look through. */
  *#rest(records = 1): Reads<void> {
    this.#steps += records;
    if (this.#steps <= TURN) return;
    this.#steps = 0;
    yield Effect.yieldNow;
  }
  *#fetch(
    kind: string,
    where: string,
    values: ReadonlyArray<unknown>,
  ): Reads<ReadonlyArray<string>> {
    const table = this.#table(kind);
    const rows = yield* this.sql.unsafe<Record<string, unknown>>(
      `SELECT t.rid, t.rev, t.stage, t.cur, t.added_by, t.added_at, t.changed_at, t.stage_since, t.prev_stage, t.anchor_day, t.repeated, t.gone_at, i.id, i.repeat_of${columnsOf(
        table,
      )
        .map((column) => `, ${column}`)
        .join(
          "",
        )} FROM ${tableOf(table.kind)} t JOIN avalon_engine_ids i ON i.rid = t.rid WHERE ${where}`,
      values,
    );
    return rows.map((row) => {
      const id = row.id as string;
      if (!this.recs.has(id)) {
        const loaded: Loaded = {
          rid: row.rid as number,
          rec: {
            id,
            kind,
            rev: row.rev as number,
            stage: (row.stage as string | null) ?? "",
            cur: row.cur as string,
            f: fieldsOf(table, row),
            by: row.added_by as string,
            at: row.added_at as string,
            changed: row.changed_at as string,
            since: row.stage_since as string,
            ...(row.prev_stage ? { prevStage: String(row.prev_stage) } : {}),
            ...(row.anchor_day != null ? { anchorDay: Number(row.anchor_day) } : {}),
            ...(row.repeated ? { repeated: true } : {}),
            ...(row.repeat_of ? { repeatOf: String(row.repeat_of) } : {}),
            ...(row.gone_at === null ? {} : { undone: String(row.gone_at) }),
          },
        };
        this.recs.set(id, loaded);
        const all = this.#kinds.get(kind);
        if (all) all.push(loaded);
        else this.#kinds.set(kind, [loaded]);
      }
      return id;
    });
  }
  *ensure(ids: Iterable<string>): Reads<void> {
    const wanted = [...new Set(ids)].filter(
      (id) => !this.recs.has(id) && !this.#fresh.has(id) && !this.#missing.has(id),
    );
    for (const [kind, some] of Map.groupBy(wanted, kindOf)) {
      for (const id of some) this.#missing.add(id);
      const table = this.catalog.get(kind);
      if (!table || !this.c.kinds[kind]) continue;
      yield* this.#fetch(
        kind,
        "t.rid IN (SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND kind = ? AND id IN (SELECT value FROM json_each(?)))",
        [this.org, table.kind, JSON.stringify(some)],
      );
    }
  }
  *#childrenOf(kind: string, link: string, ids: Ids): Reads<void> {
    const wanted = [...ids].filter(
      (id) => !this.#fresh.has(id) && !this.#children.has(`${kind}.${link}/${id}`),
    );
    if (wanted.length === 0 || this.#whole.has(kind)) return;
    for (const id of wanted) this.#children.add(`${kind}.${link}/${id}`);
    const table = this.#table(kind);
    const column = table.live.get(link)!;
    if (column.holds === "links") {
      yield* this.#fetch(
        kind,
        "t.rid IN (SELECT from_rid FROM avalon_engine_links WHERE field = ? AND to_rid IN (SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND id IN (SELECT value FROM json_each(?))))",
        [column.field, this.org, JSON.stringify(wanted)],
      );
      return;
    }
    yield* this.#fetch(
      kind,
      `t.${columnOf(column.field)} IN (SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND id IN (SELECT value FROM json_each(?)))`,
      [this.org, JSON.stringify(wanted)],
    );
  }
  *#all(kind: string): Reads<void> {
    if (this.#whole.has(kind)) return;
    this.#whole.add(kind);
    yield* this.#fetch(kind, "1", []);
  }

  /** Every record of these kinds. */
  *whole(kinds: ReadonlySet<string>): Reads<void> {
    // A kind that is only about to be published has no table yet.
    for (const kind of kinds)
      if (this.c.kinds[kind] && this.catalog.has(kind)) yield* this.#all(kind);
  }

  /** What a field holds or is about to hold, as JSON, so blank and text stay apart. */
  #holds(id: string, field: string): ReadonlySet<string> {
    const out = new Set(this.#fresh.get(id)?.values.get(field) ?? this.#given.get(id)?.get(field));
    const loaded = this.recs.get(id);
    if (loaded) out.add(JSON.stringify(loaded.rec.f[field] ?? null));
    return out;
  }
  #links(id: string, field: string): ReadonlyArray<string> {
    const said = this.#fresh.get(id)?.values.get(field) ?? this.#given.get(id)?.get(field);
    const loaded = this.recs.get(id);
    return [
      ...(loaded ? linksIn(loaded.rec.f[field]) : []),
      ...[...(said ?? [])].flatMap((text) => linksIn(JSON.parse(text) as unknown)),
    ];
  }
  #linking(kind: string, link: string, ids: Ids): Set<string> {
    const at = `${kind}.${link}`;
    let holders = this.#holders.get(at);
    if (!holders) this.#holders.set(at, (holders = { seen: 0, to: new Map() }));
    const all = this.#kinds.get(kind) ?? [];
    for (; holders.seen < all.length; holders.seen++) {
      const { rec } = all[holders.seen]!;
      for (const to of linksIn(rec.f[link])) {
        const had = holders.to.get(to);
        if (had) had.push(rec.id);
        else holders.to.set(to, [rec.id]);
      }
    }
    const out = new Set<string>();
    for (const to of ids) for (const id of holders.to.get(to) ?? []) out.add(id);
    // What is about to be written isn't in that list yet.
    const look = (id: string) => {
      if (!out.has(id) && this.#links(id, link).some((to) => ids.has(to))) out.add(id);
    };
    for (const id of this.#given.keys()) if (kindOf(id) === kind) look(id);
    for (const [id, one] of this.#fresh) if (one.kind === kind) look(id);
    return out;
  }
  #of(kind: string): Set<string> {
    const out = new Set((this.#kinds.get(kind) ?? []).map(({ rec }) => rec.id));
    for (const [id, one] of this.#fresh) if (one.kind === kind) out.add(id);
    return out;
  }
  *#up(ids: Ids, link: string): Reads<Set<string>> {
    const to = new Set([...ids].flatMap((id) => this.#links(id, link)));
    yield* this.ensure(to);
    return new Set([...to].filter((id) => this.recs.has(id) || this.#fresh.has(id)));
  }
  *#forward(ids: Ids, steps: ReadonlyArray<Step>): Reads<Ids> {
    let now = ids;
    for (const step of steps) {
      yield* this.#rest(1 + now.size);
      if (now.size === 0) return now;
      if ("up" in step) now = yield* this.#up(now, step.up);
      else if ("down" in step) {
        yield* this.#childrenOf(step.down, step.link, now);
        now = this.#linking(step.down, step.link, now);
      } else {
        yield* this.#all(step.all);
        now = this.#of(step.all);
      }
    }
    return now;
  }
  *#back(ids: Ids, steps: ReadonlyArray<Step>, from: string): Reads<Ids> {
    let now = ids;
    for (let i = steps.length - 1; i >= 0 && now.size > 0; i--) {
      const step = steps[i]!;
      const before = i === 0 ? undefined : steps[i - 1]!;
      const kind =
        before === undefined
          ? from
          : "up" in before
            ? before.to
            : "down" in before
              ? before.down
              : before.all;
      if ("up" in step) {
        yield* this.#childrenOf(kind, step.up, now);
        now = this.#linking(kind, step.up, now);
      } else if ("down" in step) now = yield* this.#up(now, step.link);
      else {
        yield* this.#all(kind);
        now = this.#of(kind);
      }
    }
    return now;
  }
  *#follow(ids: Ids, reads: ReadonlyArray<Read>): Reads<void> {
    const paths = new Map(reads.map((read) => [JSON.stringify(read.steps), read.steps]));
    for (const steps of paths.values()) yield* this.#forward(ids, steps);
  }
  *#formula(ids: Ids, node: Node | undefined, kind: string): Reads<void> {
    if (node) yield* this.#follow(ids, allReads(this.c, node, kind));
  }
  /** What deciding whether the asker may open these records reads. */
  *#sight(ids: Iterable<string>): Reads<void> {
    for (const [kind, some] of Map.groupBy(ids, (id) => this.#fresh.get(id)?.kind ?? kindOf(id))) {
      let now: Ids = new Set(some);
      let at = this.c.kinds[kind];
      while (at) {
        for (const link of at.follows) yield* this.#sight(yield* this.#up(now, link));
        if (!at.part) break;
        now = yield* this.#up(now, at.part.field);
        at = this.c.kinds[at.part.to];
      }
      if (!at) continue;
      const reader = this.who.owner ? throughKey(this.who.id) : this.who;
      for (const grant of grantsOf(this.c, reader, at.name))
        yield* this.#formula(now, grant.see, at.name);
    }
  }
  /** Records that could be the same as these, or clash with them: there `alike` texts count as one. */
  *#alike(
    ids: Ids,
    kind: string,
    fields: ReadonlyArray<string>,
    alike: ReadonlySet<string> = new Set(),
  ): Reads<void> {
    const conditions: Array<string> = [];
    const values: Array<unknown> = [];
    const table = this.#table(kind);
    for (const field of fields) {
      const held = new Set([...ids].flatMap((id) => [...this.#holds(id, field)]));
      const unknown = [...ids].some(
        (id) => this.#unknown.has(`${id}\0${field}`) || this.#holds(id, field).size === 0,
      );
      const column = table.live.get(field)!;
      if (unknown || column.holds === "list" || column.holds === "links") continue;
      const isAlike = alike.has(field);
      const at = `t.${(isAlike ? alikeColumn : columnOf)(column.field)}`;
      const some = JSON.stringify(
        [...held].flatMap((text) => {
          const value = JSON.parse(text) as unknown;
          if (value === null) return [];
          const plain = isSaid(value) ? value.minor : value;
          if (isAlike && typeof plain === "string") return [alikeText(plain)];
          return typeof plain === "number" ? [whole(plain, column.places)] : [plain];
        }),
      );
      const is =
        column.holds === "link"
          ? `${at} IN (SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND id IN (SELECT value FROM json_each(?)))`
          : `${at} IN (SELECT value FROM json_each(?))`;
      if (column.holds === "link") values.push(this.org);
      values.push(some);
      conditions.push(held.has(BLANK) ? `(${is} OR ${at} IS NULL)` : is);
    }
    if (conditions.length === 0) yield* this.#all(kind);
    else yield* this.#fetch(kind, conditions.join(" AND "), values);
  }

  /** Every record here with one of these numbers. They are compared here, as SQLite can't. */
  *numbered(kind: string, field: string, texts: Iterable<string>): Reads<void> {
    const wanted = new Set([...texts].map(alikeText));
    const table = this.catalog.get(kind);
    const column = table?.live.get(field);
    if (!table || !column || wanted.size === 0 || this.#whole.has(kind)) return;
    const at = columnOf(column.field);
    const rows = yield* this.sql.unsafe<Record<string, unknown>>(
      `SELECT rid, ${at} AS text FROM ${tableOf(table.kind)} WHERE ${at} IS NOT NULL AND gone_at IS NULL`,
    );
    const rids = rows.flatMap(({ rid, text }) =>
      wanted.has(alikeText(String(text))) ? [rid as number] : [],
    );
    if (rids.length > 0)
      yield* this.#fetch(kind, "t.rid IN (SELECT value FROM json_each(?))", [JSON.stringify(rids)]);
  }

  /** What a formula could put in this link. */
  *#fills(ids: Ids, node: Node, kind: string, field: Field): Reads<Set<string>> {
    const out = new Set<string>();
    if (field.ty.t !== "link") return out;
    const target = field.ty.to;
    for (const read of allReads(this.c, node, kind)) {
      const ty = this.c.kinds[read.kind]?.fields[read.name]?.ty;
      if (ty?.t !== "link" || (target !== ANY && ty.to !== target)) continue;
      for (const id of yield* this.#forward(ids, read.steps))
        for (const text of this.#holds(id, read.name)) out.add(text);
    }
    return out;
  }
  /** What a new record's own starts read, and the links they fill in. */
  *#started(id: string, given: Ids): Reads<void> {
    const { kind, values } = this.#fresh.get(id)!;
    const self = new Set([id]);
    // A link can start as another link's own link, so a second look finds what the first uncovered.
    for (const _ of [1, 2])
      for (const field of Object.values(this.c.kinds[kind]!.fields)) {
        if (!field.start || given.has(field.name)) continue;
        yield* this.#formula(self, field.start, kind);
        if (field.ty.t !== "link") continue;
        const held = values.get(field.name) ?? new Set([BLANK]);
        for (const text of yield* this.#fills(self, field.start, kind, field)) held.add(text);
        values.set(field.name, held);
      }
  }
  /** Reads what these formulas read, and says which links they fill in on the other record. */
  *#copied(
    ids: Ids,
    from: string,
    to: string,
    copies: ReadonlyArray<{ readonly name: string; readonly node: Node }>,
  ): Reads<Values> {
    const values: Values = new Map();
    for (const { name, node } of copies) {
      yield* this.#formula(ids, node, from);
      const field = this.c.kinds[to]!.fields[name]!;
      if (field.ty.t === "link") values.set(name, yield* this.#fills(ids, node, from, field));
    }
    return values;
  }
  /** What a formula asked of other records reads of this one. */
  *#outside(ids: Ids, kind: string, node: Node): Reads<void> {
    const own: Array<Node> = [];
    walk(node, (one) => {
      if (one.op === "this") own.push(one.x);
    });
    for (const one of own) yield* this.#formula(ids, one, kind);
  }
  /** What says whether these, or what they are part of, are closed. */
  *#shut(ids: Ids, kind: string): Reads<void> {
    let now = ids;
    let k = this.c.kinds[kind];
    while (k) {
      for (const { rule } of k.closings) yield* this.#follow(now, rule.reads);
      if (!k.part) return;
      now = yield* this.#up(now, k.part.field);
      k = this.c.kinds[k.part.to];
    }
  }
  /** Every record a step may make one for, with what says whether it does. */
  *#each(ids: Ids, kind: string, each: NonNullable<Makes["each"]>): Reads<Ids> {
    yield* this.#all(each.kind);
    const rows = this.#of(each.kind);
    yield* this.#sight(rows);
    if (each.where) {
      yield* this.#formula(rows, each.where, each.kind);
      yield* this.#outside(ids, kind, each.where);
    }
    return rows;
  }
  /** What says how many records each step of this one that makes many would add. */
  *adds(id: string): Reads<void> {
    const kind = kindOf(id);
    const self = new Set([id]);
    yield* this.ensure(self);
    for (const { mk } of eachSteps(this.c.kinds[kind])) {
      yield* this.#each(self, kind, mk.each!);
      if (mk.link) yield* this.#childrenOf(mk.kind, mk.link, self);
    }
  }
  /** A record the app adds by itself: the links it will hold, then every check that notices it. */
  *#added(id: string, kind: string, values: Values, judge: Judge): Reads<void> {
    const k = this.c.kinds[kind]!;
    const self = new Set([id]);
    const { all, when } = checksOf(this.c);
    this.#fresh.set(id, { kind, values });
    yield* this.#started(id, new Set(values.keys()));
    const linked = new Set(
      Object.values(k.fields).flatMap((field) =>
        field.ty.t === "link" || field.ty.t === "links" ? this.#links(id, field.name) : [],
      ),
    );
    yield* this.ensure(linked);
    yield* this.#sight([id, ...linked].filter((one) => this.recs.has(one) || this.#fresh.has(one)));
    for (const [n, check] of all.entries()) if (check.kind === kind) judge(n, self);
    for (const name of ["#", "stage", ...Object.keys(k.fields), ...Object.keys(k.facts)])
      for (const { check, steps, from } of when.get(`${kind}.${name}`) ?? []) {
        if (this.c.kinds[check.kind]!.d.posted && check.kind !== kind) continue;
        judge(all.indexOf(check), yield* this.#back(self, steps, from));
      }
    for (const rule of k.only.add ?? []) yield* this.#follow(self, rule.reads);
    yield* this.#shut(self, kind);
    if (k.unique || k.apart) yield* this.#all(kind);
  }

  /** Removing one takes its parts along, and is refused while anything else links to any of them. */
  *#removed(commands: ReadonlyArray<Cmd>): Reads<ReadonlyArray<Cmd>> {
    const ids = new Set<string>();
    for (const cmd of commands)
      if (cmd.do === "reverse" && !this.c.kinds[kindOf(cmd.id)]?.d.posted) ids.add(cmd.id);
    if (ids.size === 0) return commands;
    yield* this.ensure(ids);
    const parts: Array<Cmd> = [];
    const linked = new Set<string>();
    let now = new Set([...ids].filter((id) => this.recs.has(id)));
    while (now.size > 0) {
      const next = new Set<string>();
      for (const k of Object.values(this.c.kinds))
        for (const field of Object.values(k.fields)) {
          if (field.ty.t !== "link" && field.ty.t !== "links") continue;
          const { to } = field.ty;
          const some = new Set([...now].filter((id) => to === ANY || kindOf(id) === to));
          if (some.size === 0) continue;
          yield* this.#childrenOf(k.name, field.name, some);
          for (const id of this.#linking(k.name, field.name, some))
            if (k.part?.field === field.name && !ids.has(id)) next.add(id);
            else linked.add(id);
        }
      for (const id of next) {
        ids.add(id);
        parts.push({ do: "reverse", id });
      }
      now = next;
    }
    yield* this.#sight(linked);
    return [...commands, ...parts];
  }

  /** The next one of each repeating record among `own`, and of those whose `when` goes by one that is written. */
  *#comingAgain(own: ReadonlyArray<string>, written: Ids, judge: Judge): Reads<void> {
    const kindNow = (id: string) => this.#fresh.get(id)?.kind ?? kindOf(id);
    for (const k of Object.values(this.c.kinds)) {
      const { every, when, reads } = k.repeat ?? { reads: [] };
      if (!every || !when) continue;
      const again = new Set(own.filter((id) => kindNow(id) === k.name));
      for (const { kind, steps } of reads) {
        if (steps.length === 0) continue;
        const some = new Set([...written].filter((id) => kindNow(id) === kind));
        for (const id of yield* this.#back(some, steps, k.name)) again.add(id);
      }
      yield* this.#formula(again, when, k.name);
      if (!again.size || k.repeat?.roll) continue;
      const repeated = new Set([...again].filter((id) => this.recs.get(id)?.rec.repeated === true));
      if (repeated.size) yield* this.#repeatChildren(k.name, repeated);
      const scheduled = new Set(
        [...again].filter((id) => [...this.#holds(id, every)].some((v) => v !== BLANK)),
      );
      if (scheduled.size) {
        yield* this.#alike(scheduled, k.name, nextLike(k));
        yield* this.#repeatParts(this.#of(k.name), k.name);
      }
      for (const id of again) {
        const kept: Values = new Map();
        for (const field of Object.values(k.fields))
          if (isKept(k, field)) kept.set(field.name, new Set(this.#holds(id, field.name)));
        yield* this.#added(`${k.name}:rep ${id}`, k.name, kept, judge);
        yield* this.#partsAgain(id, k.name, judge);
      }
    }
  }
  /** Live or undone children recorded via repeat_of, even when renamed so #alike skips them. */
  *#repeatChildren(kind: string, ids: Ids): Reads<void> {
    const wanted = [...ids].filter((id) => !this.#fresh.has(id));
    if (wanted.length === 0 || this.#whole.has(kind)) return;
    const table = this.#table(kind);
    yield* this.#fetch(
      kind,
      "t.rid IN (SELECT rid FROM avalon_engine_ids WHERE org_id = ? AND kind = ? AND repeat_of IN (SELECT value FROM json_each(?)))",
      [this.org, table.kind, JSON.stringify(wanted)],
    );
  }
  /** A manually entered next occurrence must have the same parts as the source. */
  *#repeatParts(ids: Ids, kind: string): Reads<void> {
    if (!ids.size) return;
    for (const part of partsAgain(this.c, kind)) {
      const link = part.part!.field;
      yield* this.#childrenOf(part.name, link, ids);
      yield* this.#repeatParts(this.#linking(part.name, link, ids), part.name);
    }
  }
  /** Its parts, and theirs, which come along with the next one of it. */
  *#partsAgain(id: string, kind: string, judge: Judge): Reads<void> {
    for (const k of partsAgain(this.c, kind)) {
      const { field: link } = k.part!;
      yield* this.#childrenOf(k.name, link, new Set([id]));
      for (const part of this.#linking(k.name, link, new Set([id]))) {
        const kept: Values = new Map();
        for (const field of Object.values(k.fields))
          if (isKept(k, field)) kept.set(field.name, new Set(this.#holds(part, field.name)));
        kept.set(link, new Set([JSON.stringify(`${kind}:rep ${id}`)]));
        yield* this.#added(`${k.name}:rep ${part}`, k.name, kept, judge);
        yield* this.#partsAgain(part, k.name, judge);
      }
    }
  }
  /** One repeating record, and any that may be its next one already. */
  *round(id: string): Reads<void> {
    const k = this.c.kinds[kindOf(id)];
    if (!k?.repeat?.every) return;
    yield* this.load([{ do: "edit", id, with: {} }]);
  }

  /** What these values of the records the commands write read, so they can be worked out unsaved. */
  *shown(values: Shown, commands: ReadonlyArray<Cmd>): Reads<void> {
    const saved = commands.flatMap((cmd) =>
      cmd.do !== "add" && this.recs.has(cmd.id) ? [cmd.id] : [],
    );
    for (const [name, names] of Object.entries(values)) {
      const kind = this.c.kinds[name];
      const ids = new Set([
        ...[...this.#fresh].flatMap(([id, one]) => (one.kind === name ? [id] : [])),
        ...saved.filter((id) => kindOf(id) === name),
      ]);
      for (const value of names) yield* this.#formula(ids, kind?.values[value]?.node, name);
    }
  }

  *load(asked: ReadonlyArray<Cmd>, numbers: Numbers = {}): Reads<void> {
    const { c } = this;
    const commands = yield* this.#removed(asked);
    const as = new Map<string, string>();
    const idOf = commands.map((cmd, at) => {
      if (cmd.do !== "add") return cmd.id.startsWith("$") ? (as.get(cmd.id) ?? cmd.id) : cmd.id;
      const id = `${cmd.kind}:new ${at}`;
      if (c.kinds[cmd.kind]) this.#fresh.set(id, { kind: cmd.kind, values: new Map() });
      if (cmd.as !== undefined) as.set(`$${cmd.as}`, id);
      return id;
    });
    yield* this.ensure(idOf);
    const named = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(named);
      return typeof value === "string" && value.startsWith("$") ? (as.get(value) ?? value) : value;
    };
    const kindAt = (at: number) => {
      const kind = this.#fresh.get(idOf[at]!)?.kind ?? this.recs.get(idOf[at]!)?.rec.kind;
      return kind === undefined ? undefined : c.kinds[kind];
    };
    /** What each of these fills in again, by the links it is given. */
    const again = (k: CKind, cmd: Cmd) =>
      cmd.do === "edit" || cmd.do === "move"
        ? takenAgain(k, [
            ...Object.keys(cmd.with ?? {}),
            ...(cmd.do === "move" ? (k.d.moves?.[cmd.by]?.clears ?? []) : []),
            ...(cmd.do === "move" ? (k.sets[cmd.by] ?? []).map((one) => one.name) : []),
          ])
        : [];
    for (const [at, cmd] of commands.entries()) {
      yield* this.#rest();
      const k = kindAt(at);
      if (!k) continue;
      const id = idOf[at]!;
      const values: Values = this.#fresh.get(id)?.values ?? this.#given.get(id) ?? new Map();
      this.#given.set(id, values);
      for (const [name, value] of Object.entries(("with" in cmd && cmd.with) || {})) {
        if (!k.fields[name]) continue;
        if (!values.has(name)) values.set(name, new Set());
        const plain = isSaid(value) ? value.minor : value;
        values.get(name)!.add(JSON.stringify(named(plain) ?? null));
      }
      if (cmd.do === "add")
        for (const field of Object.values(k.fields))
          if (!field.start && !values.has(field.name) && field.d.type !== "serial")
            values.set(field.name, new Set([BLANK]));
      for (const { name } of again(k, cmd)) this.#unknown.add(`${id}\0${name}`);
      if (cmd.do === "move") {
        const step = k.d.moves?.[cmd.by];
        for (const name of [
          ...(k.sets[cmd.by] ?? []).map((one) => one.name),
          ...(step?.clears ?? []),
        ])
          this.#unknown.add(`${id}\0${name}`);
        for (const field of Object.values(k.fields))
          if (field.d.type === "serial") this.#unknown.add(`${id}\0${field.name}`);
      }
    }
    const touched = new Set(idOf.filter((_, at) => kindAt(at)));
    for (const [at, cmd] of commands.entries()) {
      yield* this.#rest();
      const k = kindAt(at);
      if (!k) continue;
      const id = idOf[at]!;
      if (cmd.do === "add") yield* this.#started(id, new Set(Object.keys(cmd.with ?? {})));
      const fills = [...(cmd.do === "move" ? (k.sets[cmd.by] ?? []) : []), ...again(k, cmd)];
      if (fills.length === 0) continue;
      const sets = yield* this.#copied(new Set([id]), k.name, k.name, fills);
      const values = this.#given.get(id)!;
      for (const [name, held] of sets)
        values.set(name, new Set([...(values.get(name) ?? []), ...held]));
    }

    const linked = new Set<string>();
    for (const id of touched) {
      yield* this.#rest();
      const kind = this.#fresh.get(id)?.kind ?? kindOf(id);
      for (const field of Object.values(c.kinds[kind]!.fields))
        if (field.ty.t === "link" || field.ty.t === "links")
          for (const to of this.#links(id, field.name)) linked.add(to);
    }
    yield* this.ensure(linked);
    yield* this.#sight(
      [...touched, ...linked].filter((id) => this.recs.has(id) || this.#fresh.has(id)),
    );

    const judged = new Map<string, Set<string>>();
    const { all, when } = checksOf(c);
    const judge: Judge = (check, ids) => {
      const key = String(check);
      const had = judged.get(key);
      if (had) for (const id of ids) had.add(id);
      else judged.set(key, new Set(ids));
    };
    // Commands of one sort read the same things, so they are asked about together: one at a time,
    // each would look through every record the others brought.
    const sorts = Map.groupBy(
      commands.flatMap((cmd, at) => {
        const k = kindAt(at);
        return k ? [{ id: idOf[at]!, cmd, k }] : [];
      }),
      ({ cmd, k }) =>
        JSON.stringify([
          k.name,
          cmd.do,
          cmd.do === "move" ? cmd.by : "",
          cmd.do === "edit" || cmd.do === "move" ? Object.keys(cmd.with ?? {}).toSorted() : [],
        ]),
    );
    for (const some of sorts.values()) {
      const { cmd, k } = some[0]!;
      const ids = new Set(some.map((one) => one.id));
      const sets = [...(cmd.do === "move" ? (k.sets[cmd.by] ?? []) : []), ...again(k, cmd)];
      for (const one of sets) yield* this.#formula(ids, one.node, k.name);
      const changed =
        cmd.do === "add" || cmd.do === "reverse"
          ? ["#", "stage", ...Object.keys(k.fields), ...Object.keys(k.facts)]
          : [
              ...(cmd.do === "move"
                ? ["stage", "stage_since", ...(k.d.moves?.[cmd.by]?.clears ?? [])]
                : []),
              "changed_at",
              ...Object.keys(cmd.with ?? {}),
              ...sets.map((one) => one.name),
              ...Object.values(k.fields).flatMap((f) => (f.d.type === "serial" ? [f.name] : [])),
            ];
      if (cmd.do === "add")
        for (const [n, check] of all.entries()) if (check.kind === k.name) judge(n, ids);
      for (const name of [...changed, ...whoSet(k, changed)])
        for (const { check, steps, from } of when.get(`${k.name}.${name}`) ?? []) {
          if (
            c.kinds[check.kind]!.d.posted &&
            check.kind !== k.name &&
            !(cmd.do === "reverse" && k.d.posted)
          )
            continue;
          yield* this.#rest(ids.size);
          judge(all.indexOf(check), yield* this.#back(ids, steps, from));
        }
      const step = cmd.do === "move" ? cmd.by : cmd.do;
      for (const rule of k.only[step] ?? []) yield* this.#follow(ids, rule.reads);
      yield* this.#shut(ids, k.name);
      if (cmd.do === "add" && k.same) {
        for (const id of ids) yield* this.#alike(new Set([id]), k.name, k.same.fields);
        if (k.same.where) {
          yield* this.#follow(ids, k.same.reads);
          yield* this.#follow(this.#of(k.name), k.same.reads);
        }
        yield* this.#sight(this.#of(k.name));
      }
    }
    for (const [at, cmd] of commands.entries()) {
      yield* this.#rest();
      const k = kindAt(at);
      if (!k) continue;
      const self = new Set([idOf[at]!]);
      if (cmd.do === "move" && k.makes[cmd.by]) {
        const mk = k.makes[cmd.by]!;
        const rows = mk.each ? yield* this.#each(self, k.name, mk.each) : undefined;
        const values = yield* this.#copied(rows ?? self, mk.each?.kind ?? k.name, mk.kind, mk.with);
        if (mk.each && rows) {
          values.set(mk.each.field, new Set([...rows].map((id) => JSON.stringify(id))));
          for (const { node } of mk.with) yield* this.#outside(self, k.name, node);
        }
        if (mk.link) {
          yield* this.#childrenOf(mk.kind, mk.link, self);
          yield* this.#sight(this.#linking(mk.kind, mk.link, self));
          values.set(mk.link, new Set([JSON.stringify(idOf[at])]));
        }
        const madeId = `${mk.kind}:made ${at}`;
        if (cmd.as !== undefined) as.set(`$${cmd.as}`, madeId);
        yield* this.#added(madeId, mk.kind, values, judge);
        if (mk.parts) {
          const { from, fromField, to, toField } = mk.parts;
          yield* this.#childrenOf(from, fromField, self);
          const parts = this.#linking(from, fromField, self);
          yield* this.#formula(parts, mk.parts.where, from);
          const copied = yield* this.#copied(parts, from, to, mk.parts.with);
          copied.set(toField, new Set([JSON.stringify(madeId)]));
          yield* this.#added(`${to}:made ${at}`, to, copied, judge);
        }
      }
      if (k.repeat?.every && cmd.do === "move" && cmd.as !== undefined && !k.makes[cmd.by])
        as.set(`$${cmd.as}`, `${k.name}:rep ${idOf[at]}`);
    }
    yield* this.#comingAgain(
      // A new one alone never brings its next: what is written beside it is looked at from there.
      commands.flatMap((cmd, at) =>
        (cmd.do === "edit" || cmd.do === "move") && kindAt(at) ? [idOf[at]!] : [],
      ),
      new Set([...touched, ...this.#fresh.keys()]),
      judge,
    );
    for (const [n, ids] of judged) {
      const check = all[Number(n)]!;
      if (ids.size === 0) continue;
      yield* this.#rest(ids.size);
      const k = c.kinds[check.kind]!;
      if (check.compares) {
        for (const fields of check.name === "apart" ? k.apart!.by : [k.unique!.fields])
          yield* this.#alike(ids, k.name, fields, alikeFields(k));
        yield* this.#follow(this.#of(k.name), check.reads);
        if (check.name === "unique" && k.unique?.takesOver) {
          const allOf = this.#of(k.name);
          for (const { name } of k.unique.takesOver)
            for (const { check: wCheck, steps, from } of when.get(`${k.name}.${name}`) ?? []) {
              if (c.kinds[wCheck.kind]!.d.posted && wCheck.kind !== k.name) continue;
              const hit = yield* this.#back(allOf, steps, from);
              yield* this.#follow(hit, wCheck.reads);
            }
          yield* this.#sight(allOf);
          yield* this.#shut(allOf, k.name);
        }
      } else yield* this.#follow(ids, check.reads);
    }
    const brought = new Map<string, Array<string>>();
    for (const cmd of asked)
      if (cmd.do === "add")
        for (const [field, text] of Object.entries(numbers[cmd.as ?? ""] ?? {})) {
          const key = `${cmd.kind}.${field}`;
          brought.set(key, [...(brought.get(key) ?? []), text]);
        }
    for (const [key, texts] of brought) {
      const [kind, field] = key.split(".") as [string, string];
      yield* this.numbered(kind, field, texts);
    }
    // A refusal names only records the asker can open, so that has to be known for each of them.
    if (!this.who.owner) yield* this.#sight([...this.recs.keys()]);
  }
}
type Reads<A> = Generator<
  Effect.Effect<ReadonlyArray<Record<string, unknown>> | void, SqlError.SqlError>,
  A,
  never
>;
