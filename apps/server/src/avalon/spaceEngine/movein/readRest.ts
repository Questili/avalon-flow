import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { companyMoney } from "../../work/companyProfile.ts";
import type { C } from "../lang.ts";
import { type Catalog, columnOf, tableOf } from "../store/catalog.ts";
import type { Source } from "../types.ts";
import { LEDGER, type OldTable } from "./ledger.ts";
import type { Back, Checked } from "./readBack.ts";
import type { OldWorld } from "./readOld.ts";

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
/** The id a name holds: all of it, or what stands between its first `:` and a `~`. */
const idIn = (text: string, worded: boolean) => (worded ? /^[^:]*:([^~]*)/.exec(text)?.[1] : text);

type Named = {
  readonly table: string;
  /** What tells one of its rows from another. */
  readonly row: string;
  readonly column: string;
  readonly worded: boolean;
  readonly rows: ReadonlyArray<{ readonly r: string | number; readonly v: string }>;
};

/** What the app's own rows (a task's chat, a pinned record, a file) name, before any is changed. */
export const readNames = Effect.fn("SpaceMovein.readNames")(function* (
  orgId: AvalonOrgId,
  tables: ReadonlyArray<OldTable>,
) {
  const sql = yield* SqlClient.SqlClient;
  const out: Array<Named> = [];
  const rowOf = new Map(
    (yield* sql<{ name: string; keys: string }>`SELECT l.name,
        'json_array(' || group_concat('"' || p.name || '"', ', ') || ')' AS keys
      FROM pragma_table_list l, pragma_table_info(l.name) p
      WHERE l.wr = 1 AND p.pk > 0 AND l.name GLOB 'avalon_*' GROUP BY l.name`).map((one) => [
      one.name,
      one.keys,
    ]),
  );
  for (const { name, columns } of tables) {
    const verdict = LEDGER[name];
    if (verdict?.is !== "stays" || !columns.includes("org_id")) continue;
    for (const [column, holds] of Object.entries(verdict.names ?? {})) {
      if (holds !== "id" && holds !== "word:id") continue;
      const row = rowOf.get(name) ?? "rowid";
      const rows = yield* sql.unsafe<Named["rows"][number]>(
        `SELECT ${row} AS r, ${quoted(column)} AS v FROM ${quoted(name)}
          WHERE org_id = ? AND ${quoted(column)} IS NOT NULL`,
        [orgId],
      );
      if (rows.length > 0)
        out.push({ table: name, row, column, worded: holds === "word:id", rows });
    }
  }
  return out;
});

/** Each of those names now, one by one: the record the old one became, or just what it was. */
export const namesNow = Effect.fn("SpaceMovein.namesNow")(function* (
  before: ReadonlyArray<Named>,
  old: OldWorld,
  back: Back,
) {
  const sql = yield* SqlClient.SqlClient;
  const became = new Map(
    old.wants.flatMap((want) =>
      want.old === null ? [] : [[want.old, back.idOf(want) ?? "nothing"] as const],
    ),
  );
  const wrong: Array<string> = [];
  let checked = 0;
  for (const { table, row, column, worded, rows } of before) {
    const now = new Map(
      (yield* sql.unsafe<Named["rows"][number]>(
        `SELECT ${row} AS r, ${quoted(column)} AS v FROM ${quoted(table)}`,
      )).map((one) => [one.r, one.v]),
    );
    for (const { r, v } of rows) {
      const id = idIn(v, worded);
      const to = id === undefined ? undefined : became.get(id);
      const wanted = to === undefined ? v : v.replace(id!, () => to);
      checked += 1;
      if (now.get(r) !== wanted)
        wrong.push(`${table}.${column} named ${v} and now says ${now.get(r)}, not ${wanted}`);
    }
  }
  return { checked, wrong } satisfies Checked;
});

