import {
  KinAgentId,
  KinChatError,
  KinChatId,
  KinOrgId,
  KinPersonId,
  KinScheduledId,
  type KinCheckIn,
  type KinScheduledDetail,
  type KinScheduledRow,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinScheduledAllowance,
  kinScheduledCheckInId,
  kinScheduledWithCheckIn,
  kinScheduledDraft,
  kinScheduledDraftProblem,
  kinScheduledEditInput,
  kinScheduledEmpty,
  kinScheduledLine,
  kinScheduledListZone,
  kinScheduledOffersEveryone,
  kinScheduledPauseNoteShown,
  kinScheduledRefusal,
  kinScheduledRepeat,
  kinScheduledSaid,
  kinScheduledSaidShown,
  kinScheduledSorted,
  kinScheduledStatus,
  kinScheduledWhen,
} from "./kinScheduled.ts";

const all = { pause: true, resume: false, delete: true, runNow: true, edit: true };
const row = (id: string, patch: Partial<KinScheduledRow> = {}): KinScheduledRow => ({
  id: KinScheduledId.make(id),
  owner: { personId: KinPersonId.make("p-maya"), name: "Maya Rossi" },
  title: id,
  agentRuns: true,
  completed: false,
  agent: { agentId: KinAgentId.make("a-fin"), name: "Finance" },
  destination: { chatId: KinChatId.make("c-1"), name: "Release group" },
  createdAt: "2026-12-01T09:00:00.000Z",
  schedule: { type: "fixed_time", timeOfDay: "9:30", weekdays: [1, 2, 3, 4, 5] },
  timeZone: "Europe/London",
  nextAt: "2026-12-07T09:30:00.000Z",
  waitsUntil: null,
  pause: null,
  lastRun: null,
  can: all,
  ...patch,
});
const now = Date.parse("2026-12-07T07:00:00.000Z");

