import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SessionStore from "../../auth/SessionStore.ts";
import { PersistenceSqlError } from "../../persistence/Errors.ts";
import type * as Ref from "effect/Ref";
import type { AuthClientSession, AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { allowsGeneralSession, allowsSessionToken } from "../tasksKey/audience.ts";

export const AVALON_MEMBER_SUBJECT = STORED_ID.memberSubject;
/** The host operator's own CLI session (`openRemote`): the host speaking, not a device. */
export const AVALON_HOST_SUBJECT = STORED_ID.hostSubject;
export const AVALON_MEMBER_SESSION_TTL = Duration.days(30);
export const AVALON_MEMBER_RENEWAL_STEP = Duration.days(1);

/** A session issued from a link whose maker has signed out; it was revoked as it was made. */
export class AvalonLinkMakerSignedOutError extends Schema.TaggedError<AvalonLinkMakerSignedOutError>()(
  "AvalonLinkMakerSignedOutError",
  {},
) {}

export const isAvalonMemberSession = (session: {
  readonly subject: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
}) =>
  session.subject === AVALON_MEMBER_SUBJECT &&
  session.scopes.length > 0 &&
  session.scopes.every((scope) => scope === AuthAvalonChatScope);

const usesRowDeadline = (claims: {
  readonly sub: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
}) => isAvalonMemberSession({ subject: claims.sub, scopes: claims.scopes });

/** Slides a live teammate session on long-lived WebSocket RPC activity, at most once per step. */
export const makeMemberSessionTouch = (
  session: {
    readonly sessionId: AuthSessionId;
    readonly subject: string;
    readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
    readonly expiresAt?: DateTime.DateTime;
  },
  sessions: SessionStore.SessionStore["Service"] | undefined,
): Effect.Effect<void> => {
  if (!isAvalonMemberSession(session) || sessions === undefined) return Effect.void;
  const ttlMs = Duration.toMillis(AVALON_MEMBER_SESSION_TTL);
  const stepMs = Duration.toMillis(AVALON_MEMBER_RENEWAL_STEP);
  let knownExpiresMs = session.expiresAt?.epochMilliseconds ?? 0;
  return Effect.gen(function* () {
    const now = yield* DateTime.now;
    const renewed = DateTime.add(now, { milliseconds: ttlMs });
    if (renewed.epochMilliseconds - knownExpiresMs < stepMs) return;
    const current = yield* sessions
      .extend(session.sessionId, DateTime.toUtc(renewed), AVALON_MEMBER_RENEWAL_STEP)
      .pipe(Effect.orElseSucceed(() => Option.none<DateTime.Utc>()));
    if (Option.isSome(current)) knownExpiresMs = current.value.epochMilliseconds;
  });
};

// Keep the store's connected-socket check and its clock sample before the strict cutoff.
const activeSessionLookup =
  <E>(load: (sessionId: AuthSessionId) => Effect.Effect<Option.Option<AuthClientSession>, E>) =>
  (sessionId: AuthSessionId) =>
    Effect.all([load(sessionId), DateTime.now]).pipe(
      Effect.map(([found, now]) =>
        Option.flatMap(found, ({ expiresAt, sessionId, subject, method, scopes }) =>
          expiresAt.epochMilliseconds > now.epochMilliseconds && allowsGeneralSession(scopes)
            ? Option.some({ sessionId, subject, method, scopes })
            : Option.none(),
        ),
      ),
      Effect.mapError(
        (cause) => new SessionStore.SessionCredentialVerificationError({ sessionId, cause }),
      ),
    );

export type GetActiveSession = ReturnType<typeof activeSessionLookup>;

// Persisted keys stay endpoint-only even when Avalon Flow is off.
const audience = {
  allowsGeneralSession,
  allowsSessionToken,
  activeSessionLookup,
  usesRowDeadline,
};

export class SessionHooks extends Context.Reference<{
  readonly audience: typeof audience;
  readonly renewsMemberSessions: boolean;
  readonly recordRepair: (
    thumbprint: string,
    linkId: string,
  ) => Effect.Effect<void, PersistenceSqlError>;
  readonly wrap: (notifications: {
    readonly connectedSessionsRef: Ref.Ref<Map<AuthSessionId, number>>;
    readonly emitRemoved: (sessionId: AuthSessionId) => Effect.Effect<void>;
  }) => (store: SessionStore.SessionStore["Service"]) => SessionStore.SessionStore["Service"];
  readonly checkExchange: (
    thumbprint: string | undefined,
    grant: {
      readonly method: string;
      readonly proofKeyThumbprint?: string;
      readonly pairingLinkId?: string;
    },
  ) => Effect.Effect<boolean, PersistenceSqlError>;
  /**
   * A session a pairing credential was exchanged for; only these can resolve to an Avalon person.
   * Fails, the session revoked, when the link's maker signed out while it was being spent.
   */
  readonly recordPairedSession: (
    sessionId: AuthSessionId,
    grant: { readonly method: string; readonly pairingLinkId?: string },
  ) => Effect.Effect<void, PersistenceSqlError | AvalonLinkMakerSignedOutError>;
  /** Whether a link may still be spent: false once the session that made it has signed out. */
  readonly linkMakerPresent: (
    pairingLinkId: string | undefined,
  ) => Effect.Effect<boolean, PersistenceSqlError>;
  /** Whether revoking a keyed client for this caller ends only that session, not the device. */
  readonly revokesSessionOnly: (
    callerSessionId: AuthSessionId | undefined,
  ) => Effect.Effect<boolean, PersistenceSqlError>;
  /** The pairing grant store hands over how it tells open pages a link is gone. */
  readonly attachLinkRemoved: (emit: (pairingLinkId: string) => Effect.Effect<void>) => void;
}>("avalon/auth/SessionHooks", {
  defaultValue: () => ({
    audience,
    renewsMemberSessions: false,
    recordRepair: () =>
      Effect.fail(
        new PersistenceSqlError({
          operation: "ProofKeySessions.recordRepair",
          detail: "Avalon Flow is disabled",
        }),
      ),
    wrap: () => (store) => store,
    checkExchange: () => Effect.succeed(true),
    recordPairedSession: () => Effect.void,
    linkMakerPresent: () => Effect.succeed(true),
    revokesSessionOnly: () => Effect.succeed(false),
    attachLinkRemoved: () => undefined,
  }),
}) {}

/**
 * Avalon's session hooks for a host CLI's auth. Here, not in authHooks.ts, because T3's auth module
 * reads it while loading; ProofKeySessions imports T3's auth, so it loads when built.
 */
export const cliAuthHooks = Layer.unwrap(
  Effect.promise(() => import("./ProofKeySessions.ts")).pipe(
    Effect.map(({ layerCli }) => layerCli),
  ),
);