/** Each link an old entry had to a doc, now on the doc. */
export const docLinksNow = Effect.fn("SpaceMovein.docLinksNow")(function* (
  orgId: AvalonOrgId,
  old: OldWorld,
  back: Back,
) {
  const sql = yield* SqlClient.SqlClient;
  const there = new Set(
    (yield* sql<{ doc: string; to: string }>`SELECT record_id AS doc, target AS "to"
      FROM avalon_doc_links WHERE org_id = ${orgId} AND kind = 'record'`).map(
      (one) => `${one.doc} ${one.to}`,
    ),
  );
  const became = new Map(old.wants.map((want) => [want.old, back.idOf(want)]));
  const wrong = old.docLinks.flatMap(({ doc, record }) =>
    there.has(`${doc} ${became.get(record)}`) ? [] : [`The doc ${doc} no longer names ${record}`],
  );
  return { checked: old.docLinks.length, wrong } satisfies Checked;
});

/** The count every number goes on from, worked out again from the old series and the numbers used. */
export const countersNow = Effect.fn("SpaceMovein.countersNow")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly old: OldWorld;
  readonly back: Back;
  /** The styles told to the owner, by list. */
  readonly told: ReadonlyArray<string>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, c, old, back, told } = input;
  const wrong: Array<string> = [];
  const wanted = new Map<string, number>();
  const least = (name: string, n: number) => wanted.set(name, Math.max(wanted.get(name) ?? 0, n));
  const calendar = (yield* companyMoney(orgId)).financialYearStartMonth === 1;
  const series = yield* sql<{ list: string; series: string; last: number }>`SELECT
      register_id AS list, series, last_seq AS last FROM avalon_number_series
    WHERE org_id = ${orgId}`;
  const rules = new Map(
    (yield* sql<{ list: string; prefix: string | null; width: number | null }>`SELECT
        register_id AS list, definition_json ->> '$.numbering.prefix' AS prefix,
        definition_json ->> '$.numbering.width' AS width
      FROM avalon_registers WHERE org_id = ${orgId}`).map((one) => [one.list, one]),
  );
  for (const kind of ["invoices", "quotes", "credit_notes", "receipts"]) {
    const pattern = String(c.kinds[kind]!.fields.number!.d.pattern);
    const [, prefix, year, zeros] = /^(.*?)\/(\{company_year\}\/)?\{(0+)\}$/.exec(pattern) ?? [];
    if (prefix === undefined || zeros === undefined) {
      wrong.push(`${kind}: its numbers are written ${pattern}`);
      continue;
    }
    const rule = rules.get(kind);
    if (rule?.prefix != null && (rule.prefix !== prefix || rule.width !== zeros.length))
      wrong.push(`${kind}: numbers were ${rule.prefix} with ${rule.width} digits, now ${pattern}`);
    const other = (what: string) => {
      if (!told.some((one) => one.startsWith(`${kind}|`)))
        wrong.push(`${kind}: ${what} is in another style, and that is said nowhere`);
    };
    for (const one of series) {
      if (one.list !== kind) continue;
      const cut = one.series.lastIndexOf("|");
      const [style, of] = [one.series.slice(0, Math.max(cut, 0)), one.series.slice(cut + 1)];
      if ((style === "" || style === prefix) && (of === "running") === (year === undefined))
        least(year === undefined ? `${kind}.number` : `${kind}.number.${of}`, one.last);
      else other(one.series);
    }
    for (const want of old.wants) {
      const number = want.kind === kind ? want.cells.get("number")?.value : null;
      if (typeof number !== "string" || number === "") continue;
      const rest = number.startsWith(prefix) ? number.slice(prefix.length) : "";
      const found =
        year === undefined
          ? /^[/-]()(\d{1,9})$/.exec(rest)
          : ((calendar ? /^[/-](\d{4})[/-](\d{1,9})$/.exec(rest) : null) ??
            /^[/-](?:\d{2})?(\d{2}-\d{2})[/-](\d{1,9})$/.exec(rest));
      const [first, second] = (found?.[1] ?? "").split("-").map(Number);
      if (found === null || (second !== undefined && (first! + 1) % 100 !== second)) other(number);
      else
        least(
          year === undefined ? `${kind}.number` : `${kind}.number.${found[1]}`,
          Number(found[2]),
        );
    }
  }
  for (const id of back.there.keys()) {
    const cut = id.lastIndexOf(":");
    least(id.slice(0, cut), Number(id.slice(cut + 1)));
  }
  const stored = new Map(
    (yield* sql<{ name: string; n: number }>`SELECT name, n FROM avalon_engine_counters
      WHERE org_id = ${orgId}`).map((one) => [one.name, one.n]),
  );
  for (const [name, n] of wanted)
    if (stored.get(name) !== n)
      wrong.push(`${name} would count on from ${stored.get(name) ?? 0}, not from ${n}`);
  for (const name of stored.keys())
    if (!wanted.has(name)) wrong.push(`${name} is counted, and nothing says so`);
  return { checked: wanted.size, wrong } satisfies Checked;
});

