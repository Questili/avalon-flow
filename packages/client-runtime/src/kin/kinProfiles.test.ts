import { describe, expect, it } from "@effect/vitest";
import { KIN_OWNER_NAME_UNSET, KinChatError, KinPersonId } from "@t3tools/contracts";

import {
  KIN_GITHUB_LOGIN,
  kinGithubLoginFailure,
  kinGithubLoginInput,
  kinHoursLine,
  kinOwnerToName,
  kinParseRoleTags,
  kinProfileChanges,
  kinProfileDraft,
  kinProfileOffersMessage,
  kinQuietLine,
  kinQuietSource,
  kinTimeZoneChoices,
} from "./kinProfiles.ts";

const profile = {
  personId: KinPersonId.make("asha"),
  displayName: "Asha",
  handle: "asha",
  pictureId: null,
  roleTags: ["tech"],
  skills: "SwiftUI",
  timeZone: "Asia/Kolkata",
  workHours: { days: [1, 2, 3, 4, 5], start: "10:00", end: "19:00" },
};

describe("kinProfiles", () => {
  it("turns what someone typed into role tags the host accepts", () => {
    expect(kinParseRoleTags(" Tech, iOS / Sales,tech ,, Front End ")).toEqual([
      "tech",
      "ios",
      "sales",
      "front-end",
    ]);
    expect(kinParseRoleTags("a,b,c,d,e,f,g")).toHaveLength(6);
  });

  it("reads hours as a run of days or a list", () => {
    expect(kinHoursLine(profile.workHours, "en-US")).toBe("Mon–Fri 10:00 AM – 7:00 PM");
    expect(kinHoursLine({ days: [1, 3], start: "09:00", end: "13:00" }, "en-GB")).toBe(
      "Mon, Wed 09:00 – 13:00",
    );
    expect(kinHoursLine(null)).toBeNull();
  });

  it("sends only what changed, and refuses what the host would", () => {
    const draft = kinProfileDraft(profile);
    expect(kinProfileChanges(profile, draft)).toEqual({ ok: true, changes: {} });
    expect(kinProfileChanges(profile, { ...draft, tags: "tech, design", days: [] })).toEqual({
      ok: true,
      changes: { roleTags: ["tech", "design"], workHours: null },
    });
    expect(kinProfileChanges(profile, { ...draft, talkStyle: " Short. " })).toEqual({
      ok: true,
      changes: { talkStyle: "Short." },
    });
    expect(kinProfileChanges(profile, { ...draft, displayName: " " }).ok).toBe(false);
    expect(kinProfileChanges(profile, { ...draft, start: "9am" }).ok).toBe(false);
    // Quiet hours go only from their own form, and only when they change.
    const company = {
      companyQuiet: { from: "21:00", to: "08:00" },
      isOwner: false,
      companyZone: "UTC",
    };
    const own = kinProfileDraft(profile, company);
    expect([own.quietFrom, own.quietTo]).toEqual(["21:00", "08:00"]);
    // Company hours follow the person's clock, except for the owner.
    expect(kinQuietSource(profile, company, "en-US")).toBe("Company default · India Standard Time");
    const set = { ...profile, quietHours: { from: "23:00", to: "06:30" } };
    expect(kinQuietSource(set, company, "en-US")).toBe("Custom hours · India Standard Time");
    expect(kinQuietLine(profile, company, "en-GB")).toBe(
      "21:00 – 08:00 · Company default · India Standard Time",
    );
    expect(kinQuietLine(set, { ...company, isOwner: true }, "en-GB")).toBe(
      "23:00 – 06:30 · Custom hours · UTC",
    );
    expect(
      kinQuietSource(profile, company, "en-GB", undefined, {
        ...own,
        quietFrom: "20:00",
        timeZone: "",
      }),
    ).toBe("Custom hours · UTC");
    const mine = { ...company, mine: true };
    expect(kinProfileChanges(profile, own, mine)).toEqual({ ok: true, changes: {} });
    expect(kinProfileChanges(profile, { ...own, quietTo: "07:00" }, mine)).toEqual({
      ok: true,
      changes: { quietHours: { from: "21:00", to: "07:00" } },
    });
    expect(
      kinProfileChanges(profile, { ...own, quietTo: "07:00" }, { ...company, mine: false }),
    ).toEqual({ ok: true, changes: {} });
    expect(kinProfileChanges(profile, { ...own, quietFrom: "10pm" }, mine).ok).toBe(false);
    // Hours and a zone nobody set stay unset through a save that only moved quiet hours.
    const unset = { ...profile, timeZone: null, workHours: null };
    const blank = kinProfileDraft(unset, company);
    expect(
      kinProfileChanges(unset, { ...blank, quietFrom: "00:00", quietTo: "01:00" }, mine),
    ).toEqual({ ok: true, changes: { quietHours: { from: "00:00", to: "01:00" } } });
    expect(kinProfileChanges(unset, { ...blank, days: [1, 2, 3, 4, 5] }, mine)).toEqual({
      ok: true,
      changes: { workHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" } },
    });
    expect(
      kinProfileChanges(unset, { ...blank, days: [6], timeZone: "Pacific/Auckland" }, mine),
    ).toEqual({
      ok: true,
      changes: {
        timeZone: "Pacific/Auckland",
        workHours: { days: [6], start: "09:00", end: "18:00" },
      },
    });
  });

  it("offers Message on a teammate's profile, never on your own or on someone removed", () => {
    expect(kinProfileOffersMessage({ mine: false, profile })).toBe(true);
    expect(kinProfileOffersMessage({ mine: true, profile })).toBe(false);
    expect(kinProfileOffersMessage({ mine: false, profile: null })).toBe(false);
    expect(kinProfileOffersMessage({ mine: false, profile: { ...profile, removed: true } })).toBe(
      false,
    );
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
      expect(kinGithubLoginInput(typed)).toEqual({ ok: true, login });
    for (const typed of ["-dev", "dev-", "de--v", "dev arjun", "a".repeat(40), "dev_arjun", "@"])
      expect(kinGithubLoginInput(typed)).toEqual({ ok: false, problem: KIN_GITHUB_LOGIN.invalid });
  });

  it("says a refusal is someone else's username and anything unanswered is a failed save", () => {
    const refused = new KinChatError({
      reason: "not_allowed",
      message: "That GitHub login is already linked to someone.",
    });
    expect(kinGithubLoginFailure(refused)).toBe(KIN_GITHUB_LOGIN.taken);
    expect(kinGithubLoginFailure(new Error("socket closed"))).toBe(
      `${KIN_GITHUB_LOGIN.failed} Check your connection to the server and try again.`,
    );
  });

  it("tells someone whose own username waits who confirms it, the same on web and phone", () => {
    expect(KIN_GITHUB_LOGIN.waiting).toBe("Waiting for an owner to confirm it");
    expect(KIN_GITHUB_LOGIN.confirmedBy).toContain("An owner confirms it in Team");
  });
});

describe("kinOwnerToName", () => {
  it("asks only the owner, and only while nobody has said their name", () => {
    const asha = profile.personId;
    const unnamed = { ...profile, displayName: KIN_OWNER_NAME_UNSET };
    const held = { profiles: [unnamed], ownerPersonId: asha };
    expect(kinOwnerToName(held, asha)).toBe(unnamed);
    expect(kinOwnerToName({ ...held, profiles: [profile] }, asha)).toBeNull();
    expect(kinOwnerToName({ ...held, ownerPersonId: KinPersonId.make("rhea") }, asha)).toBeNull();
    expect(kinOwnerToName(null, asha)).toBeNull();
  });
});

describe("kinTimeZoneChoices", () => {
  it("finds a zone by the words people type, and keeps the one held", () => {
    expect(kinTimeZoneChoices("Asia/Kolkata", "new york")).toContain("America/New_York");
    expect(kinTimeZoneChoices("Invented/Zone", "invented")).toEqual(["Invented/Zone"]);
    expect(kinTimeZoneChoices("Asia/Kolkata", "").length).toBeLessThanOrEqual(40);
    expect(kinTimeZoneChoices("Asia/Kolkata", "utc")).toContain("UTC");
    expect(kinTimeZoneChoices("Asia/Kolkata", "gmt")).toContain("UTC");
    expect(kinTimeZoneChoices("UTC", "calcutta")).toContain("Asia/Kolkata");
  });
});
