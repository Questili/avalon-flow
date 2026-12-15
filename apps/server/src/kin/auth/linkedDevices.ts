import { AuthStandardClientScopes, type KinOrgId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Cleans up Kin state for sessions that were signed out: their own open device-link invites,
 * session bindings, and coding-agent keys. Never cascades to other devices linked from them.
 */
export const revokeLinkedDevices = Effect.fn("KinLinkedDevices.revoke")(function* (
  sql: SqlClient.SqlClient,
  from: ReadonlyArray<string>,
  /** The session asking, which never signs itself out. */
  keep: string | null = null,
) {
  const none = { signedOut: [], orgs: [] };
  if (from.length === 0) return none;
  // The CLI can revoke before Kin's migrations have added bindings, invite makers, or key makers.
  const columns = yield* sql<{ tbl: string; name: string }>`
    SELECT 'bindings' AS tbl, name FROM pragma_table_info('kin_session_bindings')
      WHERE name = 'revoked_at'
    UNION ALL SELECT 'invites' AS tbl, name FROM pragma_table_info('kin_people_invites')
      WHERE name = 'made_by_session_id'
    UNION ALL SELECT 'keys' AS tbl, name FROM pragma_table_info('kin_tasks_keys')
      WHERE name = 'made_by_session_id'
    UNION ALL SELECT 'paired' AS tbl, name FROM pragma_table_info('kin_auth_paired_sessions')
      WHERE name = 'session_id'`;
  const has = new Set(columns.map((column) => column.tbl));
  if (!has.has("bindings")) return none;
  const now = yield* DateTime.now;
  if (has.has("invites")) {
    yield* sql`UPDATE kin_people_invites SET revoked_at = ${now.epochMilliseconds}
      WHERE consumed_at IS NULL AND revoked_at IS NULL
      AND made_by_session_id IS NOT ${keep}
      AND (org_id, made_by_person_id, made_by_session_id) IN (
        SELECT org_id, person_id, session_id FROM kin_session_bindings
        WHERE session_id IN ${sql.in(from)} AND session_id IS NOT ${keep}
      )`;
  }
  const devices = yield* sql<{
    org_id: KinOrgId;
  }>`UPDATE kin_session_bindings SET revoked_at = ${now.epochMilliseconds}
    WHERE revoked_at IS NULL AND session_id IS NOT ${keep}
    AND session_id IN ${sql.in(from)}
    RETURNING org_id`;
  // No org filter: a session is one person's in one company, and a key's maker is its own session.
  const keys = has.has("keys")
    ? yield* sql<{
        session_id: string;
        org_id: KinOrgId;
      }>`UPDATE kin_tasks_keys SET revoked_at = ${now.epochMilliseconds}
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
    yield* sql`DELETE FROM kin_auth_paired_sessions WHERE session_id IN (
      SELECT session_id FROM auth_sessions WHERE revoked_at IS NOT NULL AND session_id IS NOT ${keep}
      AND session_id IN ${sql.in([...from, ...signedOutIds])})`;
  }
  return {
    signedOut: signedOutIds,
    orgs: [...new Set([...devices, ...keys].map((row) => row.org_id))],
  };
});

/** The label a recovery code's pairing link carries; its code is spent, so it is never revoked here. */
export const KIN_RECOVERY_PAIRING_LABEL = "Recovery code";

const STANDARD_GRANT = JSON.stringify(AuthStandardClientScopes);

/**
 * When an owner-grade session (the full standard grant) is signed out, revokes every unspent
 * pairing link that hands out that grant: a link the removed device made in its last minutes would
 * otherwise bring it back as a new owner session. The links last minutes, so a link another device
 * just made costs one more tap. A teammate's invite links are `kin_people_invites`, untouched here.
 */
export const revokeOwnerPairingLinks = Effect.fn("KinLinkedDevices.revokeOwnerPairingLinks")(
  function* (sql: SqlClient.SqlClient, signedOut: ReadonlyArray<string>) {
    if (signedOut.length === 0) return 0;
    const owners = yield* sql`SELECT 1 FROM auth_sessions s
      WHERE s.session_id IN ${sql.in(signedOut)}
      AND NOT EXISTS (SELECT 1 FROM json_each(${STANDARD_GRANT}) wanted
        WHERE wanted.value NOT IN (SELECT value FROM json_each(s.scopes)))
      LIMIT 1`;
    if (owners.length === 0) return 0;
    const now = DateTime.formatIso(yield* DateTime.now);
    const revoked = yield* sql<{ id: string }>`UPDATE auth_pairing_links SET revoked_at = ${now}
      WHERE revoked_at IS NULL AND consumed_at IS NULL AND expires_at > ${now}
      AND subject = 'one-time-token'
      AND (label IS NULL OR label != ${KIN_RECOVERY_PAIRING_LABEL})
      AND NOT EXISTS (SELECT 1 FROM json_each(${STANDARD_GRANT}) wanted
        WHERE wanted.value NOT IN (SELECT value FROM json_each(auth_pairing_links.scopes)))
      RETURNING id`;
    return revoked.length;
  },
);
