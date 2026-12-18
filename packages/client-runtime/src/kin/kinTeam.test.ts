import { KIN_BUSY } from "./kinAnswers.ts";
import { describe, expect, it } from "@effect/vitest";
import {
  KinChatError,
  KinInviteId,
  KinOrgId,
  KinPersonId,
  type KinPeopleCreateInviteResult,
} from "@t3tools/contracts";
import { inspectKinJoinLink, resolveKinInviteTarget } from "@t3tools/shared/kinJoinLink";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import type { AtomCommandResult } from "../state/runtime.ts";

import {
  KIN_NEW_TEAMMATE_SEES,
  KIN_TEAM_GROUPS,
  KIN_TEAM_NO_EDITS,
  createKinTeamActions,
  kinInviteLink,
  kinInviteTyped,
  KIN_INVITE_LOCAL_ONLY_NOTE,
  KIN_INVITE_PUBLIC_HTTP_NOTE,
  kinInviteLiveState,
  kinInviteSharePayload,
  kinInviteTargetJoined,
  kinShareLink,
  kinTeamShareContext,
  kinNamesakeHandle,
  kinOpenCountsFollower,
  kinPickLine,
  kinPickablePeople,
  kinRemovedNamesake,
  kinTeamEntrySummary,
  kinTeamSearch,
  kinTeamView,
  kinTeammateActions,
  kinTeammateKind,
  kinTeammateNameMatch,
  kinTeammatePage,
  kinTeammateKindEditable,
  type KinTeamEdits,
  type KinTeamList,
} from "./kinTeam.ts";

const orgId = KinOrgId.make("org");
const owner = KinPersonId.make("owner");
const mira = KinPersonId.make("mira");
const tomas = KinPersonId.make("tomas");
const person = (personId: KinPersonId, displayName: string) => ({
  personId,
  orgId,
  handle: personId,
  displayName,
  githubLogin: null,
  createdAt: "2026-11-01T00:00:00.000Z",
});
const invite = (id: string, displayName: string, personId: KinPersonId | null = null) => ({
  inviteId: KinInviteId.make(id),
  personId,
  displayName,
  handle: displayName.toLowerCase(),
  createdAt: "2026-11-10T00:00:00.000Z",
  expiresAt: "2026-11-17T12:00:00.000Z",
});
const list: KinTeamList = {
  people: [person(tomas, "Tomas"), person(owner, "Olu"), person(mira, "Mira")],
  joined: [mira],
  invites: [invite("i-new", "Anouk"), invite("i-tomas", "Tomas", tomas)],
};
const states = (edits: KinTeamEdits, from: KinTeamList = list) =>
  kinTeamView(from, edits, owner).map((row) => [row.name, row.state, row.inviteId]);