describe("Scheduled rows", () => {
  it("lists upcoming soonest first, undated after, and settled one-offs apart, newest first", () => {
    const sorted = kinScheduledSorted([
      row("undated", { nextAt: null }),
      row("later", { nextAt: "2026-12-09T09:30:00.000Z" }),
      row("old one-off", {
        completed: true,
        lastRun: { at: "2026-12-02T10:00:00.000Z", outcome: "posted" },
      }),
      row("soon"),
      row("new one-off", {
        completed: true,
        lastRun: { at: "2026-12-04T10:00:00.000Z", outcome: "posted" },
      }),
    ]);
    expect(sorted.upcoming.map((one) => one.title)).toEqual(["soon", "later", "undated"]);
    expect(sorted.finished.map((one) => one.title)).toEqual(["new one-off", "old one-off"]);
  });

  it("puts a pause before a wait and a wait before a failed run", () => {
    const failed = {
      at: "2026-12-06T09:30:00.000Z",
      outcome: "could_not_run",
      reason: "x",
    } as const;
    const waits = "2026-12-08T00:00:00.000Z";
    const pause = { by: { personId: KinPersonId.make("p-ana"), name: "Ana" }, note: "On leave" };
    expect(kinScheduledStatus(row("a", { pause, waitsUntil: waits, lastRun: failed }))).toEqual({
      tone: "paused",
      text: "Paused by Ana",
    });
    expect(kinScheduledStatus(row("b", { waitsUntil: waits, lastRun: failed }))?.tone).toBe(
      "waits",
    );
    expect(kinScheduledStatus(row("c", { lastRun: failed }))).toEqual({
      tone: "failed",
      text: "Couldn't run",
    });
    for (const outcome of ["posted", "nothing_new", "handed_off"] as const)
      expect(kinScheduledStatus(row("d", { lastRun: { at: failed.at, outcome } }))).toBeNull();
  });

  it("shows a written pause note but not an automatic pause's reason twice", () => {
    expect(kinScheduledPauseNoteShown({ by: null, note: "Paused after 3 failed runs" })).toBeNull();
    expect(kinScheduledPauseNoteShown({ by: null, note: "Back in January" })).toBe(
      "Back in January",
    );
    expect(kinScheduledPauseNoteShown(null)).toBeNull();
    expect(
      kinScheduledStatus(row("auto", { pause: { by: null, note: "Paused after 3 failed runs" } })),
    ).toEqual({ tone: "paused", text: "Paused after 3 failed runs" });
  });

  it("names the Pacific offset at each dated occurrence", () => {
    const timeZone = "America/Los_Angeles";
    for (const [nextAt, suffix] of [
      ["2026-03-07T17:00:00Z", "PST"],
      ["2026-03-08T16:00:00Z", "PDT"],
    ] as const) {
      const { full } = kinScheduledWhen(
        row("pacific", { timeZone, nextAt }),
        now,
        undefined,
        "en-US",
      );
      expect(full).toMatch(new RegExp(`9:00 AM, ${suffix}$`));
    }
  });

  it("says when and how often on the item's own clock", () => {
    const when = kinScheduledWhen(row("a", { timeZone: "Asia/Kolkata" }), now, undefined, "en-GB");
    expect(when.text).toBe("in 2 h 30 min");
    // The zone's name is the platform's (ICU), so only the clock is pinned here.
    expect(when.full).toMatch(/^Mon 7 Dec, 15:00, \S/);
    expect(kinScheduledWhen(row("b", { completed: true }), now).text).toBe("Done");
    expect(kinScheduledWhen(row("c", { nextAt: null }), now).text).toBe("No due time");
    expect(kinScheduledWhen(row("p", { pause: { by: null, note: null } }), now)).toEqual({
      text: "Not while paused",
      full: null,
    });
    const zone = "Europe/London";
    expect(kinScheduledRepeat(row("d"), zone, undefined, "en-GB")).toBe("Weekdays at 09:30");
    expect(
      kinScheduledRepeat(row("e", { schedule: { type: "interval", everyMs: 7_200_000 } }), zone),
    ).toBe("Every 2 h");
    expect(
      kinScheduledRepeat(
        row("f", { schedule: { type: "once", runAt: "2026-12-07T09:30:00Z" } }),
        zone,
      ),
    ).toBe("Once");
    const checkIn = row("morning", {
      around: true,
      timeZone: "Asia/Kolkata",
      nextAt: "2026-12-07T03:55:00Z",
    });
    const other = row("other", { timeZone: "UTC" });
    const list = kinScheduledListZone(
      [other, checkIn, row("alias", { timeZone: "Asia/Calcutta" })],
      undefined,
      "en-US",
    );
    expect(list.note).toBe("Times are in India Standard Time unless noted.");
    expect(kinScheduledRepeat(other, list.zone, undefined, "en-US")).toBe(
      "Weekdays at 9:30 AM · UTC",
    );
    expect(kinScheduledRepeat(checkIn, list.zone, undefined, "en-US")).toBe(
      "Around 9:30 AM · Weekdays",
    );
    expect(kinScheduledRepeat(checkIn, null, undefined, "en-US")).toBe(
      "Around 9:30 AM · Weekdays · India Standard Time",
    );
    expect(kinScheduledWhen(checkIn, now, undefined, "en-US").full).toMatch(
      /^Window opens: .*9:25 AM, India Standard Time$/,
    );
    expect(
      kinScheduledWhen({ ...checkIn, waitsUntil: checkIn.nextAt }, now, undefined, "en-US").full,
    ).not.toContain("Window opens");
  });

  it("names the agent and chat, and whose it is on Everyone's", () => {
    expect(kinScheduledLine(row("a"), false)).toBe("Agent runs · Finance → Release group");
    const ownChat = { chatId: KinChatId.make("c-2"), name: "Finance" };
    expect(kinScheduledLine(row("o", { destination: ownChat }), false)).toBe(
      "Agent runs · Finance",
    );
    expect(
      kinScheduledLine(row("b", { agentRuns: false, agent: null, destination: null }), true),
    ).toBe("Maya Rossi · Just reminds");
  });
});

