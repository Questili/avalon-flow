import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Context from "effect/Context";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { CLOUD_CONNECT_SUBJECT } from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as Ref from "effect/Ref";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";
import * as RefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { madeBySignedOutSession, moveLinksToReplacement, revokeLinksMadeBy } from "./linkMakers.ts";
import { moveInvitesToReplacement, revokeLinkedDevices } from "./linkedDevices.ts";
import {
  AVALON_MEMBER_SUBJECT,
  AvalonLinkMakerSignedOutError,
  SessionHooks,
} from "./sessionHooks.ts";

type Column = Statement.Fragment | string | number;
/**
 * Repaired revocations don't count, except ones at or after `since` (epoch ms): a repair re-trusts
 * a proof key, never an approver key registered before the revocation (approvals spec section 4).
 */
type RevocationOptions = { readonly since?: Column };

// `individually_revoked`: 0 none; 1 blocks only if `revoked_at <= expires_at`; 2 blocks unconditionally
// (bulk sign-out, or a revoke that killed an active session).
const GUARDED_BLOCK = 1;
const UNCONDITIONAL_BLOCK = 2;

// `auth_sessions` stores ISO-8601 UTC text; Avalon stores integer milliseconds.
const epochMillis = (sql: SqlClient.SqlClient, iso: Statement.Fragment) =>
  sql`CAST(ROUND((julianday(${iso}) - 2440587.5) * 86400000) AS INTEGER)`;

const unrepaired = (sql: SqlClient.SqlClient, options: RevocationOptions) =>
  options.since === undefined
    ? sql`m.repaired_at IS NULL`
    : sql`(m.repaired_at IS NULL OR ${epochMillis(sql, sql`s.revoked_at`)} >= ${options.since})`;

// Readers of `individually_revoked` test `!= 0` and apply the expiry guard only to 1.
const marked = (sql: SqlClient.SqlClient, options: RevocationOptions) =>
  sql`m.individually_revoked != 0 AND ${unrepaired(sql, options)}
      AND (m.individually_revoked != ${GUARDED_BLOCK} OR s.revoked_at <= s.expires_at)`;

/**
 * A revocation reaches a proof key when its mapping is marked (bulk sign-out never marks the
 * caller's own key), passes the expiry guard for 1, and isn't repaired (see `RevocationOptions`).
 */
export const proofKeyRevoked = (
  sql: SqlClient.SqlClient,
  proofKey: Column,
  options: RevocationOptions = {},
) =>
  sql`EXISTS (SELECT 1 FROM avalon_auth_session_keys m JOIN auth_sessions s ON s.session_id = m.session_id
    WHERE m.proof_key_thumbprint = ${proofKey} AND s.revoked_at IS NOT NULL AND ${marked(sql, options)})`;

/** Re-trusts a blocked proof key: its revoked sessions' marks count as repaired from `now`. */
const repairKey = (sql: SqlClient.SqlClient, thumbprint: string, now: number) =>
  sql`UPDATE avalon_auth_session_keys SET repaired_at = ${now}
    WHERE proof_key_thumbprint = ${thumbprint} AND individually_revoked != 0
      AND session_id IN (SELECT session_id FROM auth_sessions WHERE revoked_at IS NOT NULL)`;

/**
 * When the sign-out keeping `proofKey` out now was made: its newest counting mark (`marked_at`).
 * Null for a mark set before Avalon recorded the time.
 */
export const keptOutSince = (sql: SqlClient.SqlClient, proofKey: Column) =>
  sql`(SELECT MAX(m.marked_at) FROM avalon_auth_session_keys m JOIN auth_sessions s ON s.session_id = m.session_id
    WHERE m.proof_key_thumbprint = ${proofKey} AND s.revoked_at IS NOT NULL AND ${marked(sql, {})})`;

/**
 * The one reading of "kept out", for the owner's list and the lift alike: a signed-out session's
 * device is kept out while its key is (`proofKeyRevoked`), whichever of its sessions holds the
 * mark. `stale`: no such signed-out session. `free`: its device isn't kept out (any more).
 */