describe("kinTeamView", () => {
  it("tells apart you, joined, invited and no access, and ties an unopened link to its person", () => {
    expect(states(KIN_TEAM_NO_EDITS)).toEqual([
      ["Olu", "you", null],
      ["Mira", "joined", null],
      ["Anouk", "invited", "i-new"],
      ["Tomas", "no_access", "i-tomas"],
    ]);
    // The list's row: who they are as its line, and a status only when they aren't simply here.
    const withProfiles: KinTeamList = {
      ...list,
      people: [...list.people, person(KinPersonId.make("ines"), "Ines")],
      profiles: [
        { personId: mira, roleTags: ["design"], awayUntil: "2026-11-30" },
        { personId: owner, roleTags: [] },
      ] as never,
    };
    expect(
      kinTeamView(withProfiles, KIN_TEAM_NO_EDITS, owner).map((row) => [
        row.name,
        row.line,
        row.status,
      ]),
    ).toEqual([
      ["Olu", "You", null],
      ["Mira", "Design", "Away"],
      ["Anouk", "", "Invited"],
      ["Ines", "", "No access"],
      ["Tomas", "", "Invited"],
    ]);
    expect(kinTeamEntrySummary(list, owner)).toBe("1 teammate, 1 hasn't joined yet");
    // A co-owner's count holds the owner too: every row the Team page lists besides their own.
    const asMira = {
      ...list,
      people: [{ ...person(owner, "Olu"), access: "owner" as const }, person(mira, "Mira")],
    };
    expect(kinTeamEntrySummary(asMira, mira)).toBe("1 teammate, 1 hasn't joined yet");
    expect(
      kinTeamEntrySummary({ people: [person(owner, "Olu")], joined: [], invites: [] }, owner),
    ).toBe("Add the people you work with");
  });

  it("finds people by every typed word in their name, roles or line", () => {
    const rows = kinTeamView(list, KIN_TEAM_NO_EDITS, owner);
    const first = rows[1]!;
    const word = first.name.split(" ")[0]!.toUpperCase();
    expect(kinTeamSearch(rows, word).map((row) => row.key)).toContain(first.key);
    expect(kinTeamSearch(rows, `${word} nobody-has-this`)).toEqual([]);
    expect(kinTeamSearch(rows, "  ")).toBe(rows);
  });

  it("offers the way back that fits where each person stands", () => {
    const [you, joined, invited, noAccess] = kinTeamView(list, KIN_TEAM_NO_EDITS, owner);
    expect(kinTeammateActions(you!)).toEqual({ link: null, cancel: null, remove: false });
    expect(kinTeammateActions(joined!)).toMatchObject({ cancel: null, remove: true });
    expect(kinTeammateActions(invited!)).toMatchObject({
      link: { label: "Make a new link" },
      cancel: { label: "Cancel invite" },
      remove: false,
    });
    // An unopened link is still a way in, so it can be taken away.
    expect(kinTeammateActions(noAccess!)).toMatchObject({ remove: true });
    // Already removed, the link out is ended by cancelling it, never by removing them again.
    const [, , , removed] = kinTeamView(
      { ...list, removed: [{ personId: tomas, access: "member" }] },
      KIN_TEAM_NO_EDITS,
      owner,
    );
    expect(kinTeammateActions(removed!)).toMatchObject({
      cancel: { label: "Cancel unopened link" },
      remove: false,
    });
  });

  it("shows both as owners, protects the host and lets either manage another owner", () => {
    const kinds: KinTeamList = {
      ...list,
      people: [
        { ...person(owner, "Olu"), access: "owner" },
        { ...person(mira, "Mira"), access: "co_owner" },
      ],
    };
    // Mira, a co-owner, looking: the owner is shown as the owner, with nothing to do there.
    const [you, theOwner] = kinTeamView(kinds, KIN_TEAM_NO_EDITS, mira);
    expect([you?.detail, theOwner?.state, theOwner?.detail]).toEqual(["You", "owner", "Owner"]);
    expect([you?.line, theOwner?.line]).toEqual(["You · Owner", "Owner"]);
    expect(kinTeammateActions(theOwner!, "co_owner")).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    expect(kinTeammateKindEditable(theOwner!, "owner")).toBe(false);
    const [, coOwner] = kinTeamView(kinds, KIN_TEAM_NO_EDITS, owner);
    expect([coOwner?.detail, coOwner?.line]).toEqual(["Owner", "Owner"]);
    // Their kind comes first and their role after, written the same way on every row.
    const [, withRole] = kinTeamView(
      { ...kinds, profiles: [{ personId: mira, roleTags: ["design"] }] as never },
      KIN_TEAM_NO_EDITS,
      owner,
    );
    expect(withRole?.line).toBe("Owner · Design");
    expect(KIN_TEAM_GROUPS.seesDefault(KIN_NEW_TEAMMATE_SEES)).toBe(
      "Teammate · can also see Clients",
    );
    expect(kinTeammateActions(coOwner!, "co_owner").remove).toBe(true);
    expect(kinTeammateActions(coOwner!, "owner").remove).toBe(true);
    expect(kinTeammateKindEditable(coOwner!, "owner")).toBe(true);
    expect(kinTeammateKindEditable(coOwner!, "co_owner")).toBe(true);
    // Removed, the owner's picker holds the level a new link brings them back at, not the
    // member's level the host holds meanwhile; a host that doesn't say keeps today's.
    const away = (back?: "co_owner" | "member") =>
      kinTeamView(
        {
          ...kinds,
          people: [{ ...person(owner, "Olu"), access: "owner" }, person(mira, "Mira")],
          removed: [{ personId: mira, ...(back === undefined ? {} : { access: back }) }],
        },
        KIN_TEAM_NO_EDITS,
        owner,
      )[1]!;
    expect(kinTeammateKind(away("co_owner"))).toBe("co_owner");
    expect(kinTeammateKind(away("member"))).toBe("member");
    expect(kinTeammateKind(away())).toBe("member");
    expect(kinTeammateKindEditable(away("co_owner"), "owner")).toBe(true);
  });

  it("carries a member's places and says which projects they lead", () => {
    const placed: KinTeamList = {
      ...list,
      people: [{ ...person(mira, "Mira"), access: "member" }],
      joined: [mira],
      invites: [],
      places: [
        {
          personId: mira,
          clients: true,
          docs: false,
          money: false,
          leads: [{ recordId: "p1" as never, key: "P-1", title: "Atlas" as never }],
        },
      ],
    };
    const [row] = kinTeamView(placed, KIN_TEAM_NO_EDITS, owner);
    expect([row?.detail, row?.line, row?.places?.clients]).toEqual([
      "Leads Atlas",
      "Teammate · Leads Atlas",
      true,
    ]);
  });

  it("opens a teammate's page on what they can see and do, with the rest folded and removal last", () => {
    const placed: KinTeamList = {
      ...list,
      places: [{ personId: mira, clients: true, docs: true, money: false, leads: [] }],
    };
    const [, joined, invited, noAccess] = kinTeamView(placed, KIN_TEAM_NO_EDITS, owner);
    expect(kinTeammatePage(joined!, "owner")).toEqual({
      canSee: true,
      canDo: true,
      folds: ["tasks", "projects", "reach", "profile", "devices"],
      link: "devices",
      remove: true,
    });
    // Before they join there is no person yet: the link is the page.
    expect(kinTeammatePage(invited!, "owner")).toEqual({
      canSee: false,
      canDo: false,
      folds: [],
      link: "open",
      remove: false,
    });
    // Without a device, the link to let them back in stays open, and there are no devices to fold.
    expect(kinTeammatePage(noAccess!, "owner")).toMatchObject({
      folds: ["tasks", "reach", "profile"],
      link: "open",
      remove: true,
    });
    // A co-owner looking at another: they can change the level, but there are no place switches.
    const coOwner = kinTeamView(
      { ...list, people: [{ ...person(mira, "Mira"), access: "co_owner" }] },
      KIN_TEAM_NO_EDITS,
      owner,
    )[0]!;
    expect(kinTeammatePage(coOwner, "co_owner")).toEqual({
      canSee: false,
      canDo: true,
      folds: ["tasks", "reach", "profile", "devices"],
      link: "devices",
      remove: true,
    });
    // A teammate handed `people` gets link/cancel/remove for teammates, never for owners.
    expect(kinTeammateActions(joined!, "member", true).remove).toBe(true);
    expect(kinTeammateActions(joined!, "member", true).link?.label).toBe("Link for another device");
    expect(kinTeammateActions(coOwner, "member", true)).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    expect(kinTeammateActions(joined!, "member", false)).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    // Their page: devices, the link and removal, but never the level or anything on an owner's.
    expect(kinTeammatePage(joined!, "member", true)).toEqual({
      canSee: true,
      canDo: false,
      folds: ["tasks", "projects", "reach", "profile", "devices"],
      link: "devices",
      remove: true,
    });
    expect(kinTeammatePage(coOwner, "member", true)).toMatchObject({
      canDo: false,
      link: null,
      remove: false,
    });
    expect(kinTeammatePage(joined!, "member")).toMatchObject({
      canDo: false,
      link: null,
      remove: false,
    });
  });

  it("warns, never refuses, when a new name shares a first name with the team or an open invite", () => {
    expect(kinTeammateNameMatch(list, "mira k")).toBe(
      "Someone called Mira is already on the team. Make the link only if this is someone else.",
    );
    expect(kinTeammateNameMatch(list, " Anouk ")).toBe(
      "Anouk already has an invite that hasn't been opened. Make the link only if this is someone else.",
    );
    expect(kinTeammateNameMatch(list, "Priya")).toBeNull();
    expect(kinTeammateNameMatch(list, "  ")).toBeNull();
    // Someone removed is the host's bring-back offer, not this warning.
    expect(
      kinTeammateNameMatch({ ...list, removed: [{ personId: tomas, access: "member" }] }, "Tomas"),
    ).toBeNull();
  });
});

