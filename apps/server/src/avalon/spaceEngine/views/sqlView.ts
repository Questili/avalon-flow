import type {
  AvalonEngineViewFilter,
  AvalonEngineViewSort,
} from "@t3tools/contracts/avalonEngineViews";

import type { CompanyDetails } from "../companyDetails.ts";
import { kindOfId } from "../engine.ts";
import { ANY, type C, type CList, type T } from "../lang.ts";
import { placesOf, whole } from "../reader.ts";
import * as Sight from "../sight.ts";
import {
  counted,
  Query,
  SHOWN,
  type After,
  type Bound,
  type Called,
  type Col,
  type Names,
  type Statement,
} from "../sql.ts";
import type { Behind, Who } from "../types.ts";

export interface ViewListAsk {
  /** Everyone by name, for a search. */
  readonly people?: ReadonlyArray<Called>;
  readonly org: string;
  readonly kind: string;
  readonly list?: string | undefined;
  /** The records a figure counts, in the order `sortedAs` has. */
  readonly behind?: Behind | undefined;
  readonly sortedAs?: CList | undefined;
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
  const { kind } = ask;
  const k = c.kinds[kind];
  if (!k) return undefined;

  const column = (name: string) => q.column(kind, name);
  const def =
    ask.list === undefined ? undefined : c.lists.find((l) => l.id === ask.list && l.kind === kind);
  if (ask.list !== undefined && !def) return undefined;
  const listed = def && q.listed(def);
  if (def && !listed) return undefined;
  const behind = ask.behind && q.behind(ask.behind, kind);
  if (ask.behind && !behind) return undefined;

  const ordered = def ?? ask.sortedAs;
  const sortName = ask.sort?.name ?? (ordered && Sight.usualSort(c, who, ordered));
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

  const pushedFilters: Array<{ readonly filter: AvalonEngineViewFilter; readonly col: Col }> = [];
  const restFilters: Array<{ readonly filter: AvalonEngineViewFilter; readonly col: Col }> = [];
  for (const entry of filters) {
    const col = entry.col!;
    if (col.node.op === "field" && col.all && entry.filter.currency === undefined) {
      pushedFilters.push({ filter: entry.filter, col });
    } else {
      restFilters.push({ filter: entry.filter, col });
    }
  }

