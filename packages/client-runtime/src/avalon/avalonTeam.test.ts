import { AVALON_BUSY } from "./avalonAnswers.ts";
import { describe, expect, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_OWNER_NAME_UNSET,
  AvalonInviteId,
  type AvalonPeopleCreateInviteResult,
} from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { inspectAvalonJoinLink, resolveAvalonInviteTarget } from "@t3tools/shared/avalonJoinLink";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { AtomCommandResult } from "../state/runtime.ts";

import {
  AVALON_NEW_TEAMMATE_SEES,
  AVALON_TEAM_GROUPS,
  AVALON_TEAM_NO_EDITS,
  createAvalonTeamActions,
  avalonInviteLink,
  avalonInviteTyped,
  AVALON_INVITE_LOCAL_ONLY_NOTE,
  AVALON_INVITE_PUBLIC_HTTP_NOTE,
  avalonInviteLiveState,
  avalonInviteSharePayload,
  avalonInviteTargetJoined,
  avalonShareLink,
  avalonTeamShareContext,
  avalonNamesakeHandle,
  avalonPickLine,
  avalonPickablePeople,
  avalonRemovedNamesake,
  avalonTeamEntrySummary,
  avalonTeamSearch,
  avalonTeamView,
  avalonTeammateActions,
  avalonTeammateKind,
  avalonTeammateNameMatch,
  avalonTeammateAt,
  avalonTeammatePage,
  avalonTeammateKindEditable,
  type AvalonTeamEdits,
  type AvalonTeamList,
} from "./avalonTeam.ts";

const orgId = AvalonOrgId.make("org");
const owner = AvalonPersonId.make("owner");
const mira = AvalonPersonId.make("mira");
const tomas = AvalonPersonId.make("tomas");
const person = (personId: AvalonPersonId, displayName: string) => ({
  personId,
  orgId,
  handle: personId,
  displayName,
  githubLogin: null,
  createdAt: "2026-11-01T00:00:00.000Z",
});
const invite = (id: string, displayName: string, personId: AvalonPersonId | null = null) => ({
  inviteId: AvalonInviteId.make(id),
  personId,
  displayName,
  handle: displayName.toLowerCase(),
  createdAt: "2026-11-10T00:00:00.000Z",
  expiresAt: "2026-11-17T12:00:00.000Z",
});
const list: AvalonTeamList = {
  people: [person(tomas, "Tomas"), person(owner, "Olu"), person(mira, "Mira")],
  joined: [mira],
  invites: [invite("i-new", "Anouk"), invite("i-tomas", "Tomas", tomas)],
};
const states = (edits: AvalonTeamEdits, from: AvalonTeamList = list) =>
  avalonTeamView(from, edits, owner).map((row) => [row.name, row.state, row.inviteId]);

