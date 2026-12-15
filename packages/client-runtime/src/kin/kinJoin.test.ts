import { EnvironmentAuthInvalidError } from "@t3tools/contracts";
import {
  credentialMissingError,
  mapRemoteDpopEnvironmentError,
  mapRemoteEnvironmentError,
} from "../connection/errors.ts";
import { describe, expect, it } from "@effect/vitest";
import { mFallback } from "gt-i18n";
import { AuthStandardClientScopes, EnvironmentId } from "@t3tools/contracts";

import { KIN_JOIN_LINK_SPENT } from "./kinInviteOnboarding.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "../connection/model.ts";
import {
  KIN_JOIN_FAILED,
  KIN_JOIN_UNREACHABLE,
  KIN_JOIN_UPDATE_APP,
  kinAccessEnded,
  kinAccessEndedCopy,
  kinAppShell,
  kinJoinArrived,
  kinJoinPressed,
  kinBrowserJoinStanding,
  kinChatOnlyEnvironments,
  kinDockTabs,
  kinHomeTabs,
  kinJoinFailureMessage,
  kinJoinNeedsNewLink,
  kinJoinOffersApp,
  kinJoinStanding,
  kinJoinTarget,
  kinPlaceReach,
  kinViewerOwnerLevel,
  kinViewerReachKey,
} from "./kinJoin.ts";

const team = EnvironmentId.make("team");
const laptop = EnvironmentId.make("laptop");
const link = "https://kin.example.test/kin/invite#org.invite.secret";

describe("kinJoinTarget", () => {
  it("reads the link and the address it joins from pasted text", () => {
    expect(kinJoinTarget(`Join us: ${link}`)).toEqual({ link, address: "kin.example.test" });
    expect(kinJoinTarget("https://kin.example.test/pair#token=abc")).toBeNull();
  });
});

describe("the phone's join form", () => {
  const link = "https://evil.example.test/kin/invite#org.invite.secret";
  const environmentId = EnvironmentId.make("env-in");

  it("only fills the form for an opened or scanned link; Join is what sends it", () => {
    const asked: Array<string> = [];
    const standingOf = (target: { readonly address: string }) => {
      asked.push(target.address);
      return { _tag: "new" } as const;
    };
    // Opening or scanning reads where this phone stands and nothing else: no redeem to run.
    expect(kinJoinArrived(link, standingOf)).toEqual({ problem: null, standing: null });
    expect(kinJoinArrived("", standingOf)).toEqual({ problem: null, standing: null });
    expect(kinJoinArrived("https://x.example/pair#token=t", standingOf).problem).not.toBeNull();
    expect(asked).toEqual(["evil.example.test"]);
    expect(kinJoinPressed(link, standingOf)).toEqual({
      _tag: "redeem",
      target: { link, address: "evil.example.test" },
    });
  });

  it("shows where the phone already stands instead of spending the link", () => {
    const member = { _tag: "member", environmentId } as const;
    expect(kinJoinArrived(link, () => member)).toEqual({ problem: null, standing: member });
    expect(kinJoinPressed(link, () => member)).toEqual({ _tag: "known", standing: member });
    expect(kinJoinPressed("not a link", () => member)._tag).toBe("problem");
  });
});

describe("kinJoinStanding", () => {
  const target = { link, address: "kin.example.test" };
  const saved = (chatOnly: boolean, connected: boolean, url = "https://kin.example.test/") => [
    { environmentId: team, httpBaseUrls: [url], chatOnly, connected },
  ];

  it.each([
    { label: "a Kin this phone has never joined", saved: [], expected: { _tag: "new" } },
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
  ])("is $expected._tag for $label", ({ saved, expected }) => {
    expect(kinJoinStanding(target, saved)).toEqual(expected);
  });
});

