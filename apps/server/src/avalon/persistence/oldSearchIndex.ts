import type { AvalonDocKind } from "@t3tools/contracts/avalonDocs";
import { AVALON_SENSITIVE_FIELDS } from "@t3tools/contracts/avalonWork";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * How the lists from before Spaces were indexed for search. Only migrations K201 and K223 call it, on
 * a database that still holds such lists, so it stays as it was.
 */
const sensitiveField = (sql: SqlClient.SqlClient) =>
  sql.or([
    ...Object.entries(AVALON_SENSITIVE_FIELDS).map(
      ([list, fields]) => sql`(r.register_id = ${list} AND j.key IN ${sql.in(fields)})`,
    ),
    // A list the owner defined marks its own sensitive fields in its stored definition.
    sql`j.key IN (SELECT json_extract(f.value, '$.key') FROM avalon_registers g,
      json_each(g.definition_json, '$.fields') f
      WHERE g.org_id = r.org_id AND g.register_id = r.register_id
        AND json_extract(f.value, '$.sensitive') = 1)`,
  ]);

/** Fields that hold who is on it as ids, which are no one's words . */
const ID_FIELDS = ["members", "attendees", "alsoOn", "draftFor"];

const fieldText = (sql: SqlClient.SqlClient, sensitive: boolean) =>
  sql`COALESCE((SELECT group_concat(j.value, ' ') FROM json_each(r.fields_json) j
    WHERE j.key NOT IN ${sql.in(ID_FIELDS)}
      AND ${sensitive ? sensitiveField(sql) : sql`NOT ${sensitiveField(sql)}`}), '')`;

const latestBody = (
  sql: SqlClient.SqlClient,
) => sql`COALESCE((SELECT v.body FROM avalon_doc_versions v
    WHERE v.org_id = r.org_id AND v.record_id = r.record_id ORDER BY v.version DESC LIMIT 1), '')`;

/** A doc's kind as words it is searched by, so "playbooks" finds a playbook that never says so. */
const DOC_KIND_WORDS: Record<Exclude<AvalonDocKind, "other">, string> = {
  prd: "prd prds",
  proposal: "proposal proposals",
  quote: "quote quotes",
  spec: "spec specs",
  notes: "notes",
  report: "report reports",
  playbook: "playbook playbooks",
  policy: "policy policies",
};

const docKindWords = (sql: SqlClient.SqlClient) => {
  const cases = Object.entries(DOC_KIND_WORDS).map(
    ([kind, words]) => sql`WHEN ${kind} THEN ${words}`,
  );
  return sql`(CASE WHEN r.register_id = 'docs'
    THEN CASE r.category ${sql.join(" ", false)(cases)} ELSE '' END ELSE '' END)`;
};

/** Indexes every entry `where` selects (alias `r`). */
export const indexWhere = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  where: ReturnType<SqlClient.SqlClient["and"]>,
) {
  yield* sql`INSERT INTO avalon_search_rows (org_id, record_id, part)
    SELECT r.org_id, r.record_id, p.part FROM avalon_records r
    CROSS JOIN (SELECT 'public' AS part UNION ALL SELECT 'sensitive') p WHERE ${where}
    ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_search (rowid, title, body, kind)
    SELECT m.id, r.title, r.notes || ' ' || ${fieldText(sql, false)} || ' ' || ${latestBody(sql)},
      ${docKindWords(sql)}
    FROM avalon_records r JOIN avalon_search_rows m ON m.org_id = r.org_id
      AND m.record_id = r.record_id AND m.part = 'public'
    WHERE ${where}`;
  yield* sql`INSERT INTO avalon_search (rowid, title, body, kind)
    SELECT m.id, '', ${fieldText(sql, true)}, ''
    FROM avalon_records r JOIN avalon_search_rows m ON m.org_id = r.org_id
      AND m.record_id = r.record_id AND m.part = 'sensitive'
    WHERE ${where} AND ${fieldText(sql, true)} != ''`;
});