describe("avalonTeamView", () => {
  it("tells apart you, joined, invited and no access, and ties an unopened link to its person", () => {
    expect(states(AVALON_TEAM_NO_EDITS)).toEqual([
      ["Olu", "you", null],
      ["Mira", "joined", null],
      ["Anouk", "invited", "i-new"],
      ["Tomas", "no_access", "i-tomas"],
    ]);
    // The list's row: who they are as its line, and a status only when they aren't simply here.
    const withProfiles: AvalonTeamList = {
      ...list,
      people: [...list.people, person(AvalonPersonId.make("ines"), "Ines")],
      profiles: [
        { personId: mira, roleTags: ["design"], awayUntil: "2026-11-30" },
        // A leave still ahead is not away yet.
        { personId: "ines", roleTags: [], awayUntil: "2026-11-30", awayFrom: "2026-11-28" },
        { personId: owner, roleTags: [] },
      ] as never,
    };
    expect(
      avalonTeamView(withProfiles, AVALON_TEAM_NO_EDITS, owner).map((row) => [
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
    expect(avalonTeamEntrySummary(list, owner)).toBe("1 teammate, 1 hasn't joined yet");
    // A co-owner's count holds the owner too: every row the Team page lists besides their own.
    const asMira = {
      ...list,
      people: [{ ...person(owner, "Olu"), access: "owner" as const }, person(mira, "Mira")],
    };
    expect(avalonTeamEntrySummary(asMira, mira)).toBe("1 teammate, 1 hasn't joined yet");
    expect(
      avalonTeamEntrySummary({ people: [person(owner, "Olu")], joined: [], invites: [] }, owner),
    ).toBe("Add the people you work with");
  });

  it("turns the page of someone still invited into their own once they have joined", () => {
    const rows = avalonTeamView(list, AVALON_TEAM_NO_EDITS, owner);
    const { key } = rows.find((row) => row.name === "Anouk")!;
    expect(avalonTeammateAt(rows, key)).toMatchObject({ state: "invited" });
    const anouk = AvalonPersonId.make("anouk");
    const joined = avalonTeamView(
      { people: [...list.people, person(anouk, "Anouk")], joined: [mira, anouk], invites: [] },
      AVALON_TEAM_NO_EDITS,
      owner,
    );
    expect(avalonTeammateAt(joined, key)).toMatchObject({ state: "joined", personId: anouk });
    const cancelled = avalonTeamView({ ...list, invites: [] }, AVALON_TEAM_NO_EDITS, owner);
    expect(avalonTeammateAt(cancelled, key)).toBeNull();
  });

  it("finds people by every typed word in their name, roles or line", () => {
    const rows = avalonTeamView(list, AVALON_TEAM_NO_EDITS, owner);
    const first = rows[1]!;
    const word = first.name.split(" ")[0]!.toUpperCase();
    expect(avalonTeamSearch(rows, word).map((row) => row.key)).toContain(first.key);
    expect(avalonTeamSearch(rows, `${word} nobody-has-this`)).toEqual([]);
    expect(avalonTeamSearch(rows, "  ")).toBe(rows);
    expect(avalonTeamSearch([{ ...first, name: "José O’Brien" }], "o'brien jose")).toHaveLength(1);
  });

  it("offers the way back that fits where each person stands", () => {
    const [you, joined, invited, noAccess] = avalonTeamView(list, AVALON_TEAM_NO_EDITS, owner);
    expect(avalonTeammateActions(you!)).toEqual({ link: null, cancel: null, remove: false });
    expect(avalonTeammateActions(joined!)).toMatchObject({ cancel: null, remove: true });
    expect(avalonTeammateActions(invited!)).toMatchObject({
      link: { label: "Make a new link" },
      cancel: { label: "Cancel invite" },
      remove: false,
    });
    // An unopened link is still a way in, so it can be taken away.
    expect(avalonTeammateActions(noAccess!)).toMatchObject({ remove: true });
    // A teammate who signed out of all devices (no unopened link, not yet removed) can still be offboarded.
    const [, , signedOut] = avalonTeamView(
      { ...list, invites: [], removed: [] },
      AVALON_TEAM_NO_EDITS,
      owner,
    );
    expect(signedOut).toMatchObject({ state: "no_access", removed: false, inviteId: null });
    expect(avalonTeammateActions(signedOut!)).toMatchObject({ cancel: null, remove: true });
    // Already removed, the link out is ended by cancelling it, never by removing them again.
    const [, , , removed] = avalonTeamView(
      { ...list, removed: [{ personId: tomas, access: "member" }] },
      AVALON_TEAM_NO_EDITS,
      owner,
    );
    expect(avalonTeammateActions(removed!)).toMatchObject({
      cancel: { label: "Cancel unopened link" },
      remove: false,
    });
  });

  it("shows both as owners, protects the host and lets either manage another owner", () => {
    const kinds: AvalonTeamList = {
      ...list,
      people: [
        { ...person(owner, "Olu"), access: "owner" },
        { ...person(mira, "Mira"), access: "co_owner" },
      ],
    };
    // Mira, a co-owner, looking: the owner is shown as the owner, with nothing to do there.
    const [you, theOwner] = avalonTeamView(kinds, AVALON_TEAM_NO_EDITS, mira);
    expect([you?.detail, theOwner?.state, theOwner?.detail]).toEqual(["You", "owner", "Owner"]);
    expect([you?.line, theOwner?.line]).toEqual(["You · Owner", "Owner"]);
    expect(avalonTeammateActions(theOwner!, "co_owner")).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    expect(avalonTeammateKindEditable(theOwner!, "owner")).toBe(false);
    const [, coOwner] = avalonTeamView(kinds, AVALON_TEAM_NO_EDITS, owner);
    expect([coOwner?.detail, coOwner?.line]).toEqual(["Owner", "Owner"]);
    // Their kind comes first and their role after, written the same way on every row.
    const [, withRole] = avalonTeamView(
      { ...kinds, profiles: [{ personId: mira, roleTags: ["design"] }] as never },
      AVALON_TEAM_NO_EDITS,
      owner,
    );
    expect(withRole?.line).toBe("Owner · Design");
    expect(AVALON_TEAM_GROUPS.seesDefault(AVALON_NEW_TEAMMATE_SEES)).toBe(
      "Teammate · sees the Spaces they are in",
    );
    expect(AVALON_TEAM_GROUPS.seesDefault({ ...AVALON_NEW_TEAMMATE_SEES, money: true })).toBe(
      "Teammate · can also see money papers",
    );
    expect(avalonTeammateActions(coOwner!, "co_owner").remove).toBe(true);
    expect(avalonTeammateActions(coOwner!, "owner").remove).toBe(true);
    expect(avalonTeammateKindEditable(coOwner!, "owner")).toBe(true);
    expect(avalonTeammateKindEditable(coOwner!, "co_owner")).toBe(true);
    // Removed, the owner's picker holds the level a new link brings them back at, not the
    // member's level the host holds meanwhile; a host that doesn't say keeps today's.
    const away = (back?: "co_owner" | "member") =>
      avalonTeamView(
        {
          ...kinds,
          people: [{ ...person(owner, "Olu"), access: "owner" }, person(mira, "Mira")],
          removed: [{ personId: mira, ...(back === undefined ? {} : { access: back }) }],
        },
        AVALON_TEAM_NO_EDITS,
        owner,
      )[1]!;
    expect(avalonTeammateKind(away("co_owner"))).toBe("co_owner");
    expect(avalonTeammateKind(away("member"))).toBe("member");
    expect(avalonTeammateKind(away())).toBe("member");
    expect(avalonTeammateKindEditable(away("co_owner"), "owner")).toBe(true);
  });

  it("opens a teammate's page on what they can see and do, with the rest folded and removal last", () => {
    const placed: AvalonTeamList = {
      ...list,
      places: [{ personId: mira, clients: true, docs: true, money: false }],
    };
    const [, joined, invited, noAccess] = avalonTeamView(placed, AVALON_TEAM_NO_EDITS, owner);
    expect(avalonTeammatePage(joined!, "owner")).toEqual({
      canSee: true,
      canDo: true,
      folds: ["reach", "profile", "devices"],
      link: "devices",
      remove: true,
    });
    // Before they join there is no person yet: the link is the page.
    expect(avalonTeammatePage(invited!, "owner")).toEqual({
      canSee: false,
      canDo: false,
      folds: [],
      link: "open",
      remove: false,
    });
    // Without a device, the link to let them back in stays open, and there are no devices to fold.
    expect(avalonTeammatePage(noAccess!, "owner")).toMatchObject({
      folds: ["reach", "profile"],
      link: "open",
      remove: true,
    });
    // A co-owner looking at another: they can change the level, but there are no place switches.
    const coOwner = avalonTeamView(
      { ...list, people: [{ ...person(mira, "Mira"), access: "co_owner" }] },
      AVALON_TEAM_NO_EDITS,
      owner,
    )[0]!;
    expect(avalonTeammatePage(coOwner, "co_owner")).toEqual({
      canSee: false,
      canDo: true,
      folds: ["reach", "profile", "devices"],
      link: "devices",
      remove: true,
    });
    // A teammate handed `people` removes teammates and resends/cancels new-person invites,
    // never makes links for existing people or touches owners.
    expect(avalonTeammateActions(joined!, "member", true).remove).toBe(true);
    expect(avalonTeammateActions(joined!, "member", true).link).toBeNull();
    expect(avalonTeammateActions(noAccess!, "member", true).link).toBeNull();
    expect(avalonTeammatePage(noAccess!, "member", true).link).toBeNull();
    expect(avalonTeammateActions(invited!, "member", true).link?.label).toBe("Make a new link");
    expect(avalonTeammateActions(invited!, "member", true).cancel?.label).toBe("Cancel invite");
    expect(avalonTeammateActions(coOwner, "member", true)).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    expect(avalonTeammateActions(joined!, "member", false)).toEqual({
      link: null,
      cancel: null,
      remove: false,
    });
    // Their page: devices and removal, but never the level or anything on an owner's.
    expect(avalonTeammatePage(joined!, "member", true)).toEqual({
      canSee: true,
      canDo: false,
      folds: ["reach", "profile", "devices"],
      link: null,
      remove: true,
    });
    expect(avalonTeammatePage(coOwner, "member", true)).toMatchObject({
      canDo: false,
      link: null,
      remove: false,
    });
    expect(avalonTeammatePage(joined!, "member")).toMatchObject({
      canDo: false,
      link: null,
      remove: false,
    });
  });

  it("warns, never refuses, when a new name shares a first name with the team or an open invite", () => {
    expect(avalonTeammateNameMatch(list, "mira k")).toBe(
      "Someone called Mira is already on the team. Make the link only if this is someone else.",
    );
    expect(avalonTeammateNameMatch(list, " Anouk ")).toBe(
      "Anouk already has an invite that hasn't been opened. Make the link only if this is someone else.",
    );
    expect(avalonTeammateNameMatch(list, "Priya")).toBeNull();
    expect(avalonTeammateNameMatch(list, "  ")).toBeNull();
    // Someone removed is the host's bring-back offer, not this warning.
    expect(
      avalonTeammateNameMatch(
        { ...list, removed: [{ personId: tomas, access: "member" }] },
        "Tomas",
      ),
    ).toBeNull();
  });
});

describe("avalonInviteLink", () => {
  it("is the link the phone app and the browser both redeem", () => {
    const secret = `${STORED_ID.defaultOrg}.0b6f.AbC_d-9`;
    const link = avalonInviteLink("https://avalon.example.test:8443/", secret);
    expect(link).toBe(`https://avalon.example.test:8443/kin/invite#${secret}`);
    expect(resolveAvalonInviteTarget(link)).toMatchObject({
      credential: secret,
      httpBaseUrl: "https://avalon.example.test:8443/",
    });
  });
});

describe("avalonInviteTyped", () => {
  it.each([
    ["nothing typed", "", AVALON_NEW_TEAMMATE_SEES, false],
    ["only spaces", "   ", AVALON_NEW_TEAMMATE_SEES, false],
    ["a name", "Ishaan", AVALON_NEW_TEAMMATE_SEES, true],
    ["a switch moved", "", { ...AVALON_NEW_TEAMMATE_SEES, money: true }, true],
  ] as const)("%s: asks before closing is %s", (_what, name, sees, typed) => {
    expect(avalonInviteTyped({ name, sees })).toBe(typed);
  });
});

describe("avalonShareLink", () => {
  it("prefers the public address and warns if the resulting link is local-only or refused", () => {
    const secret = `${STORED_ID.defaultOrg}.0b6f.AbC_d-9`;
    const cases = [
      // Public given: on it, whatever this device reaches Avalon at.
      [
        "https://avalon.ambermill.example.test",
        "https://office.example.test/",
        "https://avalon.ambermill.example.test/",
        null,
      ],
      [
        "https://avalon.ambermill.example.test",
        "http://localhost:5733/",
        "https://avalon.ambermill.example.test/",
        null,
      ],
      [
        "http://avalon.example.test",
        "http://192.168.1.3/",
        "http://avalon.example.test/",
        AVALON_INVITE_PUBLIC_HTTP_NOTE,
      ],
      [
        undefined,
        "http://avalon.example.test/",
        "http://avalon.example.test/",
        AVALON_INVITE_PUBLIC_HTTP_NOTE,
      ],
      [undefined, "http://192.168.1.3/", "http://192.168.1.3/", null],
      [undefined, "https://avalon.example.test/", "https://avalon.example.test/", null],
      [
        undefined,
        "http://localhost:5733/",
        "http://localhost:5733/",
        AVALON_INVITE_LOCAL_ONLY_NOTE,
      ],
      [undefined, "http://127.0.0.1:3773", "http://127.0.0.1:3773/", AVALON_INVITE_LOCAL_ONLY_NOTE],
    ] as const;
    for (const [publicUrl, httpBaseUrl, base, note] of cases)
      expect(avalonShareLink({ publicUrl, httpBaseUrl }, secret)).toEqual({
        link: `${base}kin/invite#${secret}`,
        note,
        scannable: note === null,
      });
  });
});

describe("avalonInviteSharePayload", () => {
  it("builds contextual title, framing text, and a single parseable invite URL", () => {
    const link = avalonInviteLink(
      "https://avalon.ambermill.example.test/",
      `${STORED_ID.defaultOrg}.0b6f.AbC_d-9`,
    );
    const full = avalonInviteSharePayload({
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
    expect(inspectAvalonJoinLink(full.message)).toEqual({
      _tag: "Link",
      url: link,
      origin: "https://avalon.ambermill.example.test",
    });

    const workspaceOnly = avalonInviteSharePayload({
      link,
      displayName: "Anouk",
      workspaceName: "Ambermill",
    });
    expect(workspaceOnly.title).toBe("Join Ambermill on Avalon Flow");
    expect(workspaceOnly.text).toContain("Ambermill");
    expect(workspaceOnly.text).toContain("Anouk");
    expect(inspectAvalonJoinLink(workspaceOnly.message)).toMatchObject({ _tag: "Link", url: link });

    const inviterOnly = avalonInviteSharePayload({
      link,
      displayName: "Anouk",
      inviterName: "Olu",
    });
    expect(inviterOnly.title).toBe("Join Avalon Flow");
    expect(inviterOnly.text).toContain("Olu");
    expect(inspectAvalonJoinLink(inviterOnly.message)).toMatchObject({ _tag: "Link", url: link });

    const fallback = avalonInviteSharePayload({ link, displayName: " Anouk " });
    expect(fallback.title).toBe("Join Avalon Flow");
    expect(fallback.text).toContain("Anouk");
    expect(inspectAvalonJoinLink(fallback.message)).toMatchObject({ _tag: "Link", url: link });
  });

  it("reads workspace and inviter names from orgs with fallback to the team list", () => {
    const orgs = {
      orgs: [{ orgId, name: "Ambermill", createdAt: "2026-11-01T00:00:00.000Z", agents: [] }],
      me: [{ orgId, personId: owner, displayName: "Olu" }],
    };
    expect(avalonTeamShareContext(orgs, orgId, list, owner)).toEqual({
      workspaceName: "Ambermill",
      inviterName: "Olu",
    });
    expect(avalonTeamShareContext(null, orgId, list, owner)).toEqual({
      workspaceName: null,
      inviterName: "Olu",
    });
    const unnamed = { ...list, people: [person(owner, AVALON_OWNER_NAME_UNSET)] };
    expect(avalonTeamShareContext(null, orgId, unnamed, owner).inviterName).toBeNull();
  });
});

describe("avalonInviteLiveState", () => {
  const beforeExpiry = Date.parse("2026-11-12T00:00:00.000Z");
  const afterExpiry = Date.parse("2026-11-18T00:00:00.000Z");
  const anouk = AvalonPersonId.make("anouk");
  const newInvite = {
    inviteId: AvalonInviteId.make("i-anouk"),
    personId: null,
    handle: "anouk",
    expiresAt: "2026-11-17T12:00:00.000Z",
  };

  it("tracks a new teammate invite from pending creation through waiting, joined, cancelled, and expired", () => {
    const baseList: AvalonTeamList = {
      people: [person(owner, "Olu")],
      joined: [],
      invites: [],
    };
    // Before post-create refresh settles, the invite is not in list.invites yet: stay waiting.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");

    // Once list.invites includes the invite: waiting.
    const withInvite: AvalonTeamList = {
      ...baseList,
      invites: [invite("i-anouk", "Anouk", null)],
    };
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: withInvite,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");

    // Teammate redeems: invite disappears and person appears in people + joined.
    const afterRedeem: AvalonTeamList = {
      people: [person(owner, "Olu"), { ...person(anouk, "Anouk"), handle: "anouk" }],
      joined: [anouk],
      invites: [],
    };
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: afterRedeem,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // The person is there before their sign-in is: they still joined.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: { ...afterRedeem, joined: [] },
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Fast redemption before the first invites refresh even observed the invite: still joined.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: afterRedeem,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Manual cancellation in edits.cancelled is never treated as joined.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: { ...AVALON_TEAM_NO_EDITS, cancelled: new Set([newInvite.inviteId]) },
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("expired");

    // Gone from list.invites with nobody to show for it: used, or cancelled by another owner. The
    // people are read apart from the invites, so it may be a join this list has yet to show.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: baseList,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("used");

    // Past expiresAt: expired even if still in list.invites.
    expect(
      avalonInviteLiveState({
        invite: newInvite,
        list: withInvite,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: afterExpiry,
      }),
    ).toBe("expired");
  });

  it("says joined only for a teammate who was not signed in when the link was made", () => {
    const reinviteTomas = {
      inviteId: AvalonInviteId.make("i-tomas-2"),
      personId: tomas,
      handle: "tomas",
      expiresAt: "2026-11-17T12:00:00.000Z",
    };
    // Removed teammate before refresh settles: waiting.
    expect(
      avalonInviteLiveState({
        invite: reinviteTomas,
        list: { people: [person(owner, "Olu"), person(tomas, "Tomas")], joined: [], invites: [] },
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Removed teammate redeems after invite was observed: joined.
    expect(
      avalonInviteLiveState({
        invite: reinviteTomas,
        list: {
          people: [person(owner, "Olu"), person(tomas, "Tomas")],
          joined: [tomas],
          invites: [],
        },
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: false,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("joined");

    // Already-joined teammate ("Link for another device"): waiting before seen.
    const deviceInviteMira = {
      inviteId: AvalonInviteId.make("i-mira-2"),
      personId: mira,
      handle: "mira",
      expiresAt: "2026-11-17T12:00:00.000Z",
    };
    const miraJoinedList: AvalonTeamList = {
      people: [person(owner, "Olu"), person(mira, "Mira")],
      joined: [mira],
      invites: [],
    };
    expect(avalonInviteTargetJoined(deviceInviteMira, miraJoinedList)).toBe(true);
    expect(avalonInviteTargetJoined(reinviteTomas, { joined: [] })).toBe(false);
    // No list read yet: an existing person counts as signed in, a brand-new one never does.
    expect(avalonInviteTargetJoined(deviceInviteMira, null)).toBe(true);
    expect(avalonInviteTargetJoined(newInvite, null)).toBe(false);
    expect(
      avalonInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: false,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Once observed in list.invites, still waiting until it disappears.
    expect(
      avalonInviteLiveState({
        invite: deviceInviteMira,
        list: { ...miraJoinedList, invites: [invite("i-mira-2", "Mira", mira)] },
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("waiting");
    // Gone from list.invites: used, or cancelled by another owner whose cancel never reaches
    // this client's edits. Mira was signed in all along, so it never reads "joined".
    expect(
      avalonInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("used");
    // Cancelled device invite for already-joined teammate: expired, never joined.
    expect(
      avalonInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: { ...AVALON_TEAM_NO_EDITS, cancelled: new Set([deviceInviteMira.inviteId]) },
        targetWasJoined: true,
        seen: true,
        nowMs: beforeExpiry,
      }),
    ).toBe("expired");
    // Expired device invite for already-joined teammate: expired, never joined.
    expect(
      avalonInviteLiveState({
        invite: deviceInviteMira,
        list: miraJoinedList,
        edits: AVALON_TEAM_NO_EDITS,
        targetWasJoined: true,
        seen: true,
        nowMs: afterExpiry,
      }),
    ).toBe("expired");
  });
});

const made: AvalonPeopleCreateInviteResult = {
  inviteId: AvalonInviteId.make("i-fresh"),
  secret: `${STORED_ID.defaultOrg}.i-fresh.s3cret`,
  displayName: "Tomas",
  handle: "tomas",
  expiresAt: "2026-11-18T00:00:00.000Z",
};
const refused = (reason: AvalonChatError["reason"]): AtomCommandResult<never, unknown> =>
  AsyncResult.failure(Cause.fail(new AvalonChatError({ reason, message: "host words" })));
const ok = <A>(value: A): AtomCommandResult<A, unknown> => AsyncResult.success(value);

function harness(answers: {
  readonly create?: () => AtomCommandResult<AvalonPeopleCreateInviteResult, unknown>;
  readonly revoke?: () => AtomCommandResult<unknown, unknown>;
  readonly remove?: () => AtomCommandResult<unknown, unknown>;
}) {
  const calls: Array<string> = [];
  let edits = AVALON_TEAM_NO_EDITS;
  const seen: Array<AvalonTeamEdits> = [];
  const actions = createAvalonTeamActions({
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

describe("createAvalonTeamActions", () => {
  it("stops the unopened link before making its replacement", async () => {
    const { actions, calls } = harness({});
    const result = await actions.makeLink({
      displayName: "Tomas",
      personId: tomas,
      replaces: AvalonInviteId.make("i-tomas"),
    });
    expect(calls.filter((call) => call !== "refresh")).toEqual([
      "revoke:i-tomas",
      "create:Tomas:tomas",
    ]);
    expect(result).toMatchObject({ ok: true, invite: { secret: made.secret, replaced: true } });
  });

  it("treats a link that is already gone as stopped, and makes no link when stopping fails", async () => {
    const gone = harness({ revoke: () => refused("not_found") });
    const replaces = AvalonInviteId.make("i-new");
    expect(
      (await gone.actions.makeLink({ displayName: "Anouk", personId: null, replaces })).ok,
    ).toBe(true);
    const offline = harness({ revoke: () => refused("unavailable") });
    const input = { displayName: "Anouk", personId: null, replaces };
    expect(await offline.actions.makeLink(input)).toEqual({
      ok: false,
      problem: offline.edits().problem,
    });
    const denied = harness({ revoke: () => refused("not_allowed") });
    expect(await denied.actions.makeLink(input)).toEqual({
      ok: false,
      problem: "You can't cancel this invite.",
    });
    expect(denied.edits().problem).toBe("You can't cancel this invite.");
    expect(offline.calls).not.toContain("create:Anouk:new");
    // The row comes back: the old link still works.
    expect(states(offline.edits())).toContainEqual(["Anouk", "invited", "i-new"]);
    expect(offline.edits().problem).toBe(`Couldn't cancel this invite. ${AVALON_BUSY}`);
  });

  it("says the earlier link is gone when the replacement could not be made", async () => {
    const { actions } = harness({ create: () => refused("unavailable") });
    const result = await actions.makeLink({
      displayName: "Anouk",
      personId: null,
      replaces: AvalonInviteId.make("i-new"),
    });
    expect(result).toEqual({
      ok: false,
      problem: `Couldn't make this link. ${AVALON_BUSY} The earlier link was stopped.`,
    });
  });

  it("offers to bring back the removed person a new name matches, in the host's words", async () => {
    const { actions } = harness({ create: () => refused("conflict") });
    expect(
      await actions.makeLink({ displayName: "Tomas", personId: null, replaces: null }),
    ).toEqual({ ok: false, problem: "host words", bringBack: true });
    // Tomas has no access; Mira, who has joined, and the owner are never a namesake to bring back.
    expect(avalonRemovedNamesake(list, " tomas ")?.personId).toBe(tomas);
    expect(avalonRemovedNamesake(list, "Mira")).toBeNull();
    // When `removed` is provided, only actually removed people match — never a signed-out namesake.
    const other = AvalonPersonId.make("tomas-2");
    expect(
      avalonRemovedNamesake(
        {
          ...list,
          people: [...list.people, { ...person(other, "Tomas"), handle: "tomas-2" }],
          joined: [mira],
          removed: [{ personId: other, access: "member" }],
        },
        "Tomas",
      )?.personId,
    ).toBe(other);
    // When two removed people share a name, return null so the UI never brings back the wrong one.
    expect(
      avalonRemovedNamesake(
        {
          ...list,
          people: [...list.people, { ...person(other, "Tomas"), handle: "tomas-2" }],
          joined: [mira],
          removed: [
            { personId: tomas, access: "member" },
            { personId: other, access: "member" },
          ],
        },
        "Tomas",
      ),
    ).toBeNull();
    // Someone else named Tomas joins: both rows and the picker line read apart by handle.
    const both = {
      ...list,
      people: [...list.people, person(other, "Tomas")],
      joined: [mira, other],
    };
    expect(
      avalonTeamView(both, AVALON_TEAM_NO_EDITS, owner)
        .filter((row) => row.name === "Tomas")
        .map((row) => row.detail.split(" · ")[0]),
    ).toEqual(["@tomas-2", "@tomas"]);
    expect(avalonNamesakeHandle(both.people, person(mira, "Mira"))).toBeNull();
    expect(
      avalonPickLine(avalonNamesakeHandle(both.people, person(other, "Tomas")), "Invited"),
    ).toBe("@tomas-2 · Invited");
  });

  it("shows a removal at once, takes it back on refusal, and after a yes lets the host's list speak", async () => {
    const no = harness({ remove: () => refused("not_allowed") });
    const pending = no.actions.removeAccess(mira);
    expect(states(no.edits())).toContainEqual(["Mira", "no_access", null]);
    expect(await pending).toBe(false);
    expect(states(no.edits())).toContainEqual(["Mira", "joined", null]);
    expect(no.edits().problem).toBe("host words");

    const yes = harness({});
    expect(await yes.actions.removeAccess(tomas)).toBe(true);
    // Held as removed, unopened link and all, until the list was read again; then the host decides,
    // so a new link made afterwards shows on the row.
    expect(yes.seen.map((edits) => edits.removed.has(tomas))).toEqual([true, false]);
    expect(yes.calls).toEqual(["remove:tomas", "refresh"]);
    expect(states(yes.edits())).toContainEqual(["Tomas", "no_access", "i-tomas"]);
  });
});

describe("avalonPickablePeople", () => {
  it("leaves out whoever the host says the viewer is kept apart from", () => {
    const [zoya, arjun, meera] = ["zoya", "arjun", "meera"].map((id) => ({
      personId: AvalonPersonId.make(id),
    }));
    const joined = [zoya!.personId, arjun!.personId];
    const pick = (apart?: ReadonlyArray<AvalonPersonId>) =>
      avalonPickablePeople([zoya!, arjun!, meera!], joined, [meera!.personId], apart).map(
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
