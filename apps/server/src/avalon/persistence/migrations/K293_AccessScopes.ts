import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Access scopes: the compartments a chat, an entry and a file live in (`access/AvalonScopes.ts`),
 * and who is in each. Additive: `scope_id` stays NULL until the backfill names it, and no read
 * asks it yet. A NULL scope is one nobody is in.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scopes (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    scope_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('private', 'owners', 'dept', 'project', 'company')),
    label TEXT NOT NULL,
    ref_id TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, scope_id),
    CHECK ((kind IN ('owners', 'company')) = (ref_id IS NULL))
  )`;
  // Two reasons to be in a scope, kept apart so neither rewrites the other. `role` is what the
  // person `granted_by` gave by hand. `derived_role` is what Avalon derived from their level, places
  // and projects; each sync sets it again and clears it when those change.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_scope_members (
    org_id TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    person_id TEXT NOT NULL REFERENCES avalon_people(person_id),
    role TEXT CHECK (role IN ('admin', 'member')),
    derived_role TEXT CHECK (derived_role IN ('admin', 'member')),
    granted_at INTEGER NOT NULL,
    granted_by TEXT,
    CHECK ((role IS NULL) = (granted_by IS NULL)),
    CHECK (role IS NOT NULL OR derived_role IS NOT NULL),
    PRIMARY KEY (org_id, scope_id, person_id),
    FOREIGN KEY (org_id, scope_id) REFERENCES avalon_scopes(org_id, scope_id) ON DELETE CASCADE
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_scope_members_person
    ON avalon_scope_members (org_id, person_id, scope_id)`;
  for (const table of ["avalon_chats", "avalon_records", "avalon_files"]) {
    const [column] = yield* sql`SELECT 1 FROM pragma_table_info(${table}) WHERE name = 'scope_id'`;
    if (column === undefined)
      yield* sql`ALTER TABLE ${sql.literal(table)} ADD COLUMN scope_id TEXT`;
    yield* sql`CREATE INDEX IF NOT EXISTS ${sql.literal(`idx_${table}_scope`)}
      ON ${sql.literal(table)} (org_id, scope_id)`;
  }
});
