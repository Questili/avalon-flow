import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

// The one rule for reading by scope, apart from `AvalonScopes.ts` so the reads that ask it (Work's
// `teamView.ts` among them) don't load the service that names scopes from those reads' own facts.

/**
 * `column` names a scope every one of `people` is in now. No people, a person whose access was
 * removed or who is unknown here, and a NULL scope all read as nothing.
 */
export const inViewerScopesSql = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId | Statement.Fragment,
  people: ReadonlyArray<AvalonPersonId>,
  column: Statement.Fragment,
): Statement.Fragment => {
  const ids = [...new Set(people)];
  if (ids.length === 0) return sql`0 = 1`;
  // Never NULL, so `NOT (...)` finds what they can't read; and no COALESCE around the column,
  // which would keep SQLite from seeking `(org_id, scope_id)`.
  return sql`(${column} IS NOT NULL AND ${column} IN (SELECT vm.scope_id FROM avalon_scope_members vm
    JOIN avalon_people vp ON vp.org_id = vm.org_id AND vp.person_id = vm.person_id
    WHERE vm.org_id = ${orgId} AND vm.person_id IN ${sql.in(ids)} AND vp.removed_at IS NULL
    GROUP BY vm.scope_id HAVING COUNT(*) = ${ids.length}))`;
};

/**
 * `inViewerScopesSql` for one person who may be a column of the query (a row per person): the
 * same rule, read by the membership's own key. Never NULL.
 */
export const inPersonScopeSql = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId | Statement.Fragment,
  personId: AvalonPersonId | Statement.Fragment,
  column: Statement.Fragment,
): Statement.Fragment =>
  sql`(${column} IS NOT NULL AND EXISTS (SELECT 1 FROM avalon_scope_members vm
    JOIN avalon_people vp ON vp.org_id = vm.org_id AND vp.person_id = vm.person_id
    WHERE vm.org_id = ${orgId} AND vm.scope_id = ${column} AND vm.person_id = ${personId}
      AND vp.removed_at IS NULL))`;
