import type { AvalonEngineViewFilter, AvalonEngineViewSort } from "@t3tools/contracts";

import type { CompanyDetails } from "../companyDetails.ts";
import { kindOfId } from "../engine.ts";
import { ANY, type C, type CGrant, type CList, type Node, type T } from "../lang.ts";
import { placesOf } from "../reader.ts";
import * as Sight from "../sight.ts";
import { Query, type After, type Bound, type Names, type Statement } from "../sql.ts";
import type { Who } from "../types.ts";

type Grants = ReadonlyArray<CGrant>;
type Lens = { readonly id: string; readonly only: Sight.Lens; readonly named?: true };
type Col = {
  readonly node: Node;
  readonly grants: Grants;
  readonly lens: Lens | undefined;
  readonly all: boolean;
};

export interface ViewListAsk {
  readonly org: string;
  readonly kind: string;
  readonly list?: string | undefined;
  readonly linked?: { readonly field: string; readonly to: string } | undefined;
  readonly search?: string | undefined;
  readonly filters?: ReadonlyArray<AvalonEngineViewFilter> | undefined;
  readonly sort?: AvalonEngineViewSort | undefined;
  /** Absent uses the list default; null means explicitly ungrouped; string groups by column. */
  readonly group?: string | null | undefined;
  readonly homeCurrency: string;
  readonly company?: CompanyDetails | undefined;
}

export interface ViewListPlan {
  readonly asked: Statement;
  readonly group: { readonly name: string; readonly ty: T } | undefined;
  readonly total: { readonly ty: T } | undefined;
}

const ALL: Sight.Lens = new Map();
const SHOWN: Lens = { id: "shown", only: ALL };
const LISTS: ReadonlySet<string> = new Set(["people", "texts", "links", "files"]);
const isBag = (ty: T) => ty.t === "money" && ty.cur === "each";
const joined = (parts: ReadonlyArray<string | undefined | false>) =>
  parts.filter(Boolean).join(" AND ") || "1";

/**
 * Builds a single-pass viewer-scoped SQL query for a list view: search, filters on any field
 * (choices, people, links, days, amounts, numbers, text, yesno, blank), grouping, sorting, keyset
 * paging, and exact counts/totals over all matches. Hidden fields never match or influence order.
 */
