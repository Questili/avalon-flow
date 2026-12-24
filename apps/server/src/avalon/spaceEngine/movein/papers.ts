import { STORED_ID, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { LeftOut } from "../compare/left.ts";
import { cx, run, type Rec, type State } from "../engine.ts";
import type { C } from "../lang.ts";
import type { Checked } from "./readBack.ts";

const PARTS = { invoices: ["lines", "invoice"], quotes: ["quote_lines", "quote"] } as const;

/**
 * Held against the old rows themselves, not against either reading of them: what an invoice or
 * quote comes to, the tax and the rates its last page printed, each line with its code, and every
 * file an entry had. Printing it again has to say the same, and an old page may never go missing.
 */
export const papersNow = Effect.fn("SpaceMovein.papersNow")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly c: C;
  readonly state: State;
  readonly leftOut: ReadonlyArray<LeftOut>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, c, state, leftOut } = input;
  const wrong: Array<string> = [];
  let checked = 0;
  const x = cx(c, state);
  const recs = new Map<string, Rec>(
    (["invoices", "quotes"] as const).flatMap((kind) =>
      (state.by[kind] ?? []).map((rec) => [rec.id, rec] as const),
    ),
  );
  const of = (rec: Rec, value: string) => run(x, c.kinds[rec.kind]!.values[value]!.node, rec);
  const kept = new Set(leftOut.flatMap((one) => (one.topic === "lines_total" ? one.ids : [])));
  const rows = yield* sql<{
    old: string;
    id: string;
    key: string;
    amount: number | null;
    currency: string | null;
    given: string | null;
    total: number | null;
    tax: number | null;
    printedIn: string | null;
    rates: string | null;
  }>`SELECT r.record_id AS old, i.id, r.key, r.amount_minor AS amount, r.currency,
      (SELECT j.given_json FROM avalon_doc_jobs j
        WHERE j.org_id = r.org_id AND j.given_json IS NOT NULL
          AND (j.entry_record_id IN (r.record_id, i.id)
            OR j.worker_id = 'typed-invoice:' || r.record_id)
        ORDER BY j.outcome_json IS NULL, j.created_at DESC, j.worker_id DESC LIMIT 1) AS given,
      f.total_minor AS total, f.tax_minor AS tax, f.currency AS "printedIn",
      (SELECT group_concat(DISTINCT CASE t.value ->> '$.name' WHEN 'CGST' THEN 2 ELSE 1 END
          * CAST(t.value ->> '$.rate' AS REAL)) FROM json_each(f.taxes_json) t
        WHERE t.value ->> '$.name' NOT IN ('SGST', 'UTGST')) AS rates
    FROM avalon_records r JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
      JOIN avalon_engine_ids i ON i.rid = m.rid
      LEFT JOIN avalon_doc_job_figures f ON f.org_id = r.org_id AND f.worker_id = (
        SELECT l.worker_id FROM avalon_doc_job_figures l
        WHERE l.org_id = r.org_id AND l.entry_record_id = r.record_id
        ORDER BY l.rendered_at DESC, l.worker_id DESC LIMIT 1)
    WHERE r.org_id = ${orgId} AND r.register_id IN ('invoices', 'quotes')
    ORDER BY r.key`;
  for (const row of rows) {
    const rec = recs.get(row.id);
    if (rec === undefined) {
      wrong.push(`${row.key} has no invoice or quote to hold its page`);
      continue;
    }
    const is = (what: string, has: unknown, wanted: unknown) => {
      checked += 1;
      if (has !== wanted) wrong.push(`${row.key} would print ${what} ${has}, and it is ${wanted}`);
    };
    if (row.amount !== null) is("a total of", of(rec, "total"), row.amount);
    const printed = row.total !== null && row.total === row.amount && row.printedIn === rec.cur;
    if (printed) is("a tax of", of(rec, "tax"), row.tax);
    const [kind, up] = PARTS[rec.kind as keyof typeof PARTS];
    const lines = state.by[kind]!.filter((line) => line.f[up] === rec.id);
    if (printed && row.rates !== null) {
      const rates = new Set(
        lines.length === 0
          ? [of(rec, "one_rate")]
          : lines.map((line) => of(line, "taxed_at")).filter((rate) => rate !== 0),
      );
      is(
        "tax rates of",
        [...rates].toSorted().join(", "),
        row.rates.split(",").map(Number).toSorted().join(", "),
      );
    }
    if (row.given === null || kept.has(row.old)) continue;
    const given = yield* sql<{ what: string | null; code: string | null }>`SELECT
        l.value ->> '$.description' AS what, l.value ->> '$.sac' AS code
      FROM json_each(${row.given}, '$.lines') l ORDER BY l.key`;
    is("a number of lines of", lines.length, given.length);
    if (lines.length !== given.length) continue;
    for (const [at, line] of given.entries()) {
      is("the line", lines[at]!.f.what, line.what);
      if (line.code !== null) is("the HSN or SAC code", lines[at]!.f.code, line.code);
    }
  }

  // An old file by its id, wherever the entry kept it: in a field, on a page made of it, in a comment.
  // CROSS JOIN holds the order: left to itself SQLite tries every page's file with every record.
  const files = yield* sql<{ key: string; file: string; there: number }>`
    WITH had (record_id, file) AS (
      SELECT r.record_id, v.atom FROM avalon_records r, json_tree(r.fields_json) v
        WHERE r.org_id = ${orgId} AND v.type = 'text' AND v.atom GLOB ${`${STORED_ID.attachmentDash}*`}
      UNION SELECT m.old_id, v.file_attachment_id FROM avalon_doc_jobs j
        CROSS JOIN avalon_engine_ids i ON i.org_id = j.org_id AND i.id = j.entry_record_id
        CROSS JOIN avalon_engine_moved m ON m.org_id = i.org_id AND m.rid = i.rid
        CROSS JOIN json_each(j.outcome_json, '$.documents') d
        CROSS JOIN avalon_doc_versions v ON v.org_id = j.org_id
          AND v.record_id = d.value ->> '$.recordId' AND v.version = d.value ->> '$.version'
        WHERE j.org_id = ${orgId} AND v.file_attachment_id IS NOT NULL
      UNION SELECT c.record_id, f.attachment_id FROM avalon_record_comment_files f
        JOIN avalon_record_comments c ON c.org_id = f.org_id AND c.comment_id = f.comment_id
        WHERE f.org_id = ${orgId}
    )
    SELECT r.key, h.file, EXISTS (SELECT 1 FROM avalon_engine_files e
          WHERE e.org_id = r.org_id AND e.rid = m.rid AND e.file_id = h.file AND e.held = 1)
        OR EXISTS (SELECT 1 FROM avalon_engine_record_note_files n
          JOIN avalon_engine_ids i ON i.rid = m.rid
          WHERE n.org_id = r.org_id AND n.record_id = i.id AND n.attachment_id = h.file) AS there
    FROM had h JOIN avalon_records r ON r.org_id = ${orgId} AND r.record_id = h.record_id
      JOIN avalon_engine_moved m ON m.org_id = r.org_id AND m.old_id = r.record_id
    ORDER BY r.key, h.file`;
  checked += files.length;
  for (const one of files)
    if (one.there !== 1) wrong.push(`${one.key} no longer opens its file ${one.file}`);
  return { checked, wrong } satisfies Checked;
});
