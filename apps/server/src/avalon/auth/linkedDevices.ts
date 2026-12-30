import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Moves the unspent teammate invites `replaced` sent to the session that replaced them (a browser
 * re-pairing itself, a desktop re-bootstrapping): they keep working and end with the new session.
 */
export const moveInvitesToReplacement = Effect.fn("AvalonLinkedDevices.moveInvites")(function* (
  sql: SqlClient.SqlClient,
  replaced: ReadonlyArray<string>,
  replacement: string,
) {
  if (replaced.length === 0) return;
  const column = yield* sql`SELECT 1 FROM pragma_table_info('avalon_people_invites')
    WHERE name = 'made_by_session_id'`;
  if (column.length === 0) return;
  yield* sql`UPDATE avalon_people_invites SET made_by_session_id = ${replacement}
    WHERE made_by_person_id IS NULL AND consumed_at IS NULL AND revoked_at IS NULL
    AND made_by_session_id IN ${sql.in(replaced)}`;
});

/**
 * Cleans up Avalon state for sessions that were signed out: their own open device-link invites,
 * session bindings, and coding-agent keys. Never cascades to other devices linked from them.
 */
export const revokeLinkedDevices = Effect.fn("AvalonLinkedDevices.revoke")(function* (
  sql: SqlClient.SqlClient,
  from: ReadonlyArray<string>,
  /** The session asking, which never signs itself out. */
  keep: string | null = null,
) {
  const none = { signedOut: [], orgs: [] };
  if (from.length === 0) return none;
  // The CLI can revoke before Avalon's migrations have added bindings, invite makers, or key makers.
  const columns = yield* sql<{ tbl: string; name: string }>`
    SELECT 'bindings' AS tbl, name FROM pragma_table_info('avalon_session_bindings')
      WHERE name = 'revoked_at'
    UNION ALL SELECT 'invites' AS tbl, name FROM pragma_table_info('avalon_people_invites')
      WHERE name = 'made_by_session_id'
    UNION ALL SELECT 'keys' AS tbl, name FROM pragma_table_info('avalon_tasks_keys')
      WHERE name = 'made_by_session_id'
    UNION ALL SELECT 'paired' AS tbl, name FROM pragma_table_info('avalon_auth_paired_sessions')
      WHERE name = 'session_id'`;
  const has = new Set(columns.map((column) => column.tbl));
  if (!has.has("bindings")) return none;
  const now = yield* DateTime.now;
  // A device's own links and the teammate invites a session sent alike.
  const invites = has.has("invites")
    ? yield* sql<{ org_id: AvalonOrgId }>`UPDATE avalon_people_invites
        SET revoked_at = ${now.epochMilliseconds}
        WHERE consumed_at IS NULL AND revoked_at IS NULL
        AND made_by_session_id IS NOT ${keep} AND made_by_session_id IN ${sql.in(from)}
        RETURNING org_id`
    : [];
  const devices = yield* sql<{
    org_id: AvalonOrgId;
  }>`UPDATE avalon_session_bindings SET revoked_at = ${now.epochMilliseconds}
    WHERE revoked_at IS NULL AND session_id IS NOT ${keep}
    AND session_id IN ${sql.in(from)}
    RETURNING org_id`;
  // No org filter: a session is one person's in one company, and a key's maker is its own session.
  const keys = has.has("keys")
    ? yield* sql<{
        session_id: string;
        org_id: AvalonOrgId;
      }>`UPDATE avalon_tasks_keys SET revoked_at = ${now.epochMilliseconds}
      WHERE revoked_at IS NULL AND made_by_session_id IS NOT ${keep}
      AND made_by_session_id IN ${sql.in(from)}
      RETURNING session_id, org_id`
    : [];
  const signedOut =
    keys.length === 0
      ? []
      : yield* sql<{ session_id: string }>`UPDATE auth_sessions
          SET revoked_at = ${DateTime.formatIso(now)}
          WHERE revoked_at IS NULL AND session_id IS NOT ${keep}
          AND session_id IN ${sql.in(keys.map((key) => key.session_id))}
          RETURNING session_id`;
  const signedOutIds = signedOut.map((row) => row.session_id);
  if (has.has("paired")) {
    yield* sql`DELETE FROM avalon_auth_paired_sessions WHERE session_id IN (
      SELECT session_id FROM auth_sessions WHERE revoked_at IS NOT NULL AND session_id IS NOT ${keep}
      AND session_id IN ${sql.in([...from, ...signedOutIds])})`;
  }
  return {
    signedOut: signedOutIds,
    orgs: [...new Set([...invites, ...devices, ...keys].map((row) => row.org_id))],
  };
});
