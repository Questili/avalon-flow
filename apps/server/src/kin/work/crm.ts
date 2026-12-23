import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { KinOrgId } from "@t3tools/contracts";
import { seenBy, type KinViewer } from "./teamView.ts";
import { type RecordRow, mistakenPromise } from "./recordRows.ts";

const OPEN = ["open", "doing", "waiting"] as const;

const projectTasks = (sql: SqlClient.SqlClient, row: RecordRow, viewer: KinViewer) =>
  sql`r.org_id = ${row.orgId} AND r.register_id = 'work'
    AND r.project_id = ${row.recordId} AND NOT ${mistakenPromise(sql)} AND ${seenBy(sql, viewer)}`;

export const projectCounts = Effect.fn("KinCrm.projectCounts")(function* (
  row: RecordRow,
  now: number,
  viewer: KinViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const [counts] = yield* sql<{
    open: number | null;
    doing: number | null;
    waiting: number | null;
    done: number | null;
    dropped: number | null;
    late: number | null;
  }>`SELECT SUM(r.state = 'open') AS open, SUM(r.state = 'doing') AS doing,
      SUM(r.state = 'waiting') AS waiting, SUM(r.state = 'done') AS done,
      SUM(r.state = 'dropped') AS dropped,
      SUM(r.due_at IS NOT NULL AND r.due_at < ${now} AND r.state IN ${sql.in(OPEN)}) AS late
    FROM kin_records r WHERE ${projectTasks(sql, row, viewer)}`;
  return {
    open: counts?.open ?? 0,
    doing: counts?.doing ?? 0,
    waiting: counts?.waiting ?? 0,
    done: counts?.done ?? 0,
    dropped: counts?.dropped ?? 0,
    late: counts?.late ?? 0,
  };
});

/** `projectCounts` for many projects in one read, by project record id; none for a project with no tasks. */
export const projectCountsOf = Effect.fn("KinCrm.projectCountsOf")(function* (
  orgId: KinOrgId,
  projectIds: ReadonlyArray<string>,
  now: number,
  viewer: KinViewer,
) {
  if (projectIds.length === 0)
    return new Map<string, Effect.Success<ReturnType<typeof projectCounts>>>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    project: string;
    open: number | null;
    doing: number | null;
    waiting: number | null;
    done: number | null;
    dropped: number | null;
    late: number | null;
  }>`SELECT r.project_id AS project, SUM(r.state = 'open') AS open, SUM(r.state = 'doing') AS doing,
      SUM(r.state = 'waiting') AS waiting, SUM(r.state = 'done') AS done,
      SUM(r.state = 'dropped') AS dropped,
      SUM(r.due_at IS NOT NULL AND r.due_at < ${now} AND r.state IN ${sql.in(OPEN)}) AS late
    FROM kin_records r WHERE r.org_id = ${orgId} AND r.register_id = 'work'
      AND r.project_id IN ${sql.in([...new Set(projectIds)])} AND NOT ${mistakenPromise(sql)} AND ${seenBy(sql, viewer)}
    GROUP BY r.project_id ORDER BY r.project_id`;
  return new Map(
    rows.map((counts) => [
      counts.project,
      {
        open: counts.open ?? 0,
        doing: counts.doing ?? 0,
        waiting: counts.waiting ?? 0,
        done: counts.done ?? 0,
        dropped: counts.dropped ?? 0,
        late: counts.late ?? 0,
      },
    ]),
  );
});