describe("Scheduled edit", () => {
  it("offers the form only where the host allows it on a fixed-time item", () => {
    expect(kinScheduledDraft(row("a"), "Post the numbers")).toEqual({
      title: "a",
      words: "Post the numbers",
      at: "09:30",
      days: [1, 2, 3, 4, 5],
    });
    expect(kinScheduledDraft(row("b", { can: { ...all, edit: false } }), "w")).toBeNull();
    expect(
      kinScheduledDraft(row("c", { schedule: { type: "interval", everyMs: 3_600_000 } }), "w"),
    ).toBeNull();
  });

  it("waits for a title, words and a day, then sends them trimmed without touching around", () => {
    const draft = { title: " Weekly money ", words: " Sum it up ", at: "17:00", days: [5, 1] };
    expect(kinScheduledDraftProblem({ ...draft, title: " " })).toBe("Give it a title.");
    expect(kinScheduledDraftProblem({ ...draft, days: [] })).toBe("Pick at least one day.");
    expect(kinScheduledDraftProblem(draft)).toBeNull();
    expect(
      kinScheduledEditInput(
        { orgId: KinOrgId.make("org-1"), id: KinScheduledId.make("s-1") },
        draft,
      ),
    ).toEqual({
      orgId: "org-1",
      id: "s-1",
      title: "Weekly money",
      words: "Sum it up",
      every: { at: "17:00", days: [1, 5] },
    });
  });

  it("says when the allowance resets without naming a clock", () => {
    const allowance = { usedToday: 3, cap: 20, resetsAt: "2026-12-07T16:00:00.000Z" };
    expect(kinScheduledAllowance(allowance, now)).toBe(
      "3 of 20 agent runs used today, resets in 9 h",
    );
  });

  it("says nothing of a ceiling the host doesn't enforce", () => {
    const allowance = { usedToday: 0, cap: 60, resetsAt: "2026-12-07T16:00:00.000Z" };
    expect(kinScheduledAllowance({ ...allowance, limited: false }, now)).toBeNull();
    expect(kinScheduledAllowance({ ...allowance, limited: true }, now)).toBe(
      "0 of 60 agent runs used today, resets in 9 h",
    );
  });
});

describe("Scheduled on web and phone", () => {
  it("offers Everyone's where the host says so, and keeps it on its own page after a refusal", () => {
    expect(kinScheduledOffersEveryone({ canListEveryone: true }, "mine")).toBe(true);
    expect(kinScheduledOffersEveryone({ canListEveryone: false }, "mine")).toBe(false);
    expect(kinScheduledOffersEveryone(null, "mine")).toBe(false);
    expect(kinScheduledOffersEveryone(null, "everyone")).toBe(true);
    expect(kinScheduledEmpty("mine").title).toBe("Nothing scheduled yet");
    expect(kinScheduledEmpty("everyone").title).toBe("Nobody has anything scheduled");
  });

  it("keeps a change's line only while the item still shows that change", () => {
    const pause = { by: { personId: KinPersonId.make("p-ana"), name: "Ana" }, note: null };
    const ran = { at: "2026-12-07T09:30:00.000Z", outcome: "posted" } as const;
    const paused = kinScheduledSaid("Paused", row("a"), true);
    expect(kinScheduledSaidShown(paused, row("a", { pause }))).toBe("Paused");
    expect(kinScheduledSaidShown(paused, row("a"))).toBeNull();
    expect(kinScheduledSaidShown(paused, row("a", { pause, lastRun: ran }))).toBeNull();
    expect(kinScheduledSaidShown(kinScheduledSaid("Deleted", row("a")), row("a"))).toBe("Deleted");
    expect(kinScheduledSaidShown(null, row("a"))).toBeNull();
  });

  it("says a refused change in the host's own words, and a lost one as the connection", () => {
    const words =
      "This is the owner's own, in their private chat or just for them. Only they can resume it.";
    expect(kinScheduledRefusal(new KinChatError({ reason: "not_allowed", message: words }))).toBe(
      words,
    );
    expect(kinScheduledRefusal(new Error("socket closed"))).toMatch(/^That didn't change\. /);
  });
});

const noControls = { pause: false, resume: false, delete: false, runNow: false, edit: false };
const checkInDetail = (completed = false) =>
  ({
    item: { id: "native:checkin-afternoon", completed, can: noControls },
    words: "",
    runs: [],
  }) as unknown as KinScheduledDetail;
const checkInOn = (on: boolean) =>
  ({ scheduleId: "checkin-afternoon", on }) as unknown as KinCheckIn;

describe("kinScheduledWithCheckIn", () => {
  it("offers Resume on a paused check-in and Pause on a running one", () => {
    expect(kinScheduledWithCheckIn(checkInDetail(), checkInOn(false)).item.can).toEqual({
      ...noControls,
      resume: true,
    });
    expect(kinScheduledWithCheckIn(checkInDetail(), checkInOn(true)).item.can).toEqual({
      ...noControls,
      pause: true,
      runNow: true,
    });
  });

  it("offers nothing to someone who can't use the check-in's switch", () => {
    expect(kinScheduledWithCheckIn(checkInDetail(), null).item.can).toEqual(noControls);
  });

  it("finds the check-in behind a Scheduled item, and none behind any other", () => {
    expect(kinScheduledCheckInId("native:checkin-morning" as KinScheduledId)).toBe(
      "checkin-morning",
    );
    expect(kinScheduledCheckInId("mem-1" as KinScheduledId)).toBeNull();
  });
});
