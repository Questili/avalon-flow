import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import {
  credentialMissingError,
  environmentMismatchError,
  mapRemoteDpopEnvironmentError,
  mapRemoteEnvironmentError,
} from "../connection/errors.ts";
import { describe, expect, it } from "@effect/vitest";
import { mSource } from "gt-i18n";

import { AVALON_JOIN_LINK_SPENT } from "./avalonInviteOnboarding.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "../connection/model.ts";
import {
  AVALON_JOIN_FAILED,
  AVALON_JOIN_UNREACHABLE,
  AVALON_JOIN_UPDATE_APP,
  avalonAccessEnded,
  avalonAccessEndedCopy,
  avalonAppShell,
  avalonJoinArrived,
  avalonJoinPressed,
  avalonPairingPressed,
  avalonBrowserJoinStanding,
  avalonChatOnlyEnvironments,
  avalonJoinFailureMessage,
  avalonJoinNeedsNewLink,
  avalonJoinOffersApp,
  avalonJoinStanding,
  avalonJoinTarget,
  avalonSignInRefused,
  avalonViewerOwnerLevel,
  avalonViewerReachKey,
} from "./avalonJoin.ts";

const team = EnvironmentId.make("team");
const laptop = EnvironmentId.make("laptop");
const link = "https://avalon.example.test/avalon/invite#org.invite.secret";

describe("avalonJoinTarget", () => {
  it("reads the link and the address it joins from pasted text", () => {
    expect(avalonJoinTarget(`Join us: ${link}`)).toEqual({ link, address: "avalon.example.test" });
    expect(avalonJoinTarget("https://avalon.example.test/pair#token=abc")).toBeNull();
  });
});

describe("the phone's join form", () => {
  const link = "https://evil.example.test/avalon/invite#org.invite.secret";
  const environmentId = EnvironmentId.make("env-in");

  it("only fills the form for an opened or scanned link; Join is what sends it", () => {
    const asked: Array<string> = [];
    const standingOf = (target: { readonly address: string }) => {
      asked.push(target.address);
      return { _tag: "new" } as const;
    };
    // Opening or scanning reads where this phone stands and nothing else: no redeem to run.
    expect(avalonJoinArrived(link, standingOf)).toEqual({ problem: null, standing: null });
    expect(avalonJoinArrived("", standingOf)).toEqual({ problem: null, standing: null });
    // A computer's own pairing link waits the same way.
    expect(avalonJoinArrived("https://x.example/pair#token=t", standingOf)).toEqual({
      problem: null,
      standing: null,
    });
    expect(avalonJoinArrived("https://x.example/pair#s1", standingOf).problem).not.toBeNull();
    expect(asked).toEqual(["evil.example.test", "x.example"]);
    expect(avalonJoinPressed(link, standingOf)).toEqual({
      _tag: "redeem",
      target: { link, address: "evil.example.test" },
    });
  });

  it("shows where the phone already stands instead of spending the link", () => {
    const member = { _tag: "member", environmentId } as const;
    expect(avalonJoinArrived(link, () => member)).toEqual({ problem: null, standing: member });
    expect(avalonJoinArrived("https://x.example/pair#token=t", () => member).standing).toBe(member);
    expect(avalonJoinPressed(link, () => member)).toEqual({ _tag: "known", standing: member });
    expect(avalonJoinPressed("not a link", () => member)._tag).toBe("problem");

    // A pairing link pasted, scanned or opened: a full session is never replaced unasked either.
    const pairing = { link: "https://x.example/pair#token=t", address: "x.example" };
    for (const held of [member, { _tag: "fullAccess", environmentId } as const])
      expect(avalonPairingPressed(pairing, () => held)).toEqual({ _tag: "known", standing: held });
    expect(avalonPairingPressed(pairing, () => ({ _tag: "new" }))).toEqual({
      _tag: "redeem",
      target: pairing,
    });
  });
});

