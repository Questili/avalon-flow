import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { describe, expect, it } from "@effect/vitest";
import { mSource } from "gt-i18n";

import {
  avalonJoinSignedInAs,
  avalonJoinStandingCopy,
  avalonJoinSwitchCopy,
  avalonReplacedComputers,
  avalonForgetsAlone,
  avalonSignOutExits,
  avalonSignOutGroup,
  type AvalonExitCandidate,
  type AvalonHeldComputer,
  avalonLeftEverything,
  AVALON_THIS_PHONE_COPY,
} from "./avalonDevice.ts";

const rhea = { orgId: "org-ambermill", personId: "person-rhea" };
const defaultBootstrap = { orgId: STORED_ID.defaultOrg, personId: STORED_ID.defaultOwner };
const held = (
  environmentId: string,
  overrides: Partial<AvalonHeldComputer> = {},
): AvalonHeldComputer => ({
  environmentId,
  label: "Rhea's laptop",
  identity: rhea,
  answering: false,
  origins: ["https://rhea-laptop.tail1234.ts.net"],
  ...overrides,
});

describe("avalonReplacedComputers", () => {
  it("forgets an old pairing only while a newer one of the same verified Avalon host answers", () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly held: ReadonlyArray<AvalonHeldComputer>;
      readonly replaced: ReadonlyArray<string>;
    }> = [
      {
        name: "two old copies beside the one answering on the same verified origin",
        held: [held("old-1"), held("live", { answering: true }), held("old-2")],
        replaced: ["old-1", "old-2"],
      },
      { name: "the only computer, off for now", held: [held("only")], replaced: [] },
      {
        name: "two copies, neither answering",
        held: [held("a"), held("b")],
        replaced: [],
      },
      {
        name: "both answering",
        held: [held("a", { answering: true }), held("b", { answering: true })],
        replaced: [],
      },
      {
        name: "another computer of the same company",
        held: [held("old", { label: "Office desktop" }), held("live", { answering: true })],
        replaced: [],
      },
      {
        name: "another company on a computer of the same name",
        held: [
          held("old", { identity: { orgId: "org-other", personId: "person-rhea" } }),
          held("live", { answering: true }),
        ],
        replaced: [],
      },
      {
        name: "someone else signed in on the same Avalon",
        held: [
          held("old", { identity: { orgId: "org-ambermill", personId: "person-arjun" } }),
          held("live", { answering: true }),
        ],
        replaced: [],
      },
      {
        name: "an old one that never said who it is",
        held: [held("old", { identity: null }), held("live", { answering: true })],
        replaced: [],
      },
      {
        name: "two hosts sharing kin-default and identical computer labels on distinct URLs",
        held: [
          held("offline-host", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            origins: ["https://home-mac.tail1234.ts.net"],
          }),
          held("online-host", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            answering: true,
            origins: ["https://work-mac.tail1234.ts.net"],
          }),
        ],
        replaced: [],
      },
      {
        name: "two hosts sharing kin-default and identical computer labels with unverified origins",
        held: [
          held("offline-relay", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            origins: [],
          }),
          held("online-relay", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            answering: true,
            origins: [],
          }),
        ],
        replaced: [],
      },
      {
        name: "two hosts sharing kin-default and identical computer labels on plain HTTP LAN IPs",
        held: [
          held("home-lan", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            origins: ["http://192.168.1.20:3773"],
          }),
          held("office-lan", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            answering: true,
            origins: ["http://192.168.1.20:3773"],
          }),
        ],
        replaced: [],
      },
      {
        name: "re-paired kin-default host answering at the same verified HTTPS origin",
        held: [
          held("old-pairing", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            origins: ["https://studio.tail1234.ts.net"],
          }),
          held("new-pairing", {
            label: "MacBook Pro",
            identity: defaultBootstrap,
            answering: true,
            origins: ["https://studio.tail1234.ts.net"],
          }),
        ],
        replaced: ["old-pairing"],
      },
      {
        name: "custom org on distinct URLs or missing origins is never auto-forgotten",
        held: [
          held("other-url", { origins: ["https://second-host.tail1234.ts.net"] }),
          held("no-origin", { origins: undefined }),
          held("loopback", { origins: ["http://127.0.0.1:3773"] }),
          held("live", { answering: true }),
        ],
        replaced: [],
      },
    ];
    for (const one of cases) {
      expect(avalonReplacedComputers(one.held), one.name).toEqual(one.replaced);
    }
  });
});

