import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import {
  type EnvironmentAuth,
  ServerAuthPairingLinkCreationError,
} from "../../auth/EnvironmentAuth.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";

// The CLI can revoke before Avalon's migrations have added the table.
const hasTable = (sql: SqlClient.SqlClient) =>
  sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type = 'table' AND name = 'avalon_auth_pairing_link_makers'`.pipe(
    Effect.map((rows) => rows.length > 0),
  );

/**
 * Records which signed-in session made a pairing link, before its credential is handed out: a
 * route that mints one for a session calls this. If the record can't be written, or the maker
 * signed out meanwhile, the link is revoked (and open pages told) and nothing is handed out. A
 * no-op with Avalon Flow off or no database (a T3 Code route test).
 */
export const makeLinkMakerRecorder = Effect.fnUntraced(function* (
  auth: Pick<EnvironmentAuth["Service"], "revokePairingLink">,
) {
  const { enabled } = yield* AvalonEnabled.AvalonEnabled.pipe(Effect.provide(AvalonEnabled.layer));
  const sql = enabled ? yield* Effect.serviceOption(SqlClient.SqlClient) : Option.none();
  return <A extends { readonly credential: string }>(issued: A, makerSessionId: string) =>
    Option.isNone(sql)
      ? Effect.succeed(issued)
      : recordLinkMaker(sql.value, issued.credential, makerSessionId).pipe(
          Effect.as(issued),
          Effect.tapError(() =>
            sql.value<{ id: string }>`SELECT id FROM auth_pairing_links
              WHERE credential = ${issued.credential}`.pipe(
              Effect.flatMap((rows) =>
                Effect.forEach(rows, (row) => auth.revokePairingLink(row.id), { discard: true }),
              ),
              Effect.ignore,
            ),
          ),
          Effect.mapError((cause) =>
            cause._tag === "ServerAuthPairingLinkCreationError"
              ? cause
              : new ServerAuthPairingLinkCreationError({ cause }),
          ),
        );
});

export const recordLinkMaker = Effect.fn("AvalonLinkMakers.record")(function* (
  sql: SqlClient.SqlClient,
  credential: string,
  makerSessionId: string,
) {
  const now = yield* DateTime.now;
  const recorded = yield* sql`INSERT INTO avalon_auth_pairing_link_makers
      (pairing_link_id, maker_session_id, made_at)
    SELECT id, ${makerSessionId}, ${now.epochMilliseconds} FROM auth_pairing_links
    WHERE credential = ${credential}
    RETURNING pairing_link_id`;
  if (recorded.length !== 1)
    return yield* new ServerAuthPairingLinkCreationError({ cause: "The pairing link is missing." });
  // Signed out while it was making the link: nothing is handed out.
  const maker = yield* sql`SELECT 1 FROM auth_sessions
    WHERE session_id = ${makerSessionId} AND revoked_at IS NULL`;
  if (maker.length === 0)
    return yield* new ServerAuthPairingLinkCreationError({ cause: "The session is signed out." });
});

/**
 * Revokes every unspent, unexpired pairing link made by one of `sessionIds`, whatever its scopes,
 * subject or label; run in the transaction that signs them out. Gives back the revoked link ids.
 */
export const revokeLinksMadeBy = Effect.fn("AvalonLinkMakers.revokeMadeBy")(function* (
  sql: SqlClient.SqlClient,
  sessionIds: ReadonlyArray<string>,
) {
  if (sessionIds.length === 0 || !(yield* hasTable(sql))) return [];
  const now = DateTime.formatIso(yield* DateTime.now);
  const revoked = yield* sql<{ id: string }>`UPDATE auth_pairing_links SET revoked_at = ${now}
    WHERE revoked_at IS NULL AND consumed_at IS NULL AND expires_at > ${now}
      AND id IN (SELECT pairing_link_id FROM avalon_auth_pairing_link_makers
        WHERE maker_session_id IN ${sql.in(sessionIds)})
    RETURNING id`;
  return revoked.map((row) => row.id);
});

/**
 * Whether the session that made `pairingLinkId` is signed out or ran out (fail closed), so no
 * spend around its sign-out leaves a session. Deliberately stricter than a teammate invite
 * (`AvalonPeople.accept`), which outlives a maker that only ran out: links live minutes, invites a
 * week.
 */
export const madeBySignedOutSession = Effect.fn("AvalonLinkMakers.madeBySignedOut")(function* (
  sql: SqlClient.SqlClient,
  pairingLinkId: string,
) {
  if (!(yield* hasTable(sql))) return false;
  const rows = yield* sql`SELECT 1 FROM avalon_auth_pairing_link_makers m
    JOIN auth_sessions s ON s.session_id = m.maker_session_id
    WHERE m.pairing_link_id = ${pairingLinkId}
      AND (s.revoked_at IS NOT NULL OR s.expires_at <= ${DateTime.formatIso(yield* DateTime.now)})`;
  return rows.length > 0;
});

/**
 * Moves the unspent links `replaced` made to the session that replaced them (a browser re-pairing
 * itself, a desktop re-bootstrapping): they stay usable and end with the new session.
 */
export const moveLinksToReplacement = Effect.fn("AvalonLinkMakers.moveToReplacement")(function* (
  sql: SqlClient.SqlClient,
  replaced: ReadonlyArray<string>,
  replacement: string,
) {
  if (replaced.length === 0 || !(yield* hasTable(sql))) return;
  const now = DateTime.formatIso(yield* DateTime.now);
  yield* sql`UPDATE avalon_auth_pairing_link_makers SET maker_session_id = ${replacement}
    WHERE maker_session_id IN ${sql.in(replaced)}
      AND pairing_link_id IN (SELECT id FROM auth_pairing_links
        WHERE revoked_at IS NULL AND consumed_at IS NULL AND expires_at > ${now})`;
});