  const filterSql = (
    filter: AvalonEngineViewFilter,
    col: Col,
    place: {
      readonly a: string;
      readonly kind: string;
      readonly ready: ReadonlyMap<string, string>;
    },
  ): string => {
    const ty = col.node.ty;
    const text = q.given(col, place);
    const open = q.open(col, place);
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
          if (Number.isFinite(parsed)) plain.push(q.bind(whole(parsed, placesOf(ty))));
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
        // Dates are stored as ISO YYYY-MM-DD or YYYY-MM-DDTHH:MM..., so direct bounds match day
        // semantics while remaining index-seekable.
        parts.push(
          `${text} IS NOT NULL`,
          filter.from !== undefined && `${text} >= ${q.bind(filter.from.slice(0, 10))}`,
          filter.before !== undefined && `${text} < ${q.bind(filter.before.slice(0, 10))}`,
        );
      }
    }

    if (filter.min !== undefined || filter.max !== undefined || filter.currency !== undefined) {
      if (ty.t !== "num" && ty.t !== "money") parts.push("0");
      else if (isBag(ty)) {
        const minBound =
          filter.min === undefined ? undefined : q.bind(whole(filter.min, placesOf(ty)));
        const maxBound =
          filter.max === undefined ? undefined : q.bind(whole(filter.max, placesOf(ty)));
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
        const minBound =
          filter.min === undefined ? undefined : q.bind(whole(filter.min, placesOf(ty)));
        const maxBound =
          filter.max === undefined ? undefined : q.bind(whole(filter.max, placesOf(ty)));
        if (filter.currency !== undefined && ty.t === "money") {
          if (ty.cur === "home") {
            if (filter.currency !== ask.homeCurrency) parts.push("0");
          } else {
            parts.push(`${q.currency(kind, place.a, ty.cur)} = ${q.bind(filter.currency)}`);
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

  const needs = [
    ...(behind?.needs ?? []),
    ...(def?.where && listed ? [{ node: def.where, lens: listed.lens }] : []),
    ...[sort, group, total, ...restFilters.map((f) => f.col)].flatMap((col) =>
      col ? [{ node: col.node, lens: col.lens }] : [],
    ),
  ];

  const src = q.from(
    kind,
    (a) => {
      const plain = { a, kind, ready: new Map<string, string>() };
      return [
        q.live(kind, a, who.owner ? undefined : SHOWN, !ask.linked),
        ...q.narrowed(kind, a, {
          holds: def?.where && listed ? [{ node: def.where, lens: listed.lens }] : [],
          many: !ask.linked,
        }),
        ask.linked &&
          fromKind !== undefined &&
          q.linksTo(
            kind,
            ask.linked.field,
            a,
            `(SELECT rid FROM avalon_engine_ids WHERE id = ${q.bind(ask.linked.to)} AND kind = ${q.bind(names.kind(fromKind))})`,
          ),
        linkCol && q.open(linkCol, plain),
        ...q.searched(kind, a, ask.search, ask.people),
        ...pushedFilters.map((f) => filterSql(f.filter, f.col, plain)),
      ];
    },
    needs,
  );
  const at = src.place;

  const conditions = joined([
    listed?.grants && q.through(listed.grants, kind, at.a),
    behind?.grants && q.through(behind.grants, kind, at.a),
    behind?.holds(at),
    listed && def?.where && `COALESCE(${q.expr(def.where, at, { lens: listed.lens })}, 0)`,
    ...restFilters.map((f) => filterSql(f.filter, f.col, at)),
  ]);

  const groupExpr = (): string => {
    if (!group) return "NULL";
    const raw = q.given(group, at);
    return group.node.ty.t === "date" ? `substr(${raw}, 1, 10)` : raw;
  };

  const down = (ask.sort ?? ordered)?.down === true;
  const ty = total?.node.ty;
  const path = ty?.t === "money" ? ty.cur : "home";
  const order = `ORDER BY s IS NULL, s ${down ? "DESC" : "ASC"}, rid`;

  const pageSource = (() => {
    if (sort?.node.ty.t === "person") {
      const org = q.bind(ask.org);
      const raw = q.given(sort, at);
      const p = q.alias();
      const sp = q.alias();
      const sa = q.alias();
      return `SELECT ${p}.rid AS rid, CASE WHEN ${p}.raw_s IS NULL THEN NULL ELSE COALESCE(${sp}.display_name, ${sa}.display_name, ${p}.raw_s) END AS s FROM (SELECT ${at.a}.rid AS rid, ${raw} AS raw_s ${src.from} AND ${conditions}) ${p} LEFT JOIN avalon_people ${sp} ON ${sp}.person_id = ${p}.raw_s AND ${sp}.org_id = ${org} LEFT JOIN avalon_agents ${sa} ON ${sa}.agent_id = ${p}.raw_s AND ${sa}.org_id = ${org}`;
    }
    return `SELECT ${at.a}.rid AS rid, ${sort ? q.given(sort, at) : "NULL"} AS s ${src.from} AND ${conditions}`;
  })();

  const sumsSelect = `SELECT ${[
    `${groupExpr()} AS g`,
    `${total ? q.given(total, at) : "0"} AS v`,
    `${path !== "home" && path !== "each" ? q.currency(kind, at.a, path) : "NULL"} AS k`,
    `${(total && q.open(total, at)) ?? "1"} AS o`,
  ].join(", ")} ${src.from} AND ${conditions}`;

  const page = `SELECT rid, s FROM (${pageSource}) WHERE ${q.after(after, down)} ${order} LIMIT ${q.bind(size + 1)}`;
  const withClauses = [...src.ctes, `matches AS NOT MATERIALIZED (${sumsSelect})`].join(", ");
  return {
    asked: q.done(
      `WITH ${withClauses} SELECT row_number() OVER (${order}) AS place, rid, s, NULL AS g, NULL AS k, NULL AS n, NULL AS filled, NULL AS open, NULL AS v FROM (${page}) UNION ALL ${counted(path)}`,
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
