import { describe, expect, it } from "@effect/vitest";
import { AvalonChatError, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_OWNER_NAME_UNSET } from "@t3tools/contracts/avalonPeople";

import {
  AVALON_GITHUB_LOGIN,
  avalonDraftQuietHours,
  avalonGithubLoginFailure,
  avalonGithubLoginInput,
  avalonHoursLine,
  avalonOwnerToName,
  avalonParseRoleTags,
  avalonProfileChanges,
  avalonProfileDraft,
  avalonProfileOffersMessage,
  avalonQuietLine,
  avalonQuietSource,
  avalonSetQuietOn,
  avalonTimeZoneChoices,
} from "./avalonProfiles.ts";

const profile = {
  personId: AvalonPersonId.make("asha"),
  displayName: "Asha",
  handle: "asha",
  pictureId: null,
  roleTags: ["tech"],
  skills: "SwiftUI",
  timeZone: "Asia/Kolkata",
  workHours: { days: [1, 2, 3, 4, 5], start: "10:00", end: "19:00" },
};

describe("avalonProfiles", () => {
  it("turns what someone typed into role tags the host accepts", () => {
    expect(avalonParseRoleTags(" Tech, iOS / Sales,tech ,, Front End ")).toEqual([
      "tech",
      "ios",
      "sales",
      "front-end",
    ]);
    expect(avalonParseRoleTags("a,b,c,d,e,f,g")).toHaveLength(6);
  });

  it("reads hours as a run of days or a list", () => {
    expect(avalonHoursLine(profile.workHours, "en-US")).toBe("Mon–Fri 10:00 AM – 7:00 PM");
    expect(avalonHoursLine({ days: [1, 3], start: "09:00", end: "13:00" }, "en-GB")).toBe(
      "Mon, Wed 09:00 – 13:00",
    );
    expect(avalonHoursLine(null)).toBeNull();
  });

  it("sends only what changed, and refuses what the host would", () => {
    const draft = avalonProfileDraft(profile);
    expect(avalonProfileChanges(profile, draft)).toEqual({ ok: true, changes: {} });
    expect(avalonProfileChanges(profile, { ...draft, tags: "tech, design", days: [] })).toEqual({
      ok: true,
      changes: { roleTags: ["tech", "design"], workHours: null },
    });
    expect(avalonProfileChanges(profile, { ...draft, talkStyle: " Short. " })).toEqual({
      ok: true,
      changes: { talkStyle: "Short." },
    });
    expect(avalonProfileChanges(profile, { ...draft, displayName: " " }).ok).toBe(false);
    expect(avalonProfileChanges(profile, { ...draft, start: "9am" }).ok).toBe(false);
    // Untouched tags and reordered saved workdays are never rewritten on an unrelated edit.
    const raw = {
      ...profile,
      roleTags: ["product--lead"],
      workHours: { days: [2, 1], start: "09:00", end: "18:00" },
    };
    const rawDraft = avalonProfileDraft(raw);
    expect(rawDraft.days).toEqual([1, 2]);
    expect(avalonProfileChanges(raw, { ...rawDraft, skills: "Review" })).toEqual({
      ok: true,
      changes: { skills: "Review" },
    });
    // Quiet hours go only from their own form, and only when they change.
    const company = {
      companyQuiet: { from: "21:00", to: "08:00" },
      isOwner: false,
      companyZone: "UTC",
    };
    const own = avalonProfileDraft(profile, company);
    expect([own.quietFrom, own.quietTo]).toEqual(["21:00", "08:00"]);
    // Company hours follow the person's clock, except for the owner.
    expect(avalonQuietSource(profile, company, "en-US")).toBe(
      "Company default · India Standard Time",
    );
    const set = { ...profile, quietHours: { from: "23:00", to: "06:30" } };
    expect(avalonQuietSource(set, company, "en-US")).toBe("Custom hours · India Standard Time");
    expect(avalonQuietLine(profile, company, "en-GB")).toBe(
      "21:00 – 08:00 · Company default · India Standard Time",
    );
    expect(avalonQuietLine(set, { ...company, isOwner: true }, "en-GB")).toBe(
      "23:00 – 06:30 · Custom hours · UTC",
    );
    expect(
      avalonQuietSource(profile, company, "en-GB", undefined, {
        ...own,
        quietFrom: "20:00",
        timeZone: "",
      }),
    ).toBe("Custom hours · UTC");
    const mine = { ...company, mine: true };
    expect(avalonProfileChanges(profile, own, mine)).toEqual({ ok: true, changes: {} });
    expect(avalonProfileChanges(profile, { ...own, quietTo: "07:00" }, mine)).toEqual({
      ok: true,
      changes: { quietHours: { from: "21:00", to: "07:00" } },
    });
    expect(
      avalonProfileChanges(profile, { ...own, quietTo: "07:00" }, { ...company, mine: false }),
    ).toEqual({ ok: true, changes: {} });
    expect(avalonProfileChanges(profile, { ...own, quietFrom: "10pm" }, mine).ok).toBe(false);
    // Hours and a zone nobody set stay unset through a save that only moved quiet hours.
    const unset = { ...profile, timeZone: null, workHours: null };
    const blank = avalonProfileDraft(unset, company);
    expect(
      avalonProfileChanges(unset, { ...blank, quietFrom: "00:00", quietTo: "01:00" }, mine),
    ).toEqual({ ok: true, changes: { quietHours: { from: "00:00", to: "01:00" } } });
    expect(avalonProfileChanges(unset, { ...blank, days: [1, 2, 3, 4, 5] }, mine)).toEqual({
      ok: true,
      changes: { workHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } },
    });
    expect(
      avalonProfileChanges(unset, { ...blank, days: [6], timeZone: "Pacific/Auckland" }, mine),
    ).toEqual({
      ok: true,
      changes: {
        timeZone: "Pacific/Auckland",
        workHours: { days: [6], start: "09:00", end: "18:00" },
      },
    });
  });

  it("switches quiet hours on with 22:00–07:00, saves equal times when off, and restores times on toggle back", () => {
    const offHolding = { isOwner: false, companyZone: "UTC", mine: true };
    const offDraft = avalonProfileDraft(profile, offHolding);
    expect(offDraft.quietOn).toBe(false);
    expect(avalonQuietLine(profile, offHolding)).toBe("Off");
    expect(avalonProfileChanges(profile, offDraft, offHolding)).toEqual({ ok: true, changes: {} });

    const turnedOn = avalonSetQuietOn(offDraft, true);
    expect(turnedOn.quietOn).toBe(true);
    expect([turnedOn.quietFrom, turnedOn.quietTo]).toEqual(["22:00", "07:00"]);
    expect(avalonProfileChanges(profile, turnedOn, offHolding)).toEqual({
      ok: true,
      changes: { quietHours: { from: "22:00", to: "07:00" } },
    });

    const company = {
      companyQuiet: { from: "21:00", to: "08:00" },
      isOwner: false,
      companyZone: "UTC",
      mine: true,
    };
    const onDraft = avalonProfileDraft(profile, company);
    expect(onDraft.quietOn).toBe(true);
    const turnedOff = avalonSetQuietOn(onDraft, false);
    expect(turnedOff.quietOn).toBe(false);
    expect(avalonDraftQuietHours(turnedOff)).toEqual({ from: "00:00", to: "00:00" });
    expect(avalonQuietLine(profile, company, "en-GB", undefined, turnedOff)).toBe("Off");
    expect(avalonProfileChanges(profile, turnedOff, company)).toEqual({
      ok: true,
      changes: { quietHours: { from: "00:00", to: "00:00" } },
    });

    const backOn = avalonSetQuietOn(turnedOff, true);
    expect(backOn.quietOn).toBe(true);
    expect([backOn.quietFrom, backOn.quietTo]).toEqual(["21:00", "08:00"]);
    expect(avalonProfileChanges(profile, backOn, company)).toEqual({ ok: true, changes: {} });
  });

  it("offers Message on a teammate's profile, never on your own or on someone removed", () => {
    expect(avalonProfileOffersMessage({ mine: false, profile })).toBe(true);
    expect(avalonProfileOffersMessage({ mine: true, profile })).toBe(false);
    expect(avalonProfileOffersMessage({ mine: false, profile: null })).toBe(false);
    expect(
      avalonProfileOffersMessage({ mine: false, profile: { ...profile, removed: true } }),
    ).toBe(false);
  });
});

