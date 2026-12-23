import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { type AvalonViewer, seenBy } from "../work/teamView.ts";
import { docSeenBy } from "./access.ts";

const COLUMNS = `seq, org_id, record_id, rev, at, actor_kind, actor_id, via, kind, fields_json,
  wakeup_id, chat_id, coding_agent_key`;

/**
 * Every change logged on a doc or an entry that `where` keeps, `doc` telling them apart. `where`
 * names the log's own columns and is applied to each log by its indexes.
 */
export const everyChange = (sql: SqlClient.SqlClient, where: Statement.Fragment) => sql`(
  SELECT ${sql.literal(COLUMNS)}, 0 AS doc FROM avalon_record_changes WHERE ${where}
  UNION ALL
  SELECT ${sql.literal(COLUMNS)}, 1 AS doc FROM avalon_doc_changes WHERE ${where})`;

/** SQL for "`viewer` sees what `row` (a change or a link end) names", a doc by the doc rule. */
export const recordOrDocSeen = (
  sql: SqlClient.SqlClient,
  viewer: AvalonViewer,
  row: { readonly org: Statement.Fragment; readonly record: Statement.Fragment },
) => sql`(EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = ${row.org}
    AND r.record_id = ${row.record} AND ${seenBy(sql, viewer)})
  OR EXISTS (SELECT 1 FROM avalon_docs r WHERE r.org_id = ${row.org}
    AND r.record_id = ${row.record} AND ${docSeenBy(sql, viewer)}))`;

/**
 * The number a doc's next change takes. Docs and entries share one line, so a turn's changes read
 * in order and one number names one change; the Work stream steps over docs' numbers.
 */
export const nextChangeSeq = Effect.fn("AvalonDocsStore.nextChangeSeq")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) + 1 AS seq
    FROM sqlite_sequence WHERE name IN ('avalon_record_changes', 'avalon_doc_changes')`;
  const seq = row?.seq ?? 1;
  const moved = yield* sql`UPDATE sqlite_sequence SET seq = ${seq}
    WHERE name = 'avalon_record_changes' RETURNING seq`;
  if (moved.length === 0)
    yield* sql`INSERT INTO sqlite_sequence (name, seq) VALUES ('avalon_record_changes', ${seq})`;
  return seq;
});

/** The newest change number across docs and entries, for a reader that catches up from it. */
export const latestChangeSeq = Effect.fn("AvalonDocsStore.latestChangeSeq")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT MAX(
      COALESCE((SELECT MAX(seq) FROM avalon_record_changes WHERE org_id = ${orgId}), 0),
      COALESCE((SELECT MAX(seq) FROM avalon_doc_changes WHERE org_id = ${orgId}), 0)) AS seq`;
  return row?.seq ?? 0;
});
