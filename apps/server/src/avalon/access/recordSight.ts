import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { isOwnerLevelSql } from "../people/AvalonAccess.ts";

// What a Space's record says about the app's own rows filed under it: a doc's client or project, a
// folder, a task's discussion. `AvalonScopes` keeps one scope for each such record (`ref_id`), and
// who is in it is whoever its Space lets open it. A record with no scope opens to nobody here.

type Id = string | Statement.Fragment;

/** The scope kept for this record; NULL when nothing is filed under it, or it isn't a record. */
export const recordScopeId = (sql: SqlClient.SqlClient, orgId: Id, recordId: Id) =>
  sql`(SELECT rs.scope_id FROM avalon_scopes rs WHERE rs.org_id = ${orgId}
    AND rs.ref_id = ${recordId} AND rs.kind = 'project' ORDER BY rs.scope_id LIMIT 1)`;

/** This person may open the record in its Space now. The owner level may open every one. */
export const recordOpen = (
  sql: SqlClient.SqlClient,
  orgId: Id,
  recordId: Id,
  personId: AvalonPersonId | Statement.Fragment,
) =>
  // CROSS starts from the record's one scope; the planner otherwise reads every scope a person is in.
  sql`EXISTS (SELECT 1 FROM avalon_scopes rs
    CROSS JOIN avalon_scope_members rm ON rm.org_id = rs.org_id AND rm.scope_id = rs.scope_id
      AND rm.person_id = ${personId} AND rm.derived_role IS NOT NULL
    JOIN avalon_people rp ON rp.org_id = rm.org_id AND rp.person_id = rm.person_id
      AND rp.removed_at IS NULL
    WHERE rs.org_id = ${orgId} AND rs.ref_id = ${recordId} AND rs.kind = 'project')`;

/** It is a record of a Space. One in Trash still is: only its Space says who opens it. */
export const isRecord = (sql: SqlClient.SqlClient, orgId: Id, recordId: Id) =>
  sql`EXISTS (SELECT 1 FROM avalon_engine_ids ei WHERE ei.org_id = ${orgId} AND ei.id = ${recordId})`;

/** The company has people below the owner level, and its Space lets none of them open this record. */
export const recordKeptToOwners = (sql: SqlClient.SqlClient, orgId: Id, recordId: Id) => {
  const below = sql`lp.org_id = ${orgId} AND lp.removed_at IS NULL
    AND NOT ${sql.literal(isOwnerLevelSql("lp"))}`;
  return sql`(EXISTS (SELECT 1 FROM avalon_people lp WHERE ${below})
    AND NOT EXISTS (SELECT 1 FROM avalon_people lp
      WHERE ${below} AND ${recordOpen(sql, orgId, recordId, sql`lp.person_id`)}))`;
};