describe("a GitHub username", () => {
  it("takes what GitHub allows, drops a leading @, and reads an empty field as clearing it", () => {
    for (const [typed, login] of [
      [" meera-dev ", "meera-dev"],
      ["@Zoya7", "Zoya7"],
      ["a", "a"],
      ["a".repeat(39), "a".repeat(39)],
      ["", null],
      ["  ", null],
    ] as const)
      expect(avalonGithubLoginInput(typed)).toEqual({ ok: true, login });
    for (const typed of ["-dev", "dev-", "de--v", "dev arjun", "a".repeat(40), "dev_arjun", "@"])
      expect(avalonGithubLoginInput(typed)).toEqual({
        ok: false,
        problem: AVALON_GITHUB_LOGIN.invalid,
      });
  });

  it("distinguishes a username clash from losing permission to change it", () => {
    const refused = new AvalonChatError({
      reason: "not_allowed",
      message: "That GitHub username is already linked to someone.",
    });
    expect(avalonGithubLoginFailure(refused)).toBe(refused.message);
    const denied = new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner can do that.",
    });
    expect(avalonGithubLoginFailure(denied)).toBe(denied.message);
    expect(avalonGithubLoginFailure(new Error("socket closed"))).toBe(
      `${AVALON_GITHUB_LOGIN.failed} Check your connection to the server and try again.`,
    );
  });

  it("tells someone whose own username waits who confirms it, the same on web and phone", () => {
    expect(AVALON_GITHUB_LOGIN.waiting).toBe("Waiting for an owner to confirm it");
    expect(AVALON_GITHUB_LOGIN.confirmedBy).toContain("An owner confirms it in Team");
  });
});