describe("avalonSignOutExits", () => {
  it("gives each team one Sign out, and none to a row that is down and never named its team", () => {
    const row = (
      environmentId: string,
      overrides: Partial<AvalonExitCandidate> = {},
    ): AvalonExitCandidate => ({
      environmentId,
      label: "Studio desktop",
      team: "Ambermill",
      connected: true,
      ...overrides,
    });
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly rows: ReadonlyArray<AvalonExitCandidate>;
      readonly host: string | null;
      readonly exits: ReadonlyArray<string>;
    }> = [
      {
        name: "one team beside old pairings that never answered",
        rows: [
          row("old-1", { team: null, connected: false }),
          row("live"),
          row("old-2", { team: null, connected: false }),
        ],
        host: "live",
        exits: ["live"],
      },
      {
        name: "two teams",
        rows: [row("live"), row("other", { team: "Lumen Grove", label: "Lumen office" })],
        host: "live",
        exits: ["live", "other"],
      },
      {
        name: "another team off for now keeps its Sign out",
        rows: [row("live"), row("other", { team: "Lumen Grove", connected: false })],
        host: "live",
        exits: ["live", "other"],
      },
      {
        name: "the computer Avalon opens on, before it names its team",
        rows: [row("live", { team: null })],
        host: "live",
        exits: ["live"],
      },
      {
        name: "no host yet: the connected copy of a team answers for it",
        rows: [row("down", { connected: false }), row("up")],
        host: null,
        exits: ["up"],
      },
    ];
    for (const one of cases) {
      expect(avalonSignOutExits(one.rows, one.host), one.name).toEqual(one.exits);
    }
  });

  it("signing out of a team takes every held computer of that team, the pressed one first, and no other team's", () => {
    const row = (environmentId: string, overrides: Partial<AvalonExitCandidate> = {}) => ({
      environmentId,
      label: "Studio desktop",
      team: "Ambermill",
      connected: false,
      ...overrides,
    });
    const rows = [
      row("old-1"),
      row("never-named", { team: null }),
      row("other-team", { team: "Lumen Grove" }),
      row("live", { connected: true }),
      row("old-2"),
    ];
    expect(avalonSignOutGroup(rows, "live")).toEqual(["live", "old-1", "old-2"]);
    // A computer that never named its team leaves with the computers of its name.
    expect(
      avalonSignOutGroup([row("live", { team: null }), row("old", { team: null })], "live"),
    ).toEqual(["live", "old"]);
    expect(avalonSignOutGroup(rows, "gone")).toEqual([]);
  });
});

describe("avalonForgetsAlone", () => {
  const row = (environmentId: string, overrides: Partial<AvalonExitCandidate> = {}) => ({
    environmentId,
    label: "Studio desktop",
    team: "Ambermill",
    connected: true,
    ...overrides,
  });
  const forgets = (rows: ReadonlyArray<AvalonExitCandidate>, host: string) => {
    const exits = avalonSignOutExits(rows, host);
    return rows.filter((one) => avalonForgetsAlone(rows, exits, one.environmentId));
  };

  it("lets the connection in use go alone while another computer of its team stays", () => {
    const rows = [row("live"), row("office", { connected: false })];
    expect(forgets(rows, "live").map((one) => one.environmentId)).toEqual(["live", "office"]);
    // Forgetting one never takes the other with it; Sign out is the way to leave them all.
    expect(avalonSignOutGroup(rows, "live")).toEqual(["live", "office"]);
  });

  it("leaves a team's only computer here to its Sign out, and every other team's row its own", () => {
    const rows = [row("live"), row("other", { team: "Lumen Grove", connected: false })];
    expect(forgets(rows, "live")).toEqual([]);
    const stale = [row("live"), row("old", { team: null, connected: false, label: "Old" })];
    expect(forgets(stale, "live").map((one) => one.environmentId)).toEqual(["old"]);
  });
});

