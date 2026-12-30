import {
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { installEnvironmentHttpTest } from "../../test/environmentHttpTest";
import {
  __resetServerAuthBootstrapForTests,
  resolveInitialServerAuthGateState,
} from "../environments/primary";
import { PrimaryEnvironmentRequestError } from "../environments/primary/auth";
import { configuredHostedAppUrl } from "../hostedPairing";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "../state/session";
import { isChatOnlySession, signOutThisBrowser } from "./avalonChatOnlySession";
import { avalonOwnerLevelHereAtom, isEnvironmentChatOnly } from "./avalonPlacesAtom";
import { isAvalonTeammateGate } from "./avalonTeammateGate";

const AUTH = {
  policy: "loopback-browser",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["browser-session-cookie"],
  sessionCookieName: "t3_session",
} as const;

const signedIn = (permissions: ReadonlyArray<AuthEnvironmentScope>): AuthSessionState => ({
  authenticated: true,
  auth: AUTH,
  permissions,
  sessionMethod: "browser-session-cookie",
});

let session: AuthSessionState = { authenticated: false, auth: AUTH };
const disposers: Array<() => Promise<void>> = [];
const serveSession = async (
  extra: Omit<Parameters<typeof installEnvironmentHttpTest>[0], "session"> = {},
) => {
  const server = await installEnvironmentHttpTest({
    ...extra,
    session: () => Effect.succeed(session),
  });
  disposers.push(server.dispose);
  return server;
};

beforeEach(() => {
  vi.stubGlobal("window", { location: new URL("http://localhost/avalon") });
});

afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
  __resetServerAuthBootstrapForTests();
  vi.unstubAllGlobals();
});

describe("a teammate's sign-in gate", () => {
  it("is chat-only for a teammate's session", async () => {
    await serveSession();
    session = signedIn([`${STORED_ID.prefix}chat`]);
    await expect(resolveInitialServerAuthGateState()).resolves.toStrictEqual({
      status: "authenticated",
      chatOnly: true,
    });
    expect(isChatOnlySession()).toBe(true);
  });

  it("is never chat-only for an owner's session", async () => {
    await serveSession();
    session = signedIn(AuthStandardClientScopes);
    await expect(resolveInitialServerAuthGateState()).resolves.toStrictEqual({
      status: "authenticated",
    });
    expect(isChatOnlySession()).toBe(false);
  });

  it("stays chat-only on the route that holds it after this browser signs out", async () => {
    const server = await serveSession({ signOut: () => Effect.succeed({ revoked: true }) });
    session = signedIn([`${STORED_ID.prefix}chat`]);
    const routeGate = await resolveInitialServerAuthGateState();

    await signOutThisBrowser();
    expect(server.calls.signOut).toBe(1);
    expect(isChatOnlySession()).toBe(false);
    expect(routeGate).toStrictEqual({ status: "authenticated", chatOnly: true });
    expect(isAvalonTeammateGate(routeGate)).toBe(true);

    session = { authenticated: false, auth: AUTH };
    await expect(resolveInitialServerAuthGateState()).resolves.toMatchObject({
      status: "requires-auth",
    });
    expect(server.calls.session).toBe(2);
  });

  it("changes nothing when the server refuses to sign this browser out", async () => {
    const server = await serveSession();
    session = signedIn([`${STORED_ID.prefix}chat`]);
    const routeGate = await resolveInitialServerAuthGateState();

    const failure = await signOutThisBrowser().then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(PrimaryEnvironmentRequestError);
    expect(failure).toMatchObject({ operation: "sign-out" });
    expect(isChatOnlySession()).toBe(true);
    await expect(resolveInitialServerAuthGateState()).resolves.toBe(routeGate);
    expect(server.calls.session).toBe(1);
  });
});

describe("isAvalonTeammateGate", () => {
  it("reads the teammate mark on a gate and nothing else", async () => {
    await serveSession();
    session = signedIn([`${STORED_ID.prefix}chat`]);
    expect(isAvalonTeammateGate(await resolveInitialServerAuthGateState())).toBe(true);
    __resetServerAuthBootstrapForTests();
    session = signedIn(AuthStandardClientScopes);
    expect(isAvalonTeammateGate(await resolveInitialServerAuthGateState())).toBe(false);
    expect(isAvalonTeammateGate({ status: "requires-auth", auth: AUTH })).toBe(false);
    expect(isAvalonTeammateGate(null)).toBe(false);
  });
});

describe("hosted web role classification", () => {
  it("never misclassifies a hosted-web teammate as owner-level when no primary gate exists", () => {
    vi.stubGlobal("window", { location: new URL(configuredHostedAppUrl()) });
    const hostedEnv = EnvironmentId.make("hosted-remote-env");
    const sessionNode = appAtomRegistry.ensureNode(environmentSession.sessionStateAtom(hostedEnv));

    // Before the remote host answers, hosted web never assumes owner-level.
    sessionNode.setInitialValue(AsyncResult.initial());
    expect(isChatOnlySession()).toBe(false);
    expect(appAtomRegistry.get(avalonOwnerLevelHereAtom(hostedEnv))).toBe(false);

    // Once the remote host answers with a teammate chat-only session, it stays non-owner.
    const teammateSession = signedIn([`${STORED_ID.prefix}chat`]);
    sessionNode.setInitialValue(AsyncResult.success(teammateSession));
    expect(isEnvironmentChatOnly(teammateSession)).toBe(true);
    expect(appAtomRegistry.get(avalonOwnerLevelHereAtom(hostedEnv))).toBe(false);

    // Once the remote host answers with a full owner session, owner-level is granted.
    const ownerSession = signedIn(AuthStandardClientScopes);
    sessionNode.setInitialValue(AsyncResult.success(ownerSession));
    expect(isEnvironmentChatOnly(ownerSession)).toBe(false);
    expect(appAtomRegistry.get(avalonOwnerLevelHereAtom(hostedEnv))).toBe(true);
  });
});
