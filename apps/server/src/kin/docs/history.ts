import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { KinViewer } from "../work/teamView.ts";
import { docSeenBy } from "./access.ts";

const COLUMNS = `seq, org_id, record_id, rev, at, actor_kind, actor_id, via, kind, fields_json,
  wakeup_id, chat_id, coding_agent_key`;

/** Every change logged on a doc that `where` keeps. `where` names the log's own columns. */
export const everyChange = (sql: SqlClient.SqlClient, where: Statement.Fragment) => sql`(
  SELECT ${sql.literal(COLUMNS)}, 1 AS doc FROM kin_doc_changes WHERE ${where})`;

/** SQL for "`viewer` sees the doc `row` (a change or a link end) names". */
export const recordOrDocSeen = (
  sql: SqlClient.SqlClient,
  viewer: KinViewer,
  row: { readonly org: Statement.Fragment; readonly record: Statement.Fragment },
) => sql`EXISTS (SELECT 1 FROM kin_docs r WHERE r.org_id = ${row.org}
    AND r.record_id = ${row.record} AND ${docSeenBy(sql, viewer)})`;

/** The number a doc's next change takes, so what is stamped with it is written first. */
export const nextChangeSeq = Effect.fn("KinDocsStore.nextChangeSeq")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) + 1 AS seq
    FROM sqlite_sequence WHERE name = 'kin_doc_changes'`;
  return row?.seq ?? 1;
});

/** The newest change number across docs, for a reader that catches up from it. */
export const latestChangeSeq = Effect.fn("KinDocsStore.latestChangeSeq")(function* (
  orgId: KinOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number }>`SELECT COALESCE(MAX(seq), 0) AS seq
    FROM kin_doc_changes WHERE org_id = ${orgId}`;
  return row?.seq ?? 0;
});