describe("kinInviteLink", () => {
  it("is the link the phone app and the browser both redeem", () => {
    const secret = "kin-default.0b6f.AbC_d-9";
    const link = kinInviteLink("https://kin.example.test:8443/", secret);
    expect(link).toBe(`https://kin.example.test:8443/kin/invite#${secret}`);
    expect(resolveKinInviteTarget(link)).toMatchObject({
      credential: secret,
      httpBaseUrl: "https://kin.example.test:8443/",
    });
  });
});

describe("kinInviteTyped", () => {
  it.each([
    ["nothing typed", "", KIN_NEW_TEAMMATE_SEES, false],
    ["only spaces", "   ", KIN_NEW_TEAMMATE_SEES, false],
    ["a name", "Ishaan", KIN_NEW_TEAMMATE_SEES, true],
    ["a switch moved", "", { ...KIN_NEW_TEAMMATE_SEES, money: true }, true],
  ] as const)("%s: asks before closing is %s", (_what, name, sees, typed) => {
    expect(kinInviteTyped({ name, sees })).toBe(typed);
  });
});

describe("kinShareLink", () => {
  it("prefers the public address and warns if the resulting link is local-only or refused", () => {
    const secret = "kin-default.0b6f.AbC_d-9";
    const cases = [
      // Public given: on it, whatever this device reaches Kin at.
      [
        "https://kin.ambermill.example.test",
        "https://office.example.test/",
        "https://kin.ambermill.example.test/",
        null,
      ],
      [
        "https://kin.ambermill.example.test",
        "http://localhost:5733/",
        "https://kin.ambermill.example.test/",
        null,
      ],
      [
        "http://kin.example.test",
        "http://192.168.1.3/",
        "http://kin.example.test/",
        KIN_INVITE_PUBLIC_HTTP_NOTE,
      ],
      [
        undefined,
        "http://kin.example.test/",
        "http://kin.example.test/",
        KIN_INVITE_PUBLIC_HTTP_NOTE,
      ],
      [undefined, "http://192.168.1.3/", "http://192.168.1.3/", null],
      [undefined, "https://kin.example.test/", "https://kin.example.test/", null],
      [undefined, "http://localhost:5733/", "http://localhost:5733/", KIN_INVITE_LOCAL_ONLY_NOTE],
      [undefined, "http://127.0.0.1:3773", "http://127.0.0.1:3773/", KIN_INVITE_LOCAL_ONLY_NOTE],
    ] as const;
    for (const [publicUrl, httpBaseUrl, base, note] of cases)
      expect(kinShareLink({ publicUrl, httpBaseUrl }, secret)).toEqual({
        link: `${base}kin/invite#${secret}`,
        note,
        scannable: note === null,
      });
  });
});