export const deviceBlockState = Effect.fn("ProofKeySessions.deviceBlockState")(function* (
  sessionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    thumbprint: string;
    revoked: number;
    blocked: number;
    since: number | null;
  }>`SELECT k.proof_key_thumbprint AS thumbprint, s.revoked_at IS NOT NULL AS revoked,
      ${proofKeyRevoked(sql, sql`k.proof_key_thumbprint`)} AS blocked,
      ${keptOutSince(sql, sql`k.proof_key_thumbprint`)} AS since
    FROM avalon_auth_session_keys k JOIN auth_sessions s ON s.session_id = k.session_id
    WHERE k.session_id = ${sessionId}`;
  if (row === undefined || row.revoked !== 1) return { state: "stale" as const };
  return row.blocked === 1
    ? { state: "blocked" as const, thumbprint: row.thumbprint, since: row.since }
    : { state: "free" as const };
});

/**
 * Lifts the key block as a redeemed `--repair-proof-key` link does; it signs nothing in. Only
 * while the key is kept out by the very sign-out the row was shown for (`since`): a later one,
 * "sign out other devices" too, makes the row stale. Run inside the caller's transaction.
 */
export const letBackIn = Effect.fn("ProofKeySessions.letBackIn")(function* (
  sessionId: string,
  since: number | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* deviceBlockState(sessionId);
  if (found.state !== "blocked") return found.state;
  if (found.since !== since) return "stale" as const;
  const now = yield* DateTime.now;
  yield* clearDeviceTrust(found.thumbprint);
  yield* repairKey(sql, found.thumbprint, now.epochMilliseconds);
  return "lifted" as const;
});

/**
 * What a device loses when it is let back in or signs itself out: its push rows (so alerts stop),
 * its T3 Connect trust and that key's unspent Connect links (so Connect asks again).
 */
