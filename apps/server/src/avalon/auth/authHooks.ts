import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import {
  appendRefreshedBrowserCookie,
  filterBrowserCookies,
  isAvalonBrowserOriginAllowed,
} from "./browserCookie.ts";
import {
  isAvalonMemberSession,
  AVALON_MEMBER_RENEWAL_STEP,
  AVALON_MEMBER_SESSION_TTL,
  SessionHooks,
} from "./sessionHooks.ts";

export const authHooks = Effect.fn("AvalonAuth.authHooks")(function* (
  baseOriginAllowed?: (
    request: HttpServerRequest.HttpServerRequest,
    trustedOrigins: ReadonlySet<string>,
  ) => boolean,
) {
  const hooks = yield* SessionHooks;
  const sessions = yield* SessionStore.SessionStore;
  return {
    filterBrowserCookies,
    allowOrigin: (
      request: HttpServerRequest.HttpServerRequest,
      trustedOrigins: ReadonlySet<string>,
      options?: { readonly tailscaleServeEnabled?: boolean | undefined },
    ) =>
      (baseOriginAllowed === undefined || baseOriginAllowed(request, trustedOrigins)) &&
      isAvalonBrowserOriginAllowed(request, trustedOrigins, options),
    renewMemberSession: <
      S extends {
        readonly sessionId: AuthSessionId;
        readonly subject: string;
        readonly method: string;
        readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
        readonly expiresAt?: DateTime.DateTime;
      },
    >(
      session: S,
      request: HttpServerRequest.HttpServerRequest,
      credential: { readonly token: string; readonly source: string },
    ): Effect.Effect<
      S,
      EnvironmentAuth.ServerAuthInvalidCredentialError | EnvironmentAuth.ServerAuthInternalError
    > => {
      if (
        !hooks.renewsMemberSessions ||
        !isAvalonMemberSession(session) ||
        session.expiresAt === undefined
      ) {
        return Effect.succeed(session);
      }
      const existing = session.expiresAt;
      return Effect.gen(function* () {
        const now = yield* DateTime.now;
        const renewed = DateTime.add(now, {
          milliseconds: Duration.toMillis(AVALON_MEMBER_SESSION_TTL),
        });
        if (
          DateTime.distance(existing, renewed).pipe(Duration.isLessThan(AVALON_MEMBER_RENEWAL_STEP))
        ) {
          return session;
        }
        const current = yield* sessions
          .extend(session.sessionId, DateTime.toUtc(renewed), AVALON_MEMBER_RENEWAL_STEP)
          .pipe(
            Effect.mapError((cause) =>
              SessionStore.isSessionCredentialInvalidError(cause)
                ? new EnvironmentAuth.ServerAuthInvalidCredentialError({ cause })
                : new EnvironmentAuth.ServerAuthSessionCredentialValidationError({ cause }),
            ),
          );
        if (Option.isNone(current)) {
          return yield* new EnvironmentAuth.ServerAuthInvalidCredentialError({
            diagnostic: "The session ended before it could be renewed.",
          });
        }
        if (
          current.value.epochMilliseconds > existing.epochMilliseconds &&
          credential.source === "cookie" &&
          session.method === "browser-session-cookie"
        ) {
          yield* appendRefreshedBrowserCookie(
            request,
            sessions.cookieName,
            credential.token,
            current.value,
          );
        }
        return { ...session, expiresAt: current.value };
      });
    },
    checkExchange: Effect.fn("AvalonAuth.checkExchange")(function* (
      ...args: Parameters<typeof hooks.checkExchange>
    ) {
      const allowed = yield* hooks
        .checkExchange(...args)
        .pipe(
          Effect.mapError(
            (cause) => new EnvironmentAuth.ServerAuthAuthenticatedAccessTokenIssueError({ cause }),
          ),
        );
      if (!allowed) return yield* new EnvironmentAuth.ServerAuthInvalidCredentialError({});
    }),
    recordPairedSession: hooks.recordPairedSession,
    /** A link whose maker signed out is refused as a used or unknown one is, on every route. */
    refuseOrphanedLink: Effect.fn("AvalonAuth.refuseOrphanedLink")(function* (grant: {
      readonly pairingLinkId?: string;
    }) {
      const present = yield* hooks
        .linkMakerPresent(grant.pairingLinkId)
        .pipe(
          Effect.mapError(
            (cause) => new EnvironmentAuth.ServerAuthBootstrapCredentialValidationError({ cause }),
          ),
        );
      if (!present) return yield* new EnvironmentAuth.ServerAuthInvalidCredentialError({});
    }),
    /** A session refused as it was issued reads as a refused credential, not an internal error. */
    issueRefusal:
      <E>(fallback: (cause: unknown) => E) =>
      (cause: { readonly _tag: string }) =>
        cause._tag === "AvalonLinkMakerSignedOutError"
          ? new EnvironmentAuth.ServerAuthInvalidCredentialError({})
          : fallback(cause),
    /**
     * Checked once the MCP sign-in's session is written: if the session that approved it has
     * ended by then, the new one is signed out and the exchange refused. An approver ended later
     * leaves it, as a device linked before its maker's removal stays.
     */
    refuseEndedApprover: Effect.fn("AvalonAuth.refuseEndedApprover")(function* (
      approvedBy: AuthSessionId | undefined,
      issued: AuthSessionId,
    ) {
      if (approvedBy === undefined) return;
      const live = yield* sessions
        .getActive(approvedBy)
        .pipe(
          Effect.mapError(
            (cause) => new EnvironmentAuth.ServerAuthSessionCredentialValidationError({ cause }),
          ),
        );
      if (Option.isNone(live)) {
        yield* sessions
          .revoke(issued)
          .pipe(
            Effect.mapError(
              (cause) => new EnvironmentAuth.ServerAuthSessionRevocationError({ cause }),
            ),
          );
        return yield* new EnvironmentAuth.ServerAuthInvalidCredentialError({
          diagnostic: "The session that approved this sign-in has ended.",
          credentialFailureReason: "session_revoked",
        });
      }
    }),
    revokesSessionOnly: (callerSessionId?: AuthSessionId) =>
      hooks
        .revokesSessionOnly(callerSessionId)
        .pipe(
          Effect.mapError(
            (cause) => new EnvironmentAuth.ServerAuthSessionRevocationError({ cause }),
          ),
        ),
  };
});