describe("kinInviteSharePayload", () => {
  it("builds contextual title, framing text, and a single parseable invite URL", () => {
    const link = kinInviteLink("https://kin.ambermill.example.test/", "kin-default.0b6f.AbC_d-9");
    const full = kinInviteSharePayload({
      link,
      displayName: "Anouk",
      workspaceName: "Ambermill",
      inviterName: "Olu",
    });
    expect(full.title).toBe("Join Ambermill on Avalon Flow");
    expect(full.text).toBe(
      "Olu invited you to join Ambermill as Anouk. This invite link works once.",
    );
    expect(full.url).toBe(link);
    expect(full.message).toBe(`${full.text}\n\n${link}`);
    expect(inspectKinJoinLink(full.message)).toEqual({
      _tag: "Link",
      url: link,
      origin: "https://kin.ambermill.example.test",
    });

    const workspaceOnly = kinInviteSharePayload({
      link,
      displayName: "Anouk",
      workspaceName: "Ambermill",
    });
    expect(workspaceOnly.title).toBe("Join Ambermill on Avalon Flow");
    expect(workspaceOnly.text).toContain("Ambermill");
    expect(workspaceOnly.text).toContain("Anouk");
    expect(inspectKinJoinLink(workspaceOnly.message)).toMatchObject({ _tag: "Link", url: link });

    const inviterOnly = kinInviteSharePayload({
      link,
      displayName: "Anouk",
      inviterName: "Olu",
    });
    expect(inviterOnly.title).toBe("Join Avalon Flow");
    expect(inviterOnly.text).toContain("Olu");
    expect(inspectKinJoinLink(inviterOnly.message)).toMatchObject({ _tag: "Link", url: link });

    const fallback = kinInviteSharePayload({ link, displayName: " Anouk " });
    expect(fallback.title).toBe("Join Avalon Flow");
    expect(fallback.text).toContain("Anouk");
    expect(inspectKinJoinLink(fallback.message)).toMatchObject({ _tag: "Link", url: link });
  });

  it("reads workspace and inviter names from orgs with fallback to the team list", () => {
    const orgs = {
      orgs: [{ orgId, name: "Ambermill", createdAt: "2026-11-01T00:00:00.000Z", agents: [] }],
      me: [{ orgId, personId: owner, displayName: "Olu" }],
    };
    expect(kinTeamShareContext(orgs, orgId, list, owner)).toEqual({
      workspaceName: "Ambermill",
      inviterName: "Olu",
    });
    expect(kinTeamShareContext(null, orgId, list, owner)).toEqual({
      workspaceName: null,
      inviterName: "Olu",
    });
  });
});