/** Each Space live with the definition that was checked, and only an archived list's paused. */
export const spacesNow = Effect.fn("SpaceMovein.spacesNow")(function* (
  orgId: AvalonOrgId,
  sources: ReadonlyArray<Source>,
  old: OldWorld,
) {
  const sql = yield* SqlClient.SqlClient;
  const wrong: Array<string> = [];
  const there = yield* sql<{ space: string; body: string; paused: number }>`SELECT s.space, v.body,
      s.paused FROM avalon_engine_spaces s
    JOIN avalon_engine_versions v ON v.org_id = s.org_id AND v.space = s.space AND v.version = s.live
    WHERE s.org_id = ${orgId}`;
  const meant = new Map(sources.map((one) => [one.space, one.body]));
  if (there.length !== meant.size)
    wrong.push(`${meant.size} Spaces were made, and ${there.length} are live`);
  for (const one of there) {
    if (meant.get(one.space) !== one.body)
      wrong.push(`The Space ${one.space} isn't the one that was checked`);
    if ((one.paused === 1) !== old.archived.includes(one.space))
      wrong.push(`The Space ${one.space} is ${one.paused === 1 ? "" : "not "}paused`);
  }
  return { checked: there.length, wrong } satisfies Checked;
});

const SUMS = [
  ["invoices", "typed_total"],
  ["quotes", "typed_total"],
  ["credit_notes", "amount"],
  ["advances", "amount"],
  ["payments", "amount"],
  ["expenses", "amount"],
  ["money_out", "amount"],
  ["subscriptions", "amount"],
  ["budgets", "limit"],
  ["bank_lines", "amount"],
] as const;

/** Each money list's total by currency: from the old rows, and as the new table itself adds it up. */
export const totalsNow = Effect.fn("SpaceMovein.totalsNow")(function* (
  orgId: AvalonOrgId,
  catalog: Catalog,
  old: OldWorld,
) {
  const sql = yield* SqlClient.SqlClient;
  const totals: Array<{ what: string; currency: string; minor: string }> = [];
  const wrong: Array<string> = [];
  for (const [kind, field] of SUMS) {
    const table = catalog.get(kind)!;
    const sums = new Map<string, number>();
    for (const want of old.wants) {
      const value = want.kind === kind && want.gone === null ? want.cells.get(field)?.value : null;
      if (typeof value === "number") sums.set(want.cur, (sums.get(want.cur) ?? 0) + value);
    }
    const now = new Map(
      (yield* sql.unsafe<{ cur: string; total: number }>(
        `SELECT t.cur, SUM(t.${columnOf(table.live.get(field)!.field)}) AS total
          FROM ${tableOf(table.kind)} t JOIN avalon_engine_ids i ON i.rid = t.rid
          WHERE i.org_id = ? AND t.gone_at IS NULL
            AND t.${columnOf(table.live.get(field)!.field)} IS NOT NULL GROUP BY t.cur ORDER BY t.cur`,
        [orgId],
      )).map((one) => [one.cur, one.total]),
    );
    for (const cur of new Set([...sums.keys(), ...now.keys()])) {
      if (sums.get(cur) !== now.get(cur))
        wrong.push(`${kind}: ${cur} ${sums.get(cur) ?? 0} before, ${now.get(cur) ?? 0} now`);
      totals.push({ what: kind, currency: cur, minor: String(now.get(cur) ?? 0) });
    }
  }
  return { checked: totals.length, wrong, totals };
});
