import type { AuthEnvironmentScope, AuthSessionId } from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import { filterBrowserCookies } from "./browserCookie.ts";
import { isKinMemberSession, SessionHooks } from "./sessionHooks.ts";

export const authHooks = Effect.gen(function* () {
  const hooks = yield* SessionHooks;
  return {
    filterBrowserCookies,
    renewMemberSession: <
      S extends {
        readonly sessionId: AuthSessionId;
        readonly subject: string;
        readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
        readonly expiresAt?: DateTime.DateTime;
      },
      E,
    >(
      session: S,
      renew: (
        sessionId: AuthSessionId,
        expiresAt: DateTime.DateTime,
      ) => Effect.Effect<DateTime.Utc, E>,
    ): Effect.Effect<S, E> =>
      hooks.renewsMemberSessions && isKinMemberSession(session) && session.expiresAt !== undefined
        ? renew(session.sessionId, session.expiresAt).pipe(
            Effect.map((expiresAt) => ({ ...session, expiresAt })),
          )
        : Effect.succeed(session),
    checkExchange: Effect.fn("KinAuth.checkExchange")(function* (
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