describe("avalonOwnerToName", () => {
  it("asks only an owner nobody has named, once a teammate would read it", () => {
    const asha = profile.personId;
    const unnamed = { ...profile, displayName: AVALON_OWNER_NAME_UNSET };
    const mira = { ...profile, personId: AvalonPersonId.make("mira") };
    const held = { profiles: [unnamed, mira], ownerPersonId: asha };
    expect(avalonOwnerToName(held, asha)).toBe(unnamed);
    expect(avalonOwnerToName({ ...held, profiles: [profile, mira] }, asha)).toBeNull();
    expect(avalonOwnerToName({ ...held, profiles: [unnamed] }, asha)).toBeNull();
    const left = { ...mira, removed: true as const };
    expect(avalonOwnerToName({ ...held, profiles: [unnamed, left] }, asha)).toBeNull();
    expect(
      avalonOwnerToName({ ...held, ownerPersonId: AvalonPersonId.make("rhea") }, asha),
    ).toBeNull();
    expect(avalonOwnerToName(null, asha)).toBeNull();
  });
});

describe("avalonTimeZoneChoices", () => {
  it("finds a zone by the words people type, and keeps the one held", () => {
    expect(avalonTimeZoneChoices("Asia/Kolkata", "new york")).toContain("America/New_York");
    expect(avalonTimeZoneChoices("Invented/Zone", "invented")).toEqual(["Invented/Zone"]);
    expect(avalonTimeZoneChoices("Asia/Kolkata", "").length).toBeLessThanOrEqual(40);
    expect(avalonTimeZoneChoices("Asia/Kolkata", "utc")).toContain("UTC");
    expect(avalonTimeZoneChoices("Asia/Kolkata", "gmt")).toContain("UTC");
    expect(avalonTimeZoneChoices("UTC", "calcutta")).toContain("Asia/Kolkata");
  });
});
