import { describe, expect, it } from "@effect/vitest";
import { mFallback } from "gt-i18n";

import {
  kinJoinSignedInAs,
  kinJoinStandingCopy,
  kinJoinSwitchCopy,
  kinReplacedComputers,
  kinForgetsAlone,
  kinSignOutExits,
  kinSignOutGroup,
  type KinExitCandidate,
  type KinHeldComputer,
  kinLeftEverything,
  KIN_THIS_PHONE_COPY,
} from "./kinDevice.ts";

const rhea = { orgId: "org-ambermill", personId: "person-rhea" };
const held = (
  environmentId: string,
  overrides: Partial<KinHeldComputer> = {},
): KinHeldComputer => ({
  environmentId,
  label: "Rhea's laptop",
  identity: rhea,
  answering: false,
  ...overrides,
});

describe("kinReplacedComputers", () => {
  it("forgets an old pairing only while a newer one of the same Kin answers", () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly held: ReadonlyArray<KinHeldComputer>;
      readonly replaced: ReadonlyArray<string>;
    }> = [
      {
        name: "two old copies beside the one answering",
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
        name: "someone else signed in on the same Kin",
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
    ];
    for (const one of cases) {
      expect(kinReplacedComputers(one.held), one.name).toEqual(one.replaced);
    }
  });
});

describe("kinSignOutExits", () => {
  it("gives each team one Sign out, and none to a row that is down and never named its team", () => {
    const row = (
      environmentId: string,
      overrides: Partial<KinExitCandidate> = {},
    ): KinExitCandidate => ({
      environmentId,
      label: "Studio desktop",
      team: "Ambermill",
      connected: true,
      ...overrides,
    });
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly rows: ReadonlyArray<KinExitCandidate>;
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
        name: "the computer Kin opens on, before it names its team",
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
      expect(kinSignOutExits(one.rows, one.host), one.name).toEqual(one.exits);
    }
  });

  it("signing out of a team takes every held computer of that team, the pressed one first, and no other team's", () => {
    const row = (environmentId: string, overrides: Partial<KinExitCandidate> = {}) => ({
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
    expect(kinSignOutGroup(rows, "live")).toEqual(["live", "old-1", "old-2"]);
    // A computer that never named its team leaves with the computers of its name.
    expect(
      kinSignOutGroup([row("live", { team: null }), row("old", { team: null })], "live"),
    ).toEqual(["live", "old"]);
    expect(kinSignOutGroup(rows, "gone")).toEqual([]);
  });
});

describe("kinForgetsAlone", () => {
  const row = (environmentId: string, overrides: Partial<KinExitCandidate> = {}) => ({
    environmentId,
    label: "Studio desktop",
    team: "Ambermill",
    connected: true,
    ...overrides,
  });
  const forgets = (rows: ReadonlyArray<KinExitCandidate>, host: string) => {
    const exits = kinSignOutExits(rows, host);
    return rows.filter((one) => kinForgetsAlone(rows, exits, one.environmentId));
  };

  it("lets the connection in use go alone while another computer of its team stays", () => {
    const rows = [row("live"), row("office", { connected: false })];
    expect(forgets(rows, "live").map((one) => one.environmentId)).toEqual(["live", "office"]);
    // Forgetting one never takes the other with it; Sign out is the way to leave them all.
    expect(kinSignOutGroup(rows, "live")).toEqual(["live", "office"]);
  });

  it("leaves a team's only computer here to its Sign out, and every other team's row its own", () => {
    const rows = [row("live"), row("other", { team: "Lumen Grove", connected: false })];
    expect(forgets(rows, "live")).toEqual([]);
    const stale = [row("live"), row("old", { team: null, connected: false, label: "Old" })];
    expect(forgets(stale, "live").map((one) => one.environmentId)).toEqual(["old"]);
  });
});

describe("kinJoinSignedInAs", () => {
  it("names who the phone is in as there, and no one when the host never said", () => {
    expect(kinJoinSignedInAs([{ displayName: " Arjun Rao " }])).toBe("Arjun Rao");
    expect(kinJoinSignedInAs([{}])).toBeNull();
    expect(kinJoinSignedInAs([{ displayName: "  " }])).toBeNull();
    expect(kinJoinSignedInAs([])).toBeNull();
    expect(kinJoinSignedInAs(null)).toBeNull();
  });
});

describe("kinLeftEverything", () => {
  it("is true once the last computer this phone held is let go, so the phone starts over", () => {
    expect(kinLeftEverything(["a", "b"], ["a", "b"])).toBe(true);
    expect(kinLeftEverything(["a"], ["a", "b"])).toBe(true);
    expect(kinLeftEverything(["a", "b"], ["a"])).toBe(false);
  });
});

describe("kinJoinSwitchCopy and kinJoinStandingCopy", () => {
  it("tailors switch and standing copy for phone vs browser", () => {
    const phoneSwitch = kinJoinSwitchCopy(null, "phone");
    const browserSwitch = kinJoinSwitchCopy(null, "browser");
    expect(mFallback(phoneSwitch.title)).toContain("this phone");
    expect(mFallback(phoneSwitch.detail)).toContain("chats it holds are removed");
    expect(mFallback(browserSwitch.title)).toContain("this browser");
    expect(mFallback(browserSwitch.detail)).toContain("this browser");
    expect(mFallback(browserSwitch.detail)).not.toContain("chats it holds are removed");
    expect(mFallback(browserSwitch.already)).toContain("This browser is signed in");

    const namedBrowser = kinJoinSwitchCopy("Arjun", "browser");
    expect(mFallback(namedBrowser.title)).toBe("Switch this browser from Arjun?");
    expect(mFallback(namedBrowser.detail)).toBe(
      "This link signs in the person it was made for. Arjun is signed out on this browser.",
    );
    expect(mFallback(namedBrowser.already)).toContain("as Arjun.");
    const namedPhone = kinJoinSwitchCopy("Arjun", "phone");
    expect(mFallback(namedPhone.title)).toBe("Switch this phone from Arjun?");
    expect(mFallback(namedPhone.detail)).toContain(
      "Arjun is signed out on this phone, and the chats it holds are removed.",
    );

    expect(mFallback(kinJoinStandingCopy("phone").fullAccessTitle)).toContain("This phone");
    expect(mFallback(kinJoinStandingCopy("browser").fullAccessTitle)).toContain("This browser");
  });
});

describe("KIN_THIS_PHONE_COPY.signOutDetail", () => {
  it("says the owner's own way back in, in place of reconnecting from the computer", () => {
    const owner = { team: "Ambermill", computers: ["Studio"], teammate: false } as const;
    expect(KIN_THIS_PHONE_COPY.signOutDetail(owner)).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. This phone is then kept out: to come back, let it back in under Your devices on another device, then connect it again from Studio.",
    );
    // A teammate's phone is kept out too: only the owner lets it in, and a new join link brings it back.
    expect(KIN_THIS_PHONE_COPY.signOutDetail({ ...owner, teammate: true })).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. This phone is then kept out: to come back, ask your team owner to let it back in from your page in Team and send you a new join link, which brings back your chats and tasks.",
    );
    expect(
      KIN_THIS_PHONE_COPY.signOutDetail({
        ...owner,
        comeBack: "You stay signed in on your other devices.",
      }),
    ).toBe(
      "This phone signs out of Ambermill on Studio and removes the chats it holds. You stay signed in on your other devices.",
    );
  });
});
