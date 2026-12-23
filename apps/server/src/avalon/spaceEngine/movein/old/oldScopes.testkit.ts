import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { scopesNamed } from "../../../access/AvalonScopes.testkit.ts";
import { isOwnerLevelSql } from "../../../people/AvalonAccess.ts";
import { targetless } from "./numberRows.ts";
import { bankRow, scopeLabelled, teamListOf } from "./teamView.ts";

const OWN_LISTS = ["work", "milestones", "clients", "contacts", "projects", "deals"];

/** The scopes the app left on the old entries, project by project, as it named them until the move. */
export const oldScopesNamed = Effect.fn("AvalonScopes.testOldNamed")(function* (
  orgId: AvalonOrgId,
) {
  yield* scopesNamed(orgId);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_scopes (org_id, scope_id, kind, label, ref_id, created_at)
    SELECT org_id, 'project:' || record_id, 'project', title, record_id, 0 FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'projects' ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, derived_role, granted_at)
    SELECT r.org_id, 'project:' || r.record_id, p.person_id,
      CASE WHEN ${sql.literal(isOwnerLevelSql("p"))} THEN 'admin' ELSE 'member' END, 0
    FROM avalon_records r JOIN avalon_people p ON p.org_id = r.org_id AND p.removed_at IS NULL
    WHERE r.org_id = ${orgId} AND r.register_id = 'projects' AND (
      ${sql.literal(isOwnerLevelSql("p"))} OR (r.owner_kind = 'person' AND r.owner_id = p.person_id)
      OR EXISTS (SELECT 1 FROM json_each(r.fields_json, '$.members') m
        WHERE m.value = 'person:' || p.person_id))
    ON CONFLICT DO NOTHING`;
  const onTeamList = sql`COALESCE(r.sensitive = 0 AND ${teamListOf(sql, "open")}
    AND r.created_at >= (SELECT json_extract(g.definition_json, '$.teamSince')
      FROM avalon_registers g WHERE g.org_id = r.org_id AND g.register_id = r.register_id), 0)`;
  yield* sql`UPDATE avalon_records AS r SET scope_id = CASE
      WHEN ${bankRow(sql)} OR ${scopeLabelled(sql)} OR ${teamListOf(sql, "closed")}
        OR (r.register_id = 'goals' AND ${targetless(sql)}
          AND json_type(r.fields_json, '$.spec') IS NOT NULL) THEN 'owners'
      WHEN ${onTeamList} THEN 'company'
      WHEN r.register_id NOT IN ${sql.in(OWN_LISTS)}
        THEN CASE WHEN r.team_shared = 1 THEN 'dept:finance' ELSE 'owners' END
      WHEN r.register_id = 'projects' THEN 'project:' || r.record_id
      WHEN r.register_id IN ('clients', 'contacts', 'deals') THEN 'dept:sales'
      WHEN r.team_shared = 1 THEN 'company'
      ELSE COALESCE((SELECT 'project:' || p.record_id FROM avalon_records p WHERE p.org_id = r.org_id
        AND p.record_id = r.project_id AND p.register_id = 'projects'), 'owners') END
    WHERE r.org_id = ${orgId}`;
});