describe("avalonJoinSignedInAs", () => {
  it("names who the phone is in as there, and no one when the host never said", () => {
    expect(avalonJoinSignedInAs([{ displayName: " Arjun Rao " }])).toBe("Arjun Rao");
    expect(avalonJoinSignedInAs([{}])).toBeNull();
    expect(avalonJoinSignedInAs([{ displayName: "  " }])).toBeNull();
    expect(avalonJoinSignedInAs([])).toBeNull();
    expect(avalonJoinSignedInAs(null)).toBeNull();
  });
});

describe("avalonLeftEverything", () => {
  it("is true once the last computer this phone held is let go, so the phone starts over", () => {
    expect(avalonLeftEverything(["a", "b"], ["a", "b"])).toBe(true);
    expect(avalonLeftEverything(["a"], ["a", "b"])).toBe(true);
    expect(avalonLeftEverything(["a", "b"], ["a"])).toBe(false);
  });
});

describe("avalonJoinSwitchCopy and avalonJoinStandingCopy", () => {
  it("tailors switch and standing copy for phone vs browser", () => {
    const phoneSwitch = avalonJoinSwitchCopy(null, "phone");
    const browserSwitch = avalonJoinSwitchCopy(null, "browser");
    expect(mSource(phoneSwitch.title)).toContain("this phone");
    expect(mSource(phoneSwitch.detail)).toContain("anything not sent yet are removed");
    expect(mSource(browserSwitch.title)).toContain("this browser");
    expect(mSource(browserSwitch.detail)).toContain("this browser");
    expect(mSource(browserSwitch.detail)).not.toContain("chats it holds");
    expect(mSource(browserSwitch.already)).toContain("This browser is signed in");

    const namedBrowser = avalonJoinSwitchCopy("Arjun", "browser");
    expect(mSource(namedBrowser.title)).toBe("Switch this browser from Arjun?");
    expect(mSource(namedBrowser.detail)).toBe(
      "Arjun is signed out on this browser. Anything typed here but not sent is removed.",
    );
    expect(mSource(namedBrowser.already)).toContain("as Arjun.");
    const namedPhone = avalonJoinSwitchCopy("Arjun", "phone");
    expect(mSource(namedPhone.title)).toBe("Switch this phone from Arjun?");
    expect(mSource(namedPhone.detail)).toContain(
      "Arjun is signed out on this phone. The chats it holds and anything not sent yet are removed.",
    );

    expect(mSource(avalonJoinStandingCopy("phone").fullAccessTitle)).toContain("This phone");
    expect(mSource(avalonJoinStandingCopy("browser").fullAccessTitle)).toContain("This browser");
  });
});

describe("AVALON_THIS_PHONE_COPY.signOutDetail", () => {
  it("says the owner's own way back in, in place of reconnecting from the computer", () => {
    const owner = { team: "Ambermill", computers: ["Studio"], teammate: false } as const;
    expect(AVALON_THIS_PHONE_COPY.signOutDetail(owner)).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. To come back, connect this phone again from Studio.",
    );
    // A teammate comes back with a new join link, with nobody letting the phone back in first.
    expect(AVALON_THIS_PHONE_COPY.signOutDetail({ ...owner, teammate: true })).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. To come back, ask your team owner for a new invite link: it brings back your chats and tasks.",
    );
    expect(
      AVALON_THIS_PHONE_COPY.signOutDetail({
        ...owner,
        comeBack: "You stay signed in on your other devices.",
      }),
    ).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. You stay signed in on your other devices.",
    );
  });
});
