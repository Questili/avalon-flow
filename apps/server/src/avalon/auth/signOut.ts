import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthenticatedPrincipal } from "@t3tools/contracts/environmentHttp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Cookies from "effect/http/Cookies";
import { isChatOnly } from "../../auth/chatOnlyConfig.ts";
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  requireEnvironmentScope,
} from "../../auth/http.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import {
  clearDeviceTrust,
  deviceBlockState,
  letBackIn,
  proofKeyRevoked,
} from "./ProofKeySessions.ts";

/**
 * A session signing itself out: what a revoke ends still ends, and what Let back in clears goes,
 * but its own key isn't left kept out, so a new link works on it at once. A key that another
 * sign-out already keeps out stays out; one transaction, so a failure keeps the session signed in.
 * It holds the lock a key-bound exchange holds, so one in flight can't re-trust the key after it.
 */
export const signOutOwnSession = Effect.fn("AvalonAuth.signOutOwnSession")(function* (
  auth: EnvironmentAuth.EnvironmentAuth["Service"],
  sessionId: AuthSessionId,
) {
  const sql = yield* SqlClient.SqlClient;
  const transaction = sql.withTransaction(
    Effect.gen(function* () {
      const [key] = yield* sql<{ thumbprint: string; kept: number }>`
        SELECT k.proof_key_thumbprint AS thumbprint,
          ${proofKeyRevoked(sql, sql`k.proof_key_thumbprint`)} AS kept
        FROM avalon_auth_session_keys k WHERE k.session_id = ${sessionId}`.pipe(
        Effect.mapError(toPersistenceSqlError("AvalonAuth.signOutOwnSession")),
      );
      const revoked = yield* auth.revokeSession(sessionId);
      // A cookie session has no key, and a key already kept out keeps that older block.
      if (revoked && key !== undefined && key.kept === 0) {
        // Cleared even when no block was set (a session that expired on the way here).
        yield* clearDeviceTrust(key.thumbprint).pipe(
          Effect.mapError(toPersistenceSqlError("AvalonAuth.signOutOwnSession")),
        );
        const state = yield* deviceBlockState(sessionId).pipe(
          Effect.mapError(toPersistenceSqlError("AvalonAuth.signOutOwnSession")),
        );
        if (state.state === "blocked")
          yield* letBackIn(sessionId, state.since).pipe(
            Effect.mapError(toPersistenceSqlError("AvalonAuth.signOutOwnSession")),
          );
      }
      return revoked;
    }),
  );
  return yield* auth.withConnectTrustLock(transaction);
});

export const makeSignOut = Effect.fnUntraced(function* (
  auth: EnvironmentAuth.EnvironmentAuth["Service"],
  { cookieName, legacyCookieName }: SessionStore.SessionStore["Service"],
) {
  const { enabled } = yield* AvalonEnabled.AvalonEnabled.pipe(Effect.provide(AvalonEnabled.layer));
  // The server builds these routes beside its database; a route test without one keeps the plain revoke.
  const sql = enabled ? yield* Effect.serviceOption(SqlClient.SqlClient) : Option.none();
  if (enabled && Option.isNone(sql))
    yield* Effect.logWarning(
      "Sign-out has no database: a device signing itself out stays kept out.",
    );
  return Effect.fn("environment.auth.signOut")(
    function* () {
      yield* annotateEnvironmentRequest("signOut");
      const session = yield* EnvironmentAuthenticatedPrincipal;
      if (!(enabled && isChatOnly([...session.scopes]))) {
        // This endpoint's contract only declares an internal error, even for a scope refusal.
        yield* requireEnvironmentScope(AuthAccessWriteScope).pipe(
          Effect.catchTags({
            EnvironmentScopeRequiredError: (error) =>
              failEnvironmentInternal("client_session_revoke_failed", undefined, error.message),
          }),
        );
      }
      const revoked = Option.isSome(sql)
        ? yield* signOutOwnSession(auth, session.sessionId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql.value),
            Effect.catchTags({
              PersistenceSqlError: (error) =>
                failEnvironmentInternal("client_session_revoke_failed", error),
              SqlError: (error) => failEnvironmentInternal("client_session_revoke_failed", error),
            }),
          )
        : yield* auth.revokeSession(session.sessionId);
      const options = { httpOnly: true, path: "/", sameSite: "lax" } as const;
      let expired = Cookies.empty;
      for (const name of [cookieName, legacyCookieName]) {
        if (name === undefined) continue;
        expired = yield* Effect.fromResult(Cookies.expireCookie(expired, name, options)).pipe(
          Effect.catch(() => failEnvironmentInternal("browser_session_cookie_failed")),
        );
      }
      yield* HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.succeed(HttpServerResponse.mergeCookies(response, expired)),
      );
      return { revoked };
    },
    Effect.catchIf(EnvironmentAuth.isServerAuthInternalError, (error) =>
      failEnvironmentInternal("client_session_revoke_failed", error),
    ),
  );
});