describe("kinInviteLiveState", () => {
  const beforeExpiry = Date.parse("2026-11-12T00:00:00.000Z");
  const afterExpiry = Date.parse("2026-11-18T00:00:00.000Z");
  const anouk = KinPersonId.make("anouk");
  const newInvite = {
    inviteId: KinInviteId.make("i-anouk"),
    personId: null,
    handle: "anouk",
    expiresAt: "2026-11-17T12:00:00.000Z",
  };

  it("tracks a new teammate invite from pending creation through waiting, joined, cancelled, and expired", () => {
    const baseList: KinTeamList = {
      people: [person(owner, "Olu")],
      joined: [],
      invites: [],
    };
    // Before post-create refresh settles, the invite is not in list.invites yet: stay waiting.
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");

    // Once list.invites includes the invite: waiting.
    const withInvite: KinTeamList = {
      ...baseList,
      invites: [invite("i-anouk", "Anouk", null)],
    };
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: withInvite,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");

    // Teammate redeems: invite disappears and person appears in people + joined.
    const afterRedeem: KinTeamList = {
      people: [person(owner, "Olu"), { ...person(anouk, "Anouk"), handle: "anouk" }],
      joined: [anouk],
      invites: [],
    };
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: afterRedeem,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Fast redemption before the first invites refresh even observed the invite: still joined.
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: afterRedeem,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Manual cancellation in edits.cancelled is never treated as joined.
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: { ...KIN_TEAM_NO_EDITS, cancelled: new Set([newInvite.inviteId]) },
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("expired");

    // Remote cancellation (gone from list.invites, person never joined): expired.
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("expired");

    // Past expiresAt: expired even if still in list.invites.
    expect(
      kinInviteLiveState({
        invite: newInvite,
        list: withInvite,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: afterExpiry,
      }),
    ).toBe("expired");
  });

  it("says joined only for a teammate who was not signed in when the link was made", () => {
    const reinviteTomas = {
      inviteId: KinInviteId.make("i-tomas-2"),
      personId: tomas,
      handle: "tomas",
      expiresAt: "2026-11-17T12:00:00.000Z",
    };
    // Removed teammate before refresh settles: waiting.
    expect(
      kinInviteLiveState({
        invite: reinviteTomas,
        list: { people: [person(owner, "Olu"), person(tomas, "Tomas")], joined: [], invites: [] },
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Removed teammate redeems after invite was observed: joined.
    expect(
      kinInviteLiveState({
        invite: reinviteTomas,
        list: {
          people: [person(owner, "Olu"), person(tomas, "Tomas")],
          joined: [tomas],
          invites: [],
        },
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Already-joined teammate ("Link for another device"): waiting before seen.
    const deviceInviteMira = {
      inviteId: KinInviteId.make("i-mira-2"),
      personId: mira,
      handle: "mira",
      expiresAt: "2026-11-17T12:00:00.000Z",
    };
    const miraJoinedList: KinTeamList = {
      people: [person(owner, "Olu"), person(mira, "Mira")],
      joined: [mira],
      invites: [],
    };
    expect(kinInviteTargetJoined(deviceInviteMira, miraJoinedList)).toBe(true);
    expect(kinInviteTargetJoined(reinviteTomas, { joined: [] })).toBe(false);
    // No list read yet: an existing person counts as signed in, a brand-new one never does.
    expect(kinInviteTargetJoined(deviceInviteMira, null)).toBe(true);
    expect(kinInviteTargetJoined(newInvite, null)).toBe(false);
    expect(
      kinInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Once observed in list.invites, still waiting until it disappears.
    expect(
      kinInviteLiveState({
        invite: deviceInviteMira,
        list: { ...miraJoinedList, invites: [invite("i-mira-2", "Mira", mira)] },
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Gone from list.invites: used, or cancelled by another owner whose cancel never reaches
    // this client's edits. Mira was signed in all along, so it never reads "joined".
    expect(
      kinInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("used");
    // Cancelled device invite for already-joined teammate: expired, never joined.
    expect(
      kinInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: { ...KIN_TEAM_NO_EDITS, cancelled: new Set([deviceInviteMira.inviteId]) },
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("expired");
    // Expired device invite for already-joined teammate: expired, never joined.
    expect(
      kinInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: KIN_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: afterExpiry,
      }),
    ).toBe("expired");
  });
});

const made: KinPeopleCreateInviteResult = {
  inviteId: KinInviteId.make("i-fresh"),
  secret: "kin-default.i-fresh.s3cret",
  displayName: "Tomas",
  handle: "tomas",
  expiresAt: "2026-11-18T00:00:00.000Z",
};
const refused = (reason: KinChatError["reason"]): AtomCommandResult<never, unknown> =>
  AsyncResult.failure(Cause.fail(new KinChatError({ reason, message: "host words" })));
const ok = <A>(value: A): AtomCommandResult<A, unknown> => AsyncResult.success(value);

function harness(answers: {
  readonly create?: () => AtomCommandResult<KinPeopleCreateInviteResult, unknown>;
  readonly revoke?: () => AtomCommandResult<unknown, unknown>;
  readonly remove?: () => AtomCommandResult<unknown, unknown>;
}) {
  const calls: Array<string> = [];
  let edits = KIN_TEAM_NO_EDITS;
  const seen: Array<KinTeamEdits> = [];
  const actions = createKinTeamActions({
    orgId,
    createInvite: async (input) => {
      calls.push(`create:${input.displayName}:${input.personId ?? "new"}`);
      return (answers.create ?? (() => ok(made)))();
    },
    revokeInvite: async (input) => {
      calls.push(`revoke:${input.inviteId}`);
      return (answers.revoke ?? (() => ok<unknown>({ revoked: true })))();
    },
    removeAccess: async (input) => {
      calls.push(`remove:${input.personId}`);
      return (answers.remove ?? (() => ok<unknown>({ revoked: true })))();
    },
    setAccess: async (input) => {
      calls.push(`access:${input.personId}:${input.access}`);
      return ok<unknown>(input);
    },
    update: (change) => {
      edits = change(edits);
      seen.push(edits);
    },
    refresh: async () => {
      calls.push("refresh");
    },
  });
  return { actions, calls, seen, edits: () => edits };
}

describe("createKinTeamActions", () => {
  it("stops the unopened link before making its replacement", async () => {
    const { actions, calls } = harness({});
    const result = await actions.makeLink({
      displayName: "Tomas",
      personId: tomas,
      replaces: KinInviteId.make("i-tomas"),
    });
    expect(calls.filter((call) => call !== "refresh")).toEqual([
      "revoke:i-tomas",
      "create:Tomas:tomas",
    ]);
    expect(result).toMatchObject({ ok: true, invite: { secret: made.secret, replaced: true } });
  });

  it("treats a link that is already gone as stopped, and makes no link when stopping fails", async () => {
    const gone = harness({ revoke: () => refused("not_found") });
    const replaces = KinInviteId.make("i-new");
    expect(
      (await gone.actions.makeLink({ displayName: "Anouk", personId: null, replaces })).ok,
    ).toBe(true);
    const offline = harness({ revoke: () => refused("unavailable") });
    expect(
      (await offline.actions.makeLink({ displayName: "Anouk", personId: null, replaces })).ok,
    ).toBe(false);
    expect(offline.calls).not.toContain("create:Anouk:new");
    // The row comes back: the old link still works.
    expect(states(offline.edits())).toContainEqual(["Anouk", "invited", "i-new"]);
    expect(offline.edits().problem).toBe(`Couldn't cancel this invite. ${KIN_BUSY}`);
  });

  it("says the earlier link is gone when the replacement could not be made", async () => {
    const { actions } = harness({ create: () => refused("unavailable") });
    const result = await actions.makeLink({
      displayName: "Anouk",
      personId: null,
      replaces: KinInviteId.make("i-new"),
    });
    expect(result).toEqual({
      ok: false,
      problem: `Couldn't make this link. ${KIN_BUSY} The earlier link was stopped.`,
    });
  });

  it("offers to bring back the removed person a new name matches, in the host's words", async () => {
    const { actions } = harness({ create: () => refused("conflict") });
    expect(
      await actions.makeLink({ displayName: "Tomas", personId: null, replaces: null }),
    ).toEqual({ ok: false, problem: "host words", bringBack: true });
    // Tomas has no access; Mira, who has joined, and the owner are never a namesake to bring back.
    expect(kinRemovedNamesake(list, " tomas ")?.personId).toBe(tomas);
    expect(kinRemovedNamesake(list, "Mira")).toBeNull();
    // Someone else named Tomas joins: both rows and the picker line read apart by handle.
    const other = KinPersonId.make("tomas-2");
    const both = {
      ...list,
      people: [...list.people, person(other, "Tomas")],
      joined: [mira, other],
    };
    expect(
      kinTeamView(both, KIN_TEAM_NO_EDITS, owner)
        .filter((row) => row.name === "Tomas")
        .map((row) => row.detail.split(" · ")[0]),
    ).toEqual(["@tomas-2", "@tomas"]);
    expect(kinNamesakeHandle(both.people, person(mira, "Mira"))).toBeNull();
    expect(kinPickLine(kinNamesakeHandle(both.people, person(other, "Tomas")), "Invited")).toBe(
      "@tomas-2 · Invited",
    );
  });

  it("shows a removal at once, takes it back on refusal, and after a yes lets the host's list speak", async () => {
    const no = harness({ remove: () => refused("not_allowed") });
    const pending = no.actions.removeAccess(mira);
    expect(states(no.edits())).toContainEqual(["Mira", "no_access", null]);
    expect(await pending).toBe(false);
    expect(states(no.edits())).toContainEqual(["Mira", "joined", null]);
    expect(no.edits().problem).toBe("Only an owner can remove their access.");

    const yes = harness({});
    expect(await yes.actions.removeAccess(tomas)).toBe(true);
    // Held as removed, unopened link and all, until the list was read again; then the host decides,
    // so a new link made afterwards shows on the row.
    expect(yes.seen.map((edits) => edits.removed.has(tomas))).toEqual([true, false]);
    expect(yes.calls).toEqual(["remove:tomas", "refresh"]);
    expect(states(yes.edits())).toContainEqual(["Tomas", "no_access", "i-tomas"]);
  });
});

describe("kinOpenCountsFollower", () => {
  it("reads the counts again when a task change lands, once per change for every open screen", () => {
    const follow = kinOpenCountsFollower();
    // [company, Work's task change number or null while it isn't live, read again?]
    const steps: ReadonlyArray<readonly [string, number | null, boolean]> = [
      ["a", null, false], // Work not live yet: nothing to follow
      ["a", 4, true], // first seen: the counts may predate it (avatars keep them alive)
      ["a", 4, false], // a second screen showing counts over the first
      ["a", 5, true], // a task finished
      ["a", null, false], // offline: keep what is shown
      ["a", 5, false], // back, nothing moved
      ["b", 5, true], // another company follows on its own
      ["a", 2, true], // the stream started over
    ];
    expect(steps.map(([key, seq]) => follow(key, seq))).toEqual(steps.map(([, , read]) => read));

    // A stream epoch reset landing on the identical sequence number still triggers one refresh.
    const markFollow = kinOpenCountsFollower();
    expect(markFollow("a", { seq: 5, epoch: 1 })).toBe(true);
    expect(markFollow("a", { seq: 5, epoch: 1 })).toBe(false);
    expect(markFollow("a", { seq: 5, epoch: 2 })).toBe(true);
    expect(markFollow("a", { seq: 5, epoch: 2 })).toBe(false);
  });
});

describe("kinPickablePeople", () => {
  it("leaves out whoever the host says the viewer is kept apart from", () => {
    const [zoya, arjun, meera] = ["zoya", "arjun", "meera"].map((id) => ({
      personId: KinPersonId.make(id),
    }));
    const joined = [zoya!.personId, arjun!.personId];
    const pick = (apart?: ReadonlyArray<KinPersonId>) =>
      kinPickablePeople([zoya!, arjun!, meera!], joined, [meera!.personId], apart).map(
        ({ person, invited }) => [person.personId, invited],
      );
    expect(pick()).toEqual([
      ["zoya", false],
      ["arjun", false],
      ["meera", true],
    ]);
    expect(pick([arjun!.personId, meera!.personId])).toEqual([["zoya", false]]);
  });
});