export function buildViewListSql(
  c: C,
  names: Names,
  who: Who,
  moment: string,
  currencies: ReadonlyArray<string>,
  ask: ViewListAsk,
  after: After | undefined,
  size: number,
): ViewListPlan | undefined {
  const q = new Query(c, names, who, moment, currencies, {
    ...ask.company,
    home_currency: ask.homeCurrency,
  });
  const mine: Lens | undefined = who.owner ? undefined : SHOWN;
  const { kind } = ask;
  const k = c.kinds[kind];
  if (!k) return undefined;

  const lensFor = (node: Node, atKind: string): { readonly lens: Lens | undefined } | undefined => {
    if (who.owner) return { lens: undefined };
    const only = Sight.lensOf(c, who, node, atKind);
    if (!only) return undefined;
    const narrowed = [...only].flatMap(([top, grants]) => {
      const every = Sight.grantsOf(c, who, top);
      return grants.length < every.length
        ? [`${top}:${grants.map((g) => every.indexOf(g)).join()}`]
        : [];
    });
    return { lens: narrowed.length === 0 ? mine : { id: narrowed.join(";"), only } };
  };

  const through = (grants: Grants, atKind: string, a: string): string | undefined => {
    const held = c.kinds[atKind]!;
    const blocked = (held.follows ?? []).map((field) => {
      const ty = held.fields[field]!.ty;
      if (ty.t !== "link") return undefined;
      const p = q.alias();
      const seen = through(Sight.grantsOf(c, who, ty.to), ty.to, p);
      if (seen === undefined) return undefined;
      return `NOT EXISTS (SELECT 1 FROM ${names.table(ty.to)} ${p} WHERE ${p}.rid = ${a}.${names.column(atKind, field)} AND NOT ${seen})`;
    });
    const own = () => {
      if (held.part) {
        const p = q.alias();
        const up = through(grants, held.part.to, p);
        return `EXISTS (SELECT 1 FROM ${names.table(held.part.to)} ${p} WHERE ${joined([
          `${p}.rid = ${a}.${names.column(atKind, held.part.field)}`,
          up,
        ])})`;
      }
      if (grants.length === 0) return "0";
      if (grants.some((g) => !g.see)) return undefined;
      const at = { a, kind: atKind, ready: new Map() };
      return `(${grants.map((g) => `COALESCE(${q.expr(g.see!, at, {})}, 0)`).join(" OR ")})`;
    };
    const parts = [...blocked, own()].filter((part) => part !== undefined);
    return parts.length === 0 ? undefined : `(${parts.join(" AND ")})`;
  };

  const column = (name: string): Col | undefined => {
    const known =
      k.fields[name] ||
      k.values[name] ||
      k.facts?.[name] ||
      (name === "stage" && k.stages.length > 0);
    if (!known) return undefined;
    const node = q.node(kind, name);
    if (who.owner) return { node, grants: [], lens: undefined, all: true };
    const every = Sight.grantsOf(c, who, kind);
    const grants = every.filter(
      (g) =>
        Sight.shows(c, g, kind, name) &&
        (!k.values[name] || Sight.wayOf(c, who, g, kind, name) !== undefined),
    );
    if (grants.length === 0) return undefined;
    return { node, grants, lens: SHOWN, all: grants.length === every.length };
  };

  const openOf = (col: Col, at: { readonly a: string; readonly kind: string }) =>
    col.all ? undefined : through(col.grants, at.kind, at.a);

  const givenOf = (
    col: Col,
    at: { readonly a: string; readonly kind: string; readonly ready: ReadonlyMap<string, string> },
  ) => {
    const text = q.output(col.node, at, { lens: col.lens });
    const open = openOf(col, at);
    return open === undefined ? text : `(CASE WHEN ${open} THEN ${text} END)`;
  };

  const listedOf = (def: CList) => {
    if (!Sight.listOpen(c, who, def)) return undefined;
    const have = def.where && lensFor(def.where, def.kind);
    const top = Sight.topKind(c, def.kind);
    return { grants: have?.lens?.only.get(top), lens: have?.lens };
  };

  const linksTo = (field: string, a: string, rid: string) => {
    if (!k.fields[field]!.d.many) return `${a}.${names.column(kind, field)} = ${rid}`;
    return `${a}.rid IN (SELECT from_rid FROM avalon_engine_links WHERE to_rid = ${rid} AND field = ${q.bind(names.field(kind, field))})`;
  };

  const def =
    ask.list === undefined ? undefined : c.lists.find((l) => l.id === ask.list && l.kind === kind);
  if (ask.list !== undefined && !def) return undefined;
  const listed = def && listedOf(def);
  if (def && !listed) return undefined;

  // A list's own order by a link would keep records with the same hidden link together, and one
  // by amounts in several currencies has no order: such a list comes in the order it was added.
  const usual = def?.sort === undefined ? undefined : q.node(kind, def.sort).ty;
  const ordered =
    usual !== undefined &&
    !isBag(usual) &&
    (who.owner || (usual.t !== "link" && usual.t !== "links"));
  const sortName = ask.sort?.name ?? (ordered ? def?.sort : undefined);
  const sort = sortName === undefined ? undefined : column(sortName);
  const groupName = typeof ask.group === "string" ? ask.group : undefined;
  const group = groupName === undefined ? undefined : column(groupName);
  const total = def?.total === undefined ? undefined : column(def.total);
  const filters = (ask.filters ?? []).map((filter) => ({ filter, col: column(filter.name) }));
  if (sortName !== undefined && !sort) return undefined;
  if (groupName !== undefined && !group) return undefined;
  if (filters.some((f) => !f.col)) return undefined;

  const linkedTy = ask.linked && k.fields[ask.linked.field]?.ty;
  const linkCol = ask.linked && column(ask.linked.field);
  if (ask.linked && ((linkedTy?.t !== "link" && linkedTy?.t !== "links") || !linkCol))
    return undefined;
  const fromKind =
    ask.linked && (linkedTy?.t === "link" || linkedTy?.t === "links")
      ? linkedTy.to === ANY
        ? kindOfId(ask.linked.to)
        : linkedTy.to
      : undefined;
  if (fromKind !== undefined && !c.kinds[fromKind]) return undefined;

  const searchClauses = (a: string): ReadonlyArray<string> => {
    const words =
      (ask.search ?? "")
        .normalize("NFC")
        .match(/[\p{L}\p{N}\p{M}\p{Co}]+/gu)
        ?.slice(0, 8) ?? [];
    if (words.length === 0) return ask.search?.trim() ? ["0"] : [];
    const fields = Object.values(k.fields)
      .filter((f) => f.ty.t === "text" || f.ty.t === "texts")
      .flatMap((f) => {
        const have = column(f.name);
        if (!have) return [];
        return [{ number: names.field(kind, f.name), gate: openOf(have, { a, kind }) }];
      });
    if (fields.length === 0) return ["0"];
    return words.map((word) => {
      const w = q.alias();
      const open = fields.map(({ number, gate }) =>
        gate === undefined
          ? `${w}.field = ${q.bind(number)}`
          : `(${w}.field = ${q.bind(number)} AND ${gate})`,
      );
      const correlated = fields.some((f) => f.gate !== undefined);
      const hits = `SELECT ${w}.rid FROM avalon_engine_words f JOIN avalon_engine_words_of ${w} ON ${w}.word_id = f.rowid WHERE avalon_engine_words MATCH ${q.bind(`"${word}"*`)} AND ${w}.kind = ${q.bind(names.kind(kind))} AND (${open.join(" OR ")})`;
      return correlated ? `EXISTS (${hits} AND ${w}.rid = ${a}.rid)` : `${a}.rid IN (${hits})`;
    });
  };

  const needs = [
    ...(def?.where && listed ? [{ node: def.where, lens: listed.lens }] : []),
    ...[sort, group, total, ...filters.map((f) => f.col)].flatMap((col) =>
      col ? [{ node: col.node, lens: col.lens }] : [],
    ),
  ];

  const src = q.from(
    kind,
    (a) => [
      q.live(kind, a, mine),
      ask.linked &&
        fromKind !== undefined &&
        linksTo(
          ask.linked.field,
          a,
          `(SELECT rid FROM avalon_engine_ids WHERE id = ${q.bind(ask.linked.to)} AND kind = ${q.bind(names.kind(fromKind))})`,
        ),
      linkCol && openOf(linkCol, { a, kind }),
      ...searchClauses(a),
    ],
    needs,
  );
  const at = src.place;

  const filterSql = (filter: AvalonEngineViewFilter, col: Col): string => {
    const ty = col.node.ty;
    const text = givenOf(col, at);
    const open = openOf(col, at);
    const isList = LISTS.has(ty.t);
    const blankExpr = isList
      ? `(${text} IS NULL OR ${text} = '[]')`
      : isBag(ty)
        ? `(${text} IS NULL OR ${text} = '{}')`
        : `${text} IS NULL`;
    const filledExpr = isList
      ? `(${text} IS NOT NULL AND ${text} <> '[]')`
      : isBag(ty)
        ? `(${text} IS NOT NULL AND ${text} <> '{}')`
        : `${text} IS NOT NULL`;

    const parts: Array<string | undefined | false> = [open];

    if (filter.blank === true) parts.push(blankExpr);
    if (filter.blank === false) parts.push(filledExpr);

    if (filter.is !== undefined && filter.is.length > 0) {
      const ways: Array<string> = [];
      if (filter.is.includes(null)) ways.push(blankExpr);
      const plain: Array<string> = [];
      for (const value of filter.is) {
        if (value === null) continue;
        if (ty.t === "bool") {
          const lower = value.toLowerCase();
          if (lower === "true" || lower === "yes" || lower === "1") plain.push("1");
          else if (lower === "false" || lower === "no" || lower === "0") plain.push("0");
        } else if (ty.t === "num" || (ty.t === "money" && !isBag(ty))) {
          const parsed = Number(value);
          if (Number.isFinite(parsed)) plain.push(q.bind(Math.round(parsed * 10 ** placesOf(ty))));
        } else {
          plain.push(q.bind(value));
        }
      }
      if (plain.length > 0) {
        ways.push(
          isList
            ? `EXISTS (SELECT 1 FROM json_each(COALESCE(${text}, '[]')) WHERE value IN (${plain.join(", ")}))`
            : `COALESCE(${text} IN (${plain.join(", ")}), 0)`,
        );
      }
      parts.push(ways.length === 0 ? "0" : `(${ways.join(" OR ")})`);
    }

    if (filter.contains !== undefined) {
      const needle = q.bind(filter.contains);
      if (ty.t === "texts")
        parts.push(
          `EXISTS (SELECT 1 FROM json_each(COALESCE(${text}, '[]')) WHERE instr(lower(value), lower(${needle})) > 0)`,
        );
      else if (ty.t === "text")
        parts.push(`instr(lower(COALESCE(${text}, '')), lower(${needle})) > 0`);
      else parts.push("0");
    }

    if (filter.from !== undefined || filter.before !== undefined) {
      if (ty.t !== "date") parts.push("0");
      else {
        const day = `substr(${text}, 1, 10)`;
        parts.push(
          `${text} IS NOT NULL`,
          filter.from !== undefined && `${day} >= ${q.bind(filter.from)}`,
          filter.before !== undefined && `${day} < ${q.bind(filter.before)}`,
        );
      }
    }

    if (filter.min !== undefined || filter.max !== undefined || filter.currency !== undefined) {
      if (ty.t !== "num" && ty.t !== "money") parts.push("0");
      else if (isBag(ty)) {
        const scale = 10 ** placesOf(ty);
        const minBound =
          filter.min === undefined ? undefined : q.bind(Math.round(filter.min * scale));
        const maxBound =
          filter.max === undefined ? undefined : q.bind(Math.round(filter.max * scale));
        if (filter.currency !== undefined) {
          const cur = q.bind(filter.currency);
          const val = `(SELECT e.value FROM json_each(${text}) e WHERE e.key = ${cur})`;
          parts.push(
            `${text} IS NOT NULL`,
            `EXISTS (SELECT 1 FROM json_each(${text}) e WHERE e.key = ${cur})`,
            minBound !== undefined && `${val} >= ${minBound}`,
            maxBound !== undefined && `${val} <= ${maxBound}`,
          );
        } else {
          const cond = joined([
            minBound !== undefined && `e.value >= ${minBound}`,
            maxBound !== undefined && `e.value <= ${maxBound}`,
          ]);
          parts.push(
            `${text} IS NOT NULL`,
            `EXISTS (SELECT 1 FROM json_each(${text}) e WHERE ${cond})`,
          );
        }
      } else {
        const scale = 10 ** placesOf(ty);
        const minBound =
          filter.min === undefined ? undefined : q.bind(Math.round(filter.min * scale));
        const maxBound =
          filter.max === undefined ? undefined : q.bind(Math.round(filter.max * scale));
        if (filter.currency !== undefined && ty.t === "money") {
          if (ty.cur === "home") {
            if (filter.currency !== ask.homeCurrency) parts.push("0");
          } else {
            parts.push(`${q.currency(kind, at.a, ty.cur)} = ${q.bind(filter.currency)}`);
          }
        }
        parts.push(
          `${text} IS NOT NULL`,
          minBound !== undefined && `${text} >= ${minBound}`,
          maxBound !== undefined && `${text} <= ${maxBound}`,
        );
      }
    }

    return joined(parts);
  };

  const conditions = joined([
    listed?.grants && through(listed.grants, kind, at.a),
    listed && def?.where && `COALESCE(${q.expr(def.where, at, { lens: listed.lens })}, 0)`,
    ...filters.map((f) => filterSql(f.filter, f.col!)),
  ]);

  const sortExpr = (): string => {
    if (!sort) return "NULL";
    const raw = givenOf(sort, at);
    if (sort.node.ty.t === "person") {
      const org = q.bind(ask.org);
      return `(CASE WHEN ${raw} IS NULL THEN NULL ELSE COALESCE((SELECT display_name FROM avalon_people WHERE org_id = ${org} AND person_id = ${raw} UNION ALL SELECT display_name FROM avalon_agents WHERE org_id = ${org} AND agent_id = ${raw} LIMIT 1), ${raw}) END)`;
    }
    return raw;
  };

  const groupExpr = (): string => {
    if (!group) return "NULL";
    const raw = givenOf(group, at);
    return group.node.ty.t === "date" ? `substr(${raw}, 1, 10)` : raw;
  };

  const down = (ask.sort ?? def)?.down === true;
  const ty = total?.node.ty;
  const path = ty?.t === "money" ? ty.cur : "home";
  const found = `${src.with}SELECT ${[
    `${at.a}.rid AS rid`,
    `${sortExpr()} AS s`,
    `${groupExpr()} AS g`,
    `${total ? givenOf(total, at) : "0"} AS v`,
    `${path !== "home" && path !== "each" ? q.currency(kind, at.a, path) : "NULL"} AS k`,
    `${(total && openOf(total, at)) ?? "1"} AS o`,
  ].join(", ")} ${src.from} AND ${conditions}`;

  const afterSql = (cursor: After | undefined) => {
    if (!cursor) return "1";
    const rid = q.bind(cursor.rid);
    if (cursor.v === null)
      return down ? `(s IS NULL AND rid > ${rid})` : `(s IS NOT NULL OR rid > ${rid})`;
    const v = q.bind(typeof cursor.v === "bigint" ? Number(cursor.v) : cursor.v);
    return down
      ? `(s < ${v} OR s IS NULL OR (s = ${v} AND rid > ${rid}))`
      : `(s > ${v} OR (s = ${v} AND rid > ${rid}))`;
  };

  const order = `ORDER BY s ${down ? "DESC" : "ASC"}, rid`;
  const page = `SELECT rid, s FROM matches WHERE ${afterSql(after)} ${order} LIMIT ${q.bind(size + 1)}`;
  const tally = "COUNT(*) AS n, COUNT(v) AS filled, COALESCE(SUM(o), 0) AS open";
  const sums =
    path === "each"
      ? `SELECT NULL, NULL, NULL, g, NULL AS k, ${tally}, 0 AS v FROM matches GROUP BY g UNION ALL SELECT NULL, NULL, NULL, g, e.key, 0, 0, 0, CAST(SUM(e.value) AS TEXT) FROM matches, json_each(matches.v) e GROUP BY g, e.key`
      : `SELECT NULL, NULL, NULL, g, k, ${tally}, CAST(SUM(v) AS TEXT) AS v FROM matches GROUP BY g, k`;

  return {
    asked: q.done(
      `WITH matches AS MATERIALIZED (${found}) SELECT row_number() OVER (${order}) AS place, rid, s, NULL AS g, NULL AS k, NULL AS n, NULL AS filled, NULL AS open, NULL AS v FROM (${page}) UNION ALL ${sums}`,
    ),
    group: group && groupName !== undefined ? { name: groupName, ty: group.node.ty } : undefined,
    total: total && { ty: total.node.ty },
  };
}

export function decodeViewCursor(cursor: string, asked: string): After | undefined {
  try {
    const [from, v, rid] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as [
      unknown,
      unknown,
      unknown,
    ];
    const plain = v === null || typeof v === "string" || typeof v === "number";
    return from === asked && plain && Number.isSafeInteger(rid)
      ? { v: v as Bound, rid: rid as number }
      : undefined;
  } catch {
    return undefined;
  }
}

export function encodeViewCursor(after: After, asked: string): string {
  return Buffer.from(JSON.stringify([asked, after.v, after.rid])).toString("base64url");
}
