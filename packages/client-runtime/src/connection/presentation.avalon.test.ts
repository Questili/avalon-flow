import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { avalonHostSignedOut } from "../avalon/avalonHost.ts";
import { avalonAccessEnded } from "../avalon/avalonJoin.ts";
import { mapRemoteDpopEnvironmentError, mapRemoteEnvironmentError } from "./errors.ts";
import {
  type ConnectionAttemptError,
  ConnectionBlockedError,
  type SupervisorConnectionState,
} from "./model.ts";
import { connectionStatusText, presentConnectionState } from "./presentation.ts";

const STUDIO = EnvironmentId.make("environment-studio");
const isBlocked = Schema.is(ConnectionBlockedError);

const refused = (dpopFailureReason?: "replay") =>
  new EnvironmentAuthInvalidError({
    code: "auth_invalid",
    reason: "invalid_credential",
    traceId: "trace-refused",
    ...(dpopFailureReason === undefined ? {} : { dpopFailureReason }),
  });

const blockedBy = (lastFailure: ConnectionAttemptError): SupervisorConnectionState => ({
  desired: true,
  network: "online",
  phase: "blocked",
  stage: null,
  attempt: 1,
  generation: 1,
  lastFailure,
  retryAt: null,
  refusedRouteIds: [],
});

describe("a session the host refused", () => {
  it("is marked as ended for a key-bound direct route as for a bearer one, and only there", () => {
    const flagged = (error: unknown) =>
      isBlocked(error) && error.sessionCredentialRejected === true;
    expect(flagged(mapRemoteEnvironmentError(refused()))).toBe(true);
    expect(flagged(mapRemoteDpopEnvironmentError(refused(), "direct"))).toBe(true);
    // A bad proof is this device's problem, and a relay token is re-minted, not ended.
    expect(flagged(mapRemoteDpopEnvironmentError(refused("replay"), "direct"))).toBe(false);
    expect(flagged(mapRemoteDpopEnvironmentError(refused(), "relay"))).toBe(false);
  });

  it("says the device was signed out and how to get back in, not that it failed to connect", () => {
    const ended = blockedBy(mapRemoteDpopEnvironmentError(refused(), "direct"));
    expect(connectionStatusText(presentConnectionState(ended))).toBe(
      "Connection failed. Reason: This device was signed out. A new pairing link signs it in again, unless it was signed out on purpose: then the owner lets it back in from Settings first.",
    );
    // Any other refusal keeps the host's own words.
    const other = blockedBy(
      new ConnectionBlockedError({ reason: "authentication", detail: "Sign in to T3 Connect." }),
    );
    expect(presentConnectionState(other).error).toBe("Sign in to T3 Connect.");
  });

  it("puts Avalon's screens on sign-in-again for that host, not on offline", () => {
    const ended = blockedBy(mapRemoteEnvironmentError(refused()));
    expect(avalonAccessEnded(ended)).toBe(true);
    const signedOut = [STUDIO];
    const host = { _tag: "host", environmentId: STUDIO, probe: { _tag: "pending" } } as const;
    expect(avalonHostSignedOut({ ...host, connected: false }, signedOut)).toBe(true);
    expect(avalonHostSignedOut({ ...host, connected: true }, signedOut)).toBe(false);
    expect(avalonHostSignedOut({ ...host, connected: false }, [])).toBe(false);
    expect(avalonHostSignedOut({ _tag: "none", unreachable: true }, signedOut)).toBe(true);
    expect(avalonHostSignedOut({ _tag: "searching" }, signedOut)).toBe(false);
  });
});