describe("avalonJoinStanding", () => {
  const target = { link, address: "avalon.example.test" };
  const saved = (chatOnly: boolean, connected: boolean, url = "https://avalon.example.test/") => [
    { environmentId: team, httpBaseUrls: [url], chatOnly, connected, refused: false },
  ];
  const blocked = (lastFailure: ConnectionBlockedError) => ({ phase: "blocked", lastFailure });
  const refusedBy = (lastFailure: ConnectionBlockedError) =>
    saved(false, false).map((one) => ({
      ...one,
      refused: avalonSignInRefused(blocked(lastFailure)),
    }));

  it.each([
    { label: "an Avalon this phone has never joined", saved: [], expected: { _tag: "new" } },
    {
      label: "another address",
      saved: saved(true, true, "https://other.example.test/"),
      expected: { _tag: "new" },
    },
    {
      label: "a signed-in teammate, so a second tap never spends a link",
      saved: saved(true, true),
      expected: { _tag: "member", environmentId: team },
    },
    {
      label: "a teammate whose access ended, so the new link signs them back in",
      saved: saved(true, false),
      expected: { _tag: "new" },
    },
    {
      label: "a full session, connected or not, which a join must never replace",
      saved: saved(false, false),
      expected: { _tag: "fullAccess", environmentId: team },
    },
    {
      label: "a full session whose company was set up again at the same address",
      saved: refusedBy(environmentMismatchError({ expected: team, actual: laptop })),
      expected: { _tag: "new" },
    },
    {
      label: "a full session its host signed out",
      saved: refusedBy(
        new ConnectionBlockedError({
          reason: "authentication",
          detail: "Signed out.",
          sessionCredentialRejected: true,
        }),
      ),
      expected: { _tag: "new" },
    },
    {
      label: "a full session blocked by anything but its host's refusal",
      saved: refusedBy(
        new ConnectionBlockedError({ reason: "configuration", detail: "No tunnel." }),
      ),
      expected: { _tag: "fullAccess", environmentId: team },
    },
    {
      label: "a new sign-in beside the refused one it replaced",
      saved: [
        ...refusedBy(environmentMismatchError({ expected: team, actual: laptop })),
        ...saved(true, true).map((one) => ({ ...one, environmentId: laptop })),
      ],
      expected: { _tag: "member", environmentId: laptop },
    },
  ])("is $expected._tag for $label", ({ saved, expected }) => {
    expect(avalonJoinStanding(target, saved)).toEqual(expected);
  });
});

describe("avalonBrowserJoinStanding", () => {
  it.each([
    { label: "no session", session: null, expected: "new" },
    {
      label: "an unauthenticated or expired session",
      session: { authenticated: false },
      expected: "new",
    },
    {
      label: "a signed-in teammate's chat-only session",
      session: { authenticated: true, permissions: [`${STORED_ID.prefix}chat` as const] },
      expected: "member",
    },
    {
      label: "an owner's full-access session",
      session: { authenticated: true, permissions: [...AuthStandardClientScopes] },
      expected: "fullAccess",
    },
    {
      label: "an authenticated session without chat-only scope",
      session: { authenticated: true, permissions: [] },
      expected: "fullAccess",
    },
  ])("returns $expected for $label", ({ session, expected }) => {
    expect(avalonBrowserJoinStanding(session)).toBe(expected);
  });
});

describe("avalonJoinFailureMessage", () => {
  it("keeps the spent-link sentence and retells the rest for a teammate", () => {
    expect(
      avalonJoinFailureMessage(
        new ConnectionBlockedError({ reason: "authentication", detail: AVALON_JOIN_LINK_SPENT }),
      ),
    ).toBe(AVALON_JOIN_LINK_SPENT);
    // Only the link's own refusal offers a new link; a dropped connection keeps the same one.
    expect([
      avalonJoinNeedsNewLink(AVALON_JOIN_LINK_SPENT),
      avalonJoinNeedsNewLink(AVALON_JOIN_UNREACHABLE.computer),
      avalonJoinNeedsNewLink(AVALON_JOIN_UNREACHABLE.device),
    ]).toEqual([true, false, false]);
    expect(
      avalonJoinFailureMessage(
        new ConnectionTransientError({ reason: "network", detail: "Failed to fetch environment." }),
      ),
    ).toBe(AVALON_JOIN_UNREACHABLE.computer);
    expect(
      avalonJoinFailureMessage(
        new ConnectionBlockedError({ reason: "unsupported", detail: "Client not supported." }),
      ),
    ).toBe(AVALON_JOIN_UPDATE_APP);
    // Written for an owner pairing a computer; a teammate never reads it.
    expect(
      avalonJoinFailureMessage(
        new ConnectionBlockedError({
          reason: "configuration",
          detail: "That address claims to be Studio, which is already saved.",
        }),
      ),
    ).toBe(AVALON_JOIN_FAILED);
    expect(avalonJoinFailureMessage(new Error("boom"))).toBe(AVALON_JOIN_FAILED);
  });
});