describe("kinBrowserJoinStanding", () => {
  it.each([
    { label: "no session", session: null, expected: "new" },
    {
      label: "an unauthenticated or expired session",
      session: { authenticated: false },
      expected: "new",
    },
    {
      label: "a signed-in teammate's chat-only session",
      session: { authenticated: true, permissions: ["kin:chat" as const] },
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
    expect(kinBrowserJoinStanding(session)).toBe(expected);
  });
});

describe("kinJoinFailureMessage", () => {
  it("keeps the spent-link sentence and retells the rest for a teammate", () => {
    expect(
      kinJoinFailureMessage(
        new ConnectionBlockedError({ reason: "authentication", detail: KIN_JOIN_LINK_SPENT }),
      ),
    ).toBe(KIN_JOIN_LINK_SPENT);
    // Only the link's own refusal offers a new link; a dropped connection keeps the same one.
    expect([
      kinJoinNeedsNewLink(KIN_JOIN_LINK_SPENT),
      kinJoinNeedsNewLink(KIN_JOIN_UNREACHABLE),
    ]).toEqual([true, false]);
    expect(
      kinJoinFailureMessage(
        new ConnectionTransientError({ reason: "network", detail: "Failed to fetch environment." }),
      ),
    ).toBe(KIN_JOIN_UNREACHABLE);
    expect(
      kinJoinFailureMessage(
        new ConnectionBlockedError({ reason: "unsupported", detail: "Client not supported." }),
      ),
    ).toBe(KIN_JOIN_UPDATE_APP);
    // Written for an owner pairing a computer; a teammate never reads it.
    expect(
      kinJoinFailureMessage(
        new ConnectionBlockedError({
          reason: "configuration",
          detail: "That address claims to be Studio, which is already saved.",
        }),
      ),
    ).toBe(KIN_JOIN_FAILED);
    expect(kinJoinFailureMessage(new Error("boom"))).toBe(KIN_JOIN_FAILED);
  });
});

describe("the app's shell", () => {
  const teammate = { authenticated: true, permissions: ["kin:chat" as const] };
  const owner = { authenticated: true, permissions: [...AuthStandardClientScopes] };

  it("takes each environment's answer from its own session, and remembers it while unknown", () => {
    const chatOnly = (
      sessions: Partial<Record<string, typeof teammate | typeof owner>>,
      remembered: ReadonlyArray<EnvironmentId>,
    ) =>
      kinChatOnlyEnvironments({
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

  it("offers the Kin tabs a session has been allowed, and no others", () => {
    expect(kinHomeTabs(teammate, false)).toEqual(["chats", "work", "settings"]);
    expect(kinHomeTabs(owner, true)).toEqual(["chats", "work", "team", "memory", "settings"]);
    // A co-owner's session is a teammate's; their kind opens the owner's places.
    expect(kinHomeTabs(teammate, true)).toEqual(["chats", "work", "team", "memory", "settings"]);
    expect(kinHomeTabs(null, false)).toEqual(["chats", "settings"]);
  });

  it("docks Chats and every place of Work the grant reaches and the host has not refused", () => {
    const none = { money: false, clients: false };
    expect(kinDockTabs(owner, true, none)).toEqual(["chats", "tasks", "money", "clients", "files"]);
    expect(kinDockTabs(teammate, true, none)).toEqual([
      "chats",
      "tasks",
      "money",
      "clients",
      "files",
    ]);
    expect(kinDockTabs(owner, true, { ...none, money: true })).toEqual([
      "chats",
      "tasks",
      "clients",
      "files",
    ]);
    // Files is everyone's who reads Work, whatever the host says of their places.
    expect(kinDockTabs(teammate, false, none)).toEqual(["chats", "tasks", "files"]);
    // Anyone else gets the places the host says they reach, and still loses a refused one.
    const reach = kinPlaceReach({
      places: { money: false, clients: true },
      leads: [],
    });
    expect(kinDockTabs(teammate, false, none, reach)).toEqual([
      "chats",
      "tasks",
      "clients",
      "files",
    ]);
    const lead = kinPlaceReach({
      places: { money: false, clients: false },
      leads: [1],
    });
    expect(kinDockTabs(teammate, false, { ...none, money: true }, lead)).toEqual([
      "chats",
      "tasks",
      "clients",
      "files",
    ]);
    expect(kinDockTabs(null, true, none)).toEqual(["chats"]);
  });

  it("moves an open place's read key when the owner switches a place either way, and only then", () => {
    const off = { clients: true, docs: true, money: false };
    const key = (money: boolean, leads: ReadonlyArray<string> = []) =>
      kinViewerReachKey({
        access: "member",
        places: { ...off, money },
        leads: leads.map((recordId) => ({ recordId })),
      });
    expect(key(true)).not.toBe(key(false));
    expect(key(false, ["b", "a"])).toBe(key(false, ["a", "b"]));
    expect(key(false, ["a"])).not.toBe(key(false));
    expect(kinViewerReachKey({ access: "co_owner", places: off })).not.toBe(
      kinViewerReachKey({ access: "member", places: off }),
    );
  });

  it("takes the stored kind once known, and the owner's own session for the owner until then", () => {
    expect(kinViewerOwnerLevel("co_owner", teammate)).toBe(true);
    expect(kinViewerOwnerLevel("member", owner)).toBe(false);
    expect(kinViewerOwnerLevel(null, owner)).toBe(true);
    expect(kinViewerOwnerLevel(null, teammate)).toBe(false);
  });

  it("is only Kin when every saved environment is a teammate's", () => {
    expect(kinAppShell({ ready: false, saved: 1, chatOnly: 1 })).toBe("loading");
    expect(kinAppShell({ ready: true, saved: 0, chatOnly: 0 })).toBe("coding");
    expect(kinAppShell({ ready: true, saved: 1, chatOnly: 1 })).toBe("chatOnly");
    expect(kinAppShell({ ready: true, saved: 2, chatOnly: 1 })).toBe("coding");
  });
});

describe("kinAccessEnded", () => {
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
    expect(kinAccessEnded(blocked("authentication"))).toBe(true);
    expect(kinAccessEnded(blocked("unsupported"))).toBe(false);
    expect(
      kinAccessEnded({
        phase: "backoff",
        lastFailure: new ConnectionTransientError({ reason: "network", detail: "offline" }),
      }),
    ).toBe(false);
    expect(kinAccessEnded({ phase: "connected", lastFailure: null })).toBe(false);
    expect(kinAccessEnded(null)).toBe(false);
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
    expect(kinAccessEnded(blocked(skew))).toBe(false);
    expect(kinAccessEnded(blocked(credentialMissingError("fixture-connection")))).toBe(false);
    // Older DPoP hosts can return the same generic refusal for an invalid proof.
    expect(kinAccessEnded(blocked(mapRemoteDpopEnvironmentError(refusal)))).toBe(false);
    expect(kinAccessEnded(blocked(mapRemoteEnvironmentError(refusal)))).toBe(true);
    expect(
      kinAccessEnded(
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

describe("kinJoinOffersApp", () => {
  it("offers the app on a phone's browser and joins straight away on a computer", () => {
    expect(
      kinJoinOffersApp("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"),
    ).toBe(true);
    expect(kinJoinOffersApp("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130.0")).toBe(true);
    expect(kinJoinOffersApp("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605")).toBe(
      false,
    );
  });
});

describe("kinAccessEndedCopy", () => {
  it("sends a teammate to a new join link and promises no Let back in, which never applies to them", () => {
    for (const device of ["phone", "browser"] as const) {
      for (const left of [false, true]) {
        const detail = mFallback(kinAccessEndedCopy(device, left).detail);
        expect(detail.toLowerCase()).toContain(`this ${device}`);
        expect(detail).toContain(
          "new join link: opening it brings you back with your chats and tasks.",
        );
        expect(detail).not.toContain("Settings");
        expect(detail).not.toContain("back in");
      }
    }
  });
});