export const clearDeviceTrust = Effect.fn("ProofKeySessions.clearDeviceTrust")(function* (
  thumbprint: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const tables = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table'
      AND name IN ('avalon_push_devices', 'auth_connect_devices', 'auth_pairing_links')`).map(
      (row) => row.name,
    ),
  );
  const now = yield* DateTime.now;
  // A signed-out phone's push row is cleared on the next send only while its key is kept out:
  // it goes now, so lifting the block never brings notifications back before it pairs again.
  if (tables.has("avalon_push_devices"))
    yield* sql`DELETE FROM avalon_push_devices WHERE proof_key_thumbprint = ${thumbprint}
      OR session_id IN (SELECT session_id FROM avalon_auth_session_keys
        WHERE proof_key_thumbprint = ${thumbprint})`;
  // A kept-out key that retried T3 Connect was trusted again before it was refused: with Connect
  // device approval on, a device let back in waits for an approval like any new one.
  if (tables.has("auth_connect_devices"))
    yield* sql`DELETE FROM auth_connect_devices WHERE proof_key_thumbprint = ${thumbprint}`;
  // A T3 Connect link handed out while the key was still trusted needs no approval: unspent, it
  // goes too, as T3's own Remove of a Connect device does.
  if (tables.has("auth_pairing_links"))
    yield* sql`UPDATE auth_pairing_links SET revoked_at = ${DateTime.formatIso(now)}
      WHERE proof_key_thumbprint = ${thumbprint} AND subject = ${CLOUD_CONNECT_SUBJECT}
        AND revoked_at IS NULL AND consumed_at IS NULL`;
});

/**
 * Whether a revocation reached something registered from `sessionId` under `proofKey`: that
 * session's own (an unmapped one counts unless after expiry), or any of its proof key's.
 */
export const revokedBySession = (
  sql: SqlClient.SqlClient,
  row: { readonly sessionId: Column; readonly proofKey: Column },
  options: RevocationOptions = {},
) =>
  sql`(EXISTS (SELECT 1 FROM auth_sessions s LEFT JOIN avalon_auth_session_keys m ON m.session_id = s.session_id
    WHERE s.session_id = ${row.sessionId} AND s.revoked_at IS NOT NULL
      AND ((m.session_id IS NULL AND s.revoked_at <= s.expires_at) OR (${marked(sql, options)})))
    OR ${proofKeyRevoked(sql, row.proofKey, options)})`;

const enabled = (options: { readonly recordsPairings: boolean }) =>
  Layer.effect(
    SessionHooks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const refresh = yield* RefreshHub.AvalonRefreshObserver;
      // Open device and key lists read People; each moves once the write commits, as Remove does.
      const ended = (orgs: ReadonlyArray<AvalonOrgId>) =>
        Effect.forEach(orgs, (orgId) => refresh.touch(orgId, "people"), { discard: true });
      // Every session a device's proof key ever had, lapsed and revoked ones too.
      const sessionsOf = (thumbprints: Statement.Fragment) =>
        sql<{
          session_id: AuthSessionId;
        }>`SELECT session_id FROM avalon_auth_session_keys WHERE proof_key_thumbprint IN (${thumbprints})`;
      const keyOrgs = Effect.fn("ProofKeySessions.keyOrgs")(function* (
        sessionIds: ReadonlyArray<AuthSessionId>,
      ) {
        if (sessionIds.length === 0) return [];
        // The CLI can revoke before Avalon's migrations have added the keys.
        const tables =
          yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_tasks_keys'`;
        if (tables.length === 0) return [];
        // No org filter: the companies are what this asks. A key Avalon ended itself was told there.
        const rows = yield* sql<{
          org_id: AvalonOrgId;
        }>`SELECT DISTINCT org_id FROM avalon_tasks_keys
          WHERE session_id IN ${sql.in(sessionIds)} AND revoked_at IS NULL ORDER BY org_id`;
        return rows.map((row) => row.org_id);
      });
      const blocked = Effect.fn("ProofKeySessions.blocked")(
        function* (thumbprint: string) {
          const [row] = yield* sql<{
            blocked: number;
          }>`SELECT ${proofKeyRevoked(sql, thumbprint)} AS blocked`;
          return row?.blocked === 1;
        },
        Effect.mapError(toPersistenceSqlError("ProofKeySessions.blocked")),
      );
      const hooks = {
        recordRepair: Effect.fn("ProofKeySessions.recordRepair")(
          function* (thumbprint: string, linkId: string) {
            const now = yield* DateTime.now;
            yield* sql`INSERT INTO avalon_auth_key_repairs (thumbprint, pairing_link_id, created_at) VALUES (${thumbprint}, ${linkId}, ${now.epochMilliseconds}) ON CONFLICT(pairing_link_id) DO NOTHING RETURNING pairing_link_id`;
          },
          Effect.mapError(toPersistenceSqlError("ProofKeySessions.recordRepair")),
        ),
        onIssue: Effect.fn("ProofKeySessions.onIssue")(
          function* (sessionId: AuthSessionId, thumbprint: string) {
            const now = yield* DateTime.now;
            yield* sql`INSERT INTO avalon_auth_session_keys (session_id, proof_key_thumbprint, created_at)
        VALUES (${sessionId}, ${thumbprint}, ${now.epochMilliseconds})
        ON CONFLICT(session_id) DO NOTHING RETURNING session_id`;
          },
          (effect, sessionId) =>
            effect.pipe(
              Effect.mapError(toPersistenceSqlError("ProofKeySessions.onIssue")),
              Effect.mapError(
                (cause) => new SessionStore.SessionCredentialIssueError({ sessionId, cause }),
              ),
            ),
        ),
        afterIssue: Effect.fn("ProofKeySessions.afterIssue")(
          function* (sessionId: AuthSessionId, thumbprint: string) {
            // Serializing the check with revocation covers either ordering of the session insert.
            return yield* sql.withTransaction(
              Effect.gen(function* () {
                if (yield* blocked(thumbprint)) {
                  const now = yield* DateTime.now;
                  yield* sql`UPDATE auth_sessions SET revoked_at = ${DateTime.formatIso(now)}
            WHERE session_id = ${sessionId} AND revoked_at IS NULL`;
                  return true;
                }
                return false;
              }),
            );
          },
          (effect, sessionId) =>
            effect.pipe(
              Effect.mapError(toPersistenceSqlError("ProofKeySessions.afterIssue")),
              Effect.mapError(
                (cause) => new SessionStore.SessionCredentialIssueError({ sessionId, cause }),
              ),
            ),
        ),
        checkExchange: Effect.fn("ProofKeySessions.checkExchange")(function* (
          thumbprint: string | undefined,
          grant: Parameters<Context.Service.Shape<typeof SessionHooks>["checkExchange"]>[1],
        ) {
          if (!thumbprint) return true;
          return yield* sql
            .withTransaction(
              Effect.gen(function* () {
                if (
                  grant.method === "one-time-token" &&
                  grant.proofKeyThumbprint === thumbprint &&
                  grant.pairingLinkId
                ) {
                  const now = yield* DateTime.now;
                  const repairs =
                    yield* sql`UPDATE avalon_auth_key_repairs SET consumed_at = ${now.epochMilliseconds}
            WHERE thumbprint = ${thumbprint} AND pairing_link_id = ${grant.pairingLinkId}
              AND consumed_at IS NULL RETURNING pairing_link_id`;
                  if (repairs.length > 0) yield* repairKey(sql, thumbprint, now.epochMilliseconds);
                }
                return !(yield* blocked(thumbprint));
              }),
            )
            .pipe(Effect.mapError(toPersistenceSqlError("ProofKeySessions.checkExchange")));
        }),
      };
      // Set once the store is wrapped and the pairing store has attached: how sign-outs are told.
      let sessionRemoved: (sessionId: AuthSessionId) => Effect.Effect<void> = () => Effect.void;
      let linkRemoved: (pairingLinkId: string) => Effect.Effect<void> = () => Effect.void;
      const recordPairedSession = Effect.fn("ProofKeySessions.recordPairedSession")(
        function* (
          sessionId: AuthSessionId,
          grant: { readonly method: string; readonly pairingLinkId?: string },
        ) {
          const now = yield* DateTime.now;
          yield* sql`INSERT INTO avalon_auth_paired_sessions (session_id, via, pairing_link_id, created_at)
          VALUES (${sessionId}, ${grant.method}, ${grant.pairingLinkId ?? null}, ${now.epochMilliseconds})
          ON CONFLICT (session_id) DO NOTHING RETURNING session_id`;
          // A link spent just before its maker was signed out leaves no session behind.
          if (grant.pairingLinkId !== undefined) {
            if (yield* madeBySignedOutSession(sql, grant.pairingLinkId)) {
              yield* sql`UPDATE auth_sessions SET revoked_at = ${DateTime.formatIso(now)}
                WHERE session_id = ${sessionId} AND revoked_at IS NULL`;
              yield* sessionRemoved(sessionId);
              return yield* new AvalonLinkMakerSignedOutError();
            }
          }
        },
        Effect.mapError((cause) =>
          cause._tag === "AvalonLinkMakerSignedOutError"
            ? cause
            : toPersistenceSqlError("ProofKeySessions.recordPairedSession")(cause),
        ),
      );
      const linkMakerPresent = Effect.fn("ProofKeySessions.linkMakerPresent")(
        function* (pairingLinkId: string | undefined) {
          if (pairingLinkId === undefined) return true;
          return !(yield* madeBySignedOutSession(sql, pairingLinkId));
        },
        Effect.mapError(toPersistenceSqlError("ProofKeySessions.linkMakerPresent")),
      );
      // The host CLI's single-session revoke keeps Avalon's session-level rule (approvals spec
      // section 4): offline it has no caller; through a running server it signs in as `cli`
      // (`RunningServer.serverClient`).
      const revokesSessionOnly = Effect.fn("ProofKeySessions.revokesSessionOnly")(
        function* (callerSessionId: AuthSessionId | undefined) {
          if (callerSessionId === undefined) return true;
          const rows =
            yield* sql`SELECT 1 FROM auth_sessions WHERE session_id = ${callerSessionId} AND subject = 'cli'`;
          return rows.length > 0;
        },
        Effect.mapError(toPersistenceSqlError("ProofKeySessions.revokesSessionOnly")),
      );
      return SessionHooks.of({
        ...SessionHooks.defaultValue(),
        renewsMemberSessions: true,
        recordRepair: hooks.recordRepair,
        checkExchange: hooks.checkExchange,
        revokesSessionOnly,
        attachLinkRemoved: (emit) => {
          linkRemoved = emit;
        },
        // The CLI never exchanges a pairing credential, and may run before K027 has.
        recordPairedSession: options.recordsPairings ? recordPairedSession : () => Effect.void,
        linkMakerPresent,
        wrap: (notifications) => (store) => {
          const removed = (sessionId: AuthSessionId) =>
            Ref.update(notifications.connectedSessionsRef, (current) => {
              const next = new Map(current);
              next.delete(sessionId);
              return next;
            }).pipe(Effect.andThen(notifications.emitRemoved(sessionId)));
          sessionRemoved = removed;
          // The links the signed-out sessions made go with them; open pages are told after commit.
          const revokeLinks = (sessionIds: ReadonlyArray<string>) =>
            revokeLinksMadeBy(sql, sessionIds).pipe(
              Effect.flatMap((ids) =>
                sql.afterCommit(Effect.forEach(ids, (id) => linkRemoved(id), { discard: true })),
              ),
            );
          const revoke = (
            sessionId: AuthSessionId,
            bulk: boolean,
            callerSessionId?: AuthSessionId,
          ) =>
            sql
              .withTransaction(
                Effect.gen(function* () {
                  const now = yield* DateTime.now;
                  // Upstream keeps an expired session active while it stays connected.
                  const connected = sql.in([
                    ...(yield* Ref.get(notifications.connectedSessionsRef)).keys(),
                  ]);
                  const active = sql`SELECT session_id FROM auth_sessions WHERE expires_at >= ${DateTime.formatIso(now)} OR session_id IN ${connected}`;
                  const keyOf = (id: AuthSessionId | null) =>
                    sql`SELECT proof_key_thumbprint FROM avalon_auth_session_keys WHERE session_id = ${id}`;
                  const caller = bulk ? sessionId : (callerSessionId ?? null);
                  // A caller never signs itself out or blocks the key it is signed in with.
                  const notCallerKey = sql`proof_key_thumbprint IS NOT (${keyOf(caller)})`;
                  const selected = bulk
                    ? sql<{
                        session_id: AuthSessionId;
                      }>`SELECT session_id FROM auth_sessions WHERE session_id != ${sessionId} AND revoked_at IS NULL`
                    : sql<{
                        session_id: AuthSessionId;
                      }>`SELECT s.session_id FROM auth_sessions s LEFT JOIN avalon_auth_session_keys m ON m.session_id = s.session_id
              WHERE s.revoked_at IS NULL AND s.session_id IS NOT ${caller} AND (s.session_id = ${sessionId}
                OR (m.proof_key_thumbprint = (${keyOf(sessionId)}) AND s.session_id IN (${active})))`;
                  const blockedKeys = bulk
                    ? sql`SELECT proof_key_thumbprint FROM avalon_auth_session_keys
              WHERE session_id != ${sessionId} AND ${notCallerKey}`
                    : sql`SELECT proof_key_thumbprint FROM avalon_auth_session_keys
              WHERE session_id IN (${selected}) AND individually_revoked = ${UNCONDITIONAL_BLOCK} AND ${notCallerKey}`;
                  if (bulk) {
                    yield* sql`UPDATE avalon_auth_session_keys SET individually_revoked = ${UNCONDITIONAL_BLOCK}, repaired_at = NULL,
                marked_at = MAX(COALESCE(marked_at, 0) + 1, ${now.epochMilliseconds})
              WHERE proof_key_thumbprint IN (${blockedKeys})`;
                  } else {
                    yield* sql`UPDATE avalon_auth_session_keys SET individually_revoked =
                CASE WHEN session_id IN (${active}) THEN ${UNCONDITIONAL_BLOCK} ELSE ${GUARDED_BLOCK} END,
                marked_at = MAX(COALESCE(marked_at, 0) + 1, ${now.epochMilliseconds})
              WHERE session_id IN (${selected}) AND ${notCallerKey}`;
                  }
                  // A repair link issued before this block must not lift it.
                  yield* sql`UPDATE avalon_auth_key_repairs SET consumed_at = ${now.epochMilliseconds}
              WHERE consumed_at IS NULL AND thumbprint IN (${blockedKeys})`;
                  // A device whose key this blocks is removed whole: its earlier sessions' keys end.
                  const blockedDevices = bulk ? [] : yield* sessionsOf(blockedKeys);
                  const signedOut = yield* sql<{
                    session_id: AuthSessionId;
                  }>`UPDATE auth_sessions SET revoked_at = ${DateTime.formatIso(now)} WHERE session_id IN (${selected}) AND revoked_at IS NULL RETURNING session_id`;
                  // From the session named too: one already ended another way still takes its own.
                  const linked = yield* revokeLinkedDevices(
                    sql,
                    [
                      ...(bulk ? [] : [sessionId]),
                      ...signedOut.map((row) => row.session_id),
                      ...blockedDevices.map((row) => row.session_id),
                    ],
                    caller,
                  );
                  // A coding-agent key signed out by its own session has no device to walk.
                  const keyed = yield* keyOrgs(signedOut.map((row) => row.session_id));
                  yield* ended([...new Set([...linked.orgs, ...keyed])]);
                  const ids = [...signedOut.map((row) => row.session_id), ...linked.signedOut];
                  // Every session the blocked key ever had, an older one that ran out unrevoked too.
                  yield* revokeLinks([...ids, ...blockedDevices.map((row) => row.session_id)]);
                  // Told once the outermost write commits, so a rollback takes nothing back.
                  yield* sql.afterCommit(
                    Effect.forEach(ids, (id) => removed(id as AuthSessionId), { discard: true }),
                  );
                  return ids;
                }),
              )
              .pipe(Effect.uninterruptible);
          return {
            ...store,
            extend: Effect.fn("ProofKeySessions.extend")(function* (sessionId, expiresAt, step) {
              return yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    const [session] = yield* sql<{ subject: string }>`
                      SELECT subject FROM auth_sessions WHERE session_id = ${sessionId}`;
                    if (session?.subject === AVALON_MEMBER_SUBJECT) {
                      const live = yield* sql`SELECT 1 FROM avalon_session_bindings b
                        JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = b.person_id
                        WHERE b.session_id = ${sessionId}
                          AND b.revoked_at IS NULL
                          AND p.removed_at IS NULL`;
                      if (live.length === 0) return Option.none<DateTime.Utc>();
                    }
                    return yield* store.extend(sessionId, expiresAt, step);
                  }),
                )
                .pipe(
                  Effect.mapError((cause) =>
                    cause._tag === "SessionCredentialVerificationError"
                      ? cause
                      : new SessionStore.SessionCredentialVerificationError({
                          sessionId,
                          cause: toPersistenceSqlError("ProofKeySessions.extend")(cause),
                        }),
                  ),
                );
            }),
            issue: Effect.fn("ProofKeySessions.issue")(function* (input) {
              return yield* sql
                .withTransaction(
                  Effect.gen(function* () {
                    // The sessions a replacement ends: their unspent links and invites follow the device.
                    const replaced = input?.replaceActiveForSubjectAndMethod
                      ? (yield* sql<{ session_id: string }>`SELECT session_id FROM auth_sessions
                          WHERE revoked_at IS NULL AND subject = ${input.subject ?? "browser"}
                            AND method = ${input.method ?? "browser-session-cookie"}`).map(
                          (row) => row.session_id,
                        )
                      : [];
                    const issued = yield* store.issue(input);
                    const carried = [
                      ...replaced,
                      ...(input?.replaceSessionId ? [input.replaceSessionId] : []),
                    ];
                    yield* moveLinksToReplacement(sql, carried, issued.sessionId);
                    yield* moveInvitesToReplacement(sql, carried, issued.sessionId);
                    // Replacing a session signs out only that session's own binding, open links,
                    // and coding-agent keys, never other devices linked from it.
                    if (input?.replaceSessionId !== undefined) {
                      const linked = yield* revokeLinkedDevices(sql, [input.replaceSessionId]);
                      yield* ended(linked.orgs);
                      yield* sql.afterCommit(
                        Effect.forEach(linked.signedOut, (id) => removed(id as AuthSessionId), {
                          discard: true,
                        }),
                      );
                    }
                    let revoked = false;
                    if (input?.proofKeyThumbprint) {
                      yield* hooks.onIssue(issued.sessionId, input.proofKeyThumbprint);
                      revoked = yield* hooks.afterIssue(issued.sessionId, input.proofKeyThumbprint);
                    }
                    return { issued, revoked };
                  }),
                )
                .pipe(
                  Effect.tap(({ issued, revoked }) =>
                    revoked ? removed(issued.sessionId) : Effect.void,
                  ),
                  Effect.flatMap(({ issued, revoked }) =>
                    revoked
                      ? Effect.fail(
                          new SessionStore.SessionCredentialIssueError({
                            sessionId: issued.sessionId,
                            cause: new Error("Proof key is revoked"),
                          }),
                        )
                      : Effect.succeed(issued),
                  ),
                  Effect.uninterruptible,
                  Effect.mapError((cause) =>
                    cause._tag === "SessionCredentialIssueError"
                      ? cause
                      : new SessionStore.SessionCredentialIssueError({
                          cause: toPersistenceSqlError("ProofKeySessions.issue")(cause),
                        }),
                  ),
                );
            }),
            revoke: Effect.fn("ProofKeySessions.revoke")((sessionId, callerSessionId) =>
              revoke(sessionId, false, callerSessionId).pipe(
                Effect.map((ids) => ids.includes(sessionId)),
                Effect.mapError(
                  (cause) =>
                    new SessionStore.SessionRevocationError({
                      sessionId,
                      cause: toPersistenceSqlError("ProofKeySessions.revoke")(cause),
                    }),
                ),
              ),
            ),
            revokeAllExcept: Effect.fn("ProofKeySessions.revokeAllExcept")((sessionId) =>
              revoke(sessionId, true).pipe(
                Effect.map((ids) => ids.length),
                Effect.mapError(
                  (cause) =>
                    new SessionStore.OtherSessionsRevocationError({
                      currentSessionId: sessionId,
                      cause: toPersistenceSqlError("ProofKeySessions.revokeAllExcept")(cause),
                    }),
                ),
              ),
            ),
            // Signing out a whole device blocks its key, as signing out its active session does.
            revokeByProofKey: Effect.fn("ProofKeySessions.revokeByProofKey")((thumbprint) =>
              sql
                .withTransaction(
                  Effect.gen(function* () {
                    const now = yield* DateTime.now;
                    yield* sql`UPDATE avalon_auth_session_keys SET individually_revoked = ${UNCONDITIONAL_BLOCK}, repaired_at = NULL,
                marked_at = MAX(COALESCE(marked_at, 0) + 1, ${now.epochMilliseconds})
              WHERE proof_key_thumbprint = ${thumbprint}`;
                    yield* sql`UPDATE avalon_auth_key_repairs SET consumed_at = ${now.epochMilliseconds}
              WHERE consumed_at IS NULL AND thumbprint = ${thumbprint}`;
                    const count = yield* store.revokeByProofKey(thumbprint);
                    const keyed = yield* sessionsOf(sql`${thumbprint}`);
                    const linked = yield* revokeLinkedDevices(
                      sql,
                      keyed.map((row) => row.session_id),
                    );
                    yield* revokeLinks([
                      ...keyed.map((row) => row.session_id),
                      ...linked.signedOut,
                    ]);
                    yield* ended(linked.orgs);
                    yield* sql.afterCommit(
                      Effect.forEach(linked.signedOut, (id) => removed(id as AuthSessionId), {
                        discard: true,
                      }),
                    );
                    return count + linked.signedOut.length;
                  }),
                )
                .pipe(
                  Effect.catchTags({
                    SqlError: (cause) =>
                      Effect.fail(
                        new SessionStore.ProofKeySessionsError({
                          operation: "revoke",
                          cause: toPersistenceSqlError("ProofKeySessions.revokeByProofKey")(cause),
                        }),
                      ),
                  }),
                  Effect.uninterruptible,
                ),
            ),
          };
        },
      });
    }),
  );

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AvalonEnabled.AvalonEnabled;
    // A failed enabled store must fail layer construction, never select the no-op reference.
    return config.enabled
      ? enabled({ recordsPairings: true }).pipe(
          // The same hub Avalon's screens hear: layers built once per server share one instance.
          Layer.provide(RefreshHub.layer),
          Layer.provide(AvalonPersistence.layer),
        )
      : Layer.empty;
  }),
).pipe(Layer.provide(AvalonEnabled.layer));

export const layerCli = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* AvalonEnabled.AvalonEnabled;
    if (config.enabled)
      return enabled({ recordsPairings: false }).pipe(Layer.provide(AvalonPersistence.layer));
    const sql = yield* SqlClient.SqlClient;
    const tables =
      yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_auth_session_keys' LIMIT 1`;
    return tables.length > 0 ? enabled({ recordsPairings: false }) : Layer.empty;
  }),
).pipe(Layer.provide(AvalonEnabled.layer));