describe("the app's shell", () => {
  const teammate = { authenticated: true, permissions: [`${STORED_ID.prefix}chat` as const] };
  const owner = { authenticated: true, permissions: [...AuthStandardClientScopes] };

  it("takes each environment's answer from its own session, and remembers it while unknown", () => {
    const chatOnly = (
      sessions: Partial<Record<string, typeof teammate | typeof owner>>,
      remembered: ReadonlyArray<EnvironmentId>,
    ) =>
      avalonChatOnlyEnvironments({
        saved: [team, laptop],
        session: (environmentId) => sessions[environmentId] ?? null,
        remembered: new Set(remembered),
      });
    expect(chatOnly({ team: teammate, laptop: owner }, [])).toEqual([team]);
    // Offline at launch: what the device last learned stands.
    expect(chatOnly({}, [team])).toEqual([team]);
    // The session outranks memory both ways: a teammate later paired with full access, and back.
    expect(chatOnly({ team: owner }, [team])).toEqual([]);
    expect(chatOnly({ team: teammate, laptop: teammate }, [])).toEqual([team, laptop]);
  });

  it("moves an open place's read key when the owner switches a place either way, and only then", () => {
    const off = { clients: true, docs: true, money: false };
    const key = (money: boolean, leads: ReadonlyArray<string> = []) =>
      avalonViewerReachKey({
        access: "member",
        places: { ...off, money },
        leads: leads.map((recordId) => ({ recordId })),
      });
    expect(key(true)).not.toBe(key(false));
    expect(key(false, ["b", "a"])).toBe(key(false, ["a", "b"]));
    expect(key(false, ["a"])).not.toBe(key(false));
    expect(avalonViewerReachKey({ access: "co_owner", places: off })).not.toBe(
      avalonViewerReachKey({ access: "member", places: off }),
    );
  });

  it("takes the stored kind once known, and the owner's own session for the owner until then", () => {
    expect(avalonViewerOwnerLevel("co_owner", teammate)).toBe(true);
    expect(avalonViewerOwnerLevel("member", owner)).toBe(false);
    expect(avalonViewerOwnerLevel(null, owner)).toBe(true);
    expect(avalonViewerOwnerLevel(null, teammate)).toBe(false);
  });

  it("is only Avalon when every saved environment is a teammate's", () => {
    expect(avalonAppShell({ ready: false, saved: 1, chatOnly: 1 })).toBe("loading");
    expect(avalonAppShell({ ready: true, saved: 0, chatOnly: 0 })).toBe("coding");
    expect(avalonAppShell({ ready: true, saved: 1, chatOnly: 1 })).toBe("chatOnly");
    expect(avalonAppShell({ ready: true, saved: 2, chatOnly: 1 })).toBe("coding");
  });
});

describe("avalonAccessEnded", () => {
  it("is a refused session, not an outage or a client that needs updating", () => {
    const blocked = (reason: ConnectionBlockedError["reason"]) => ({
      phase: "blocked",
      lastFailure: new ConnectionBlockedError({
        reason,
        detail: "refused",
        hop: "server",
        ...(reason === "authentication" ? { sessionCredentialRejected: true as const } : {}),
      }),
    });
    expect(avalonAccessEnded(blocked("authentication"))).toBe(true);
    expect(avalonAccessEnded(blocked("unsupported"))).toBe(false);
    expect(
      avalonAccessEnded({
        phase: "backoff",
        lastFailure: new ConnectionTransientError({ reason: "network", detail: "offline" }),
      }),
    ).toBe(false);
    expect(avalonAccessEnded({ phase: "connected", lastFailure: null })).toBe(false);
    expect(avalonAccessEnded(null)).toBe(false);
  });

  it("keeps a clock-skew refusal and local credential loss on the existing reconnect path", () => {
    const refusal = new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason: "invalid_credential",
      traceId: "fixture-refusal",
    });
    const blocked = (lastFailure: ReturnType<typeof mapRemoteEnvironmentError>) => ({
      phase: "blocked",
      lastFailure,
    });
    const skew = mapRemoteDpopEnvironmentError(
      new EnvironmentAuthInvalidError({
        code: refusal.code,
        reason: refusal.reason,
        traceId: refusal.traceId,
        dpopFailureReason: "time_window",
      }),
      "direct",
    );
    expect(avalonAccessEnded(blocked(skew))).toBe(false);
    expect(avalonAccessEnded(blocked(credentialMissingError("fixture-connection")))).toBe(false);
    // Older DPoP hosts can return the same generic refusal for an invalid proof.
    expect(avalonAccessEnded(blocked(mapRemoteDpopEnvironmentError(refusal)))).toBe(false);
    expect(avalonAccessEnded(blocked(mapRemoteEnvironmentError(refusal)))).toBe(true);
    expect(
      avalonAccessEnded(
        blocked(
          mapRemoteEnvironmentError(
            new EnvironmentAuthInvalidError({
              code: "auth_invalid",
              reason: "missing_credential",
              traceId: refusal.traceId,
            }),
          ),
        ),
      ),
    ).toBe(false);
  });
});

describe("avalonJoinOffersApp", () => {
  it("offers the app on a phone's browser and joins straight away on a computer", () => {
    expect(
      avalonJoinOffersApp("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"),
    ).toBe(true);
    expect(avalonJoinOffersApp("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130.0")).toBe(true);
    expect(avalonJoinOffersApp("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605")).toBe(
      false,
    );
  });
});

describe("avalonAccessEndedCopy", () => {
  it("sends a teammate to a new join link and promises no Let back in, which never applies to them", () => {
    for (const device of ["phone", "browser"] as const) {
      for (const left of [false, true]) {
        const detail = mSource(avalonAccessEndedCopy(device, left).detail);
        expect(detail.toLowerCase()).toContain(`this ${device}`);
        expect(detail).toContain(
          "new invite link: opening it brings you back with your chats and tasks.",
        );
        expect(detail).not.toContain("Settings");
        expect(detail).not.toContain("back in");
      }
    }
  });
});
