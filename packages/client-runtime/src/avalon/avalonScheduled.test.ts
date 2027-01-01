import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import type { AvalonCheckIn } from "@t3tools/contracts/avalonPulse";
import {
  AvalonScheduledId,
  type AvalonScheduledDetail,
  type AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import { describe, expect, it, vi } from "vite-plus/test";

import { avalonScheduledTaskCardView } from "./avalonCardPresentation.ts";
import {
  avalonScheduledAllowance,
  avalonScheduledCheckInId,
  avalonScheduledWithCheckIn,
  avalonScheduledDeleteAsk,
  avalonScheduledDraft,
  avalonScheduledDraftProblem,
  avalonScheduledEditInput,
  avalonScheduledEmpty,
  avalonScheduledLine,
  avalonScheduledListZone,
  avalonScheduledOffersEveryone,
  avalonScheduledPauseNoteShown,
  avalonScheduledRefusal,
  avalonScheduledRepeat,
  avalonScheduledSaid,
  avalonScheduledSaidShown,
  avalonScheduledSorted,
  avalonScheduledStatus,
  avalonScheduledWhen,
} from "./avalonScheduled.ts";

const all = { pause: true, resume: false, delete: true, runNow: true, edit: true };
const row = (id: string, patch: Partial<AvalonScheduledRow> = {}): AvalonScheduledRow => ({
  id: AvalonScheduledId.make(id),
  owner: { personId: AvalonPersonId.make("p-maya"), name: "Maya Rossi" },
  title: id,
  agentRuns: true,
  completed: false,
  agent: { agentId: AvalonAgentId.make("a-fin"), name: "Finance" },
  destination: { chatId: AvalonChatId.make("c-1"), name: "Release group" },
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
  it("lists what needs a decision, then upcoming soonest first, undated after, and settled one-offs apart, newest first", () => {
    const sorted = avalonScheduledSorted([
      row("undated", { nextAt: null }),
      row("later", { nextAt: "2026-12-09T09:30:00.000Z" }),
      row("old one-off", {
        completed: true,
        lastRun: { at: "2026-12-02T10:00:00.000Z", outcome: "posted" },
      }),
      row("soon"),
      row("decides", { nextAt: "2026-12-10T09:30:00.000Z", decision: { card: null } }),
      row("new one-off", {
        completed: true,
        lastRun: { at: "2026-12-04T10:00:00.000Z", outcome: "posted" },
      }),
    ]);
    expect(sorted.upcoming.map((one) => one.title)).toEqual([
      "decides",
      "soon",
      "later",
      "undated",
    ]);
    expect(sorted.finished.map((one) => one.title)).toEqual(["new one-off", "old one-off"]);
  });

  it("puts a pause before a wait and a wait before a failed run", () => {
    const failed = {
      at: "2026-12-06T09:30:00.000Z",
      outcome: "could_not_run",
      reason: "x",
    } as const;
    const waits = "2026-12-08T00:00:00.000Z";
    const pause = { by: { personId: AvalonPersonId.make("p-ana"), name: "Ana" }, note: "On leave" };
    expect(avalonScheduledStatus(row("a", { pause, waitsUntil: waits, lastRun: failed }))).toEqual({
      tone: "paused",
      text: "Paused by Ana",
    });
    expect(avalonScheduledStatus(row("b", { waitsUntil: waits, lastRun: failed }))?.tone).toBe(
      "waits",
    );
    expect(avalonScheduledStatus(row("c", { lastRun: failed }))).toEqual({
      tone: "failed",
      text: "Couldn't run",
    });
    for (const outcome of ["posted", "nothing_new", "handed_off"] as const)
      expect(avalonScheduledStatus(row("d", { lastRun: { at: failed.at, outcome } }))).toBeNull();
  });

  it("shows a written pause note but not an automatic pause's reason twice", () => {
    expect(
      avalonScheduledPauseNoteShown({ by: null, note: "Paused after 3 failed runs" }),
    ).toBeNull();
    expect(avalonScheduledPauseNoteShown({ by: null, note: "Back in January" })).toBe(
      "Back in January",
    );
    expect(avalonScheduledPauseNoteShown(null)).toBeNull();
    expect(
      avalonScheduledStatus(
        row("auto", { pause: { by: null, note: "Paused after 3 failed runs" } }),
      ),
    ).toEqual({ tone: "paused", text: "Paused after 3 failed runs" });
  });

  it("names the Pacific offset at each dated occurrence", () => {
    const timeZone = "America/Los_Angeles";
    for (const [nextAt, suffix] of [
      ["2026-03-07T17:00:00Z", "PST"],
      ["2026-03-08T16:00:00Z", "PDT"],
    ] as const) {
      const { full } = avalonScheduledWhen(
        row("pacific", { timeZone, nextAt }),
        now,
        undefined,
        "en-US",
      );
      expect(full).toMatch(new RegExp(`9:00 AM, ${suffix}$`));
    }
  });

  it("says when and how often on the item's own clock", () => {
    const when = avalonScheduledWhen(
      row("a", { timeZone: "Asia/Kolkata" }),
      now,
      undefined,
      "en-GB",
    );
    expect(when.text).toBe("in 2 h 30 min");
    // The zone's name is the platform's (ICU), so only the clock is pinned here.
    expect(when.full).toMatch(/^Mon 7 Dec, 15:00, \S/);
    expect(avalonScheduledWhen(row("b", { completed: true }), now).text).toBe("Done");
    expect(avalonScheduledWhen(row("c", { nextAt: null }), now).text).toBe("No due time");
    expect(avalonScheduledWhen(row("p", { pause: { by: null, note: null } }), now)).toEqual({
      text: "Not while paused",
      full: null,
    });
    const zone = "Europe/London";
    expect(avalonScheduledRepeat(row("d"), zone, undefined, "en-GB")).toBe("Weekdays at 09:30");
    expect(
      avalonScheduledRepeat(row("e", { schedule: { type: "interval", everyMs: 7_200_000 } }), zone),
    ).toBe("Every 2 h");
    expect(
      avalonScheduledRepeat(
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
    const list = avalonScheduledListZone(
      [other, checkIn, row("alias", { timeZone: "Asia/Calcutta" })],
      undefined,
      "en-US",
    );
    expect(list.note).toBe("Times are in India Standard Time unless noted.");
    expect(avalonScheduledRepeat(other, list.zone, undefined, "en-US")).toBe(
      "Weekdays at 9:30 AM · UTC",
    );
    expect(avalonScheduledRepeat(checkIn, list.zone, undefined, "en-US")).toBe(
      "Around 9:30 AM · Weekdays",
    );
    expect(avalonScheduledRepeat(checkIn, null, undefined, "en-US")).toBe(
      "Around 9:30 AM · Weekdays · India Standard Time",
    );
    expect(avalonScheduledWhen(checkIn, now, undefined, "en-US").full).toMatch(
      /^Window opens: .*9:25 AM, India Standard Time$/,
    );
    expect(
      avalonScheduledWhen({ ...checkIn, waitsUntil: checkIn.nextAt }, now, undefined, "en-US").full,
    ).not.toContain("Window opens");
  });

  it("says whose clock a time is on an iPhone, whose engine returns zone names in pieces", () => {
    // As Hermes returned them on iOS 27.3: [type, value], "n" for timeZoneName and "l" for literal.
    const pieces: Readonly<Record<string, string>> = {
      "India Standard Time": "n:India|l: |l:Standard|l: |n:Time",
      "Eastern Time": "n:Eastern|l: |l:Time",
      "GMT+5:30": "n:GMT|l:+|l:5|l::|l:30",
      "GMT+05:30": "n:GMT|l:+|l:05|l::|n:30",
      "GMT-05:00": "n:GMT|l:-|l:05|l::|n:00",
      "GMT-04:00": "n:GMT|l:-|l:04|l::|n:00",
    };
    const whole = Intl.DateTimeFormat.prototype.formatToParts;
    using _parts = vi
      .spyOn(Intl.DateTimeFormat.prototype, "formatToParts")
      .mockImplementation(function (this: Intl.DateTimeFormat, at) {
        return whole.call(this, at).flatMap((part) =>
          part.type !== "timeZoneName" || pieces[part.value] === undefined
            ? [part]
            : pieces[part.value]!.split("|").map((piece) => ({
                type: piece.startsWith("n:") ? ("timeZoneName" as const) : ("literal" as const),
                value: piece.slice(2),
              })),
        );
      });
    const card = (reader: string, timeZone = "America/New_York") =>
      avalonScheduledTaskCardView(
        {
          widgetId: "scheduled:org:sch-1",
          revision: 1,
          closedAt: null,
          state: {
            itemId: "sch-1",
            title: "Share the launch plan",
            every: { at: "23:00", days: [1, 2, 3, 4, 5] },
            timeZone,
            status: "active",
            nextRunAt: null,
            lastRun: null,
          },
        } as unknown as AvalonWidget,
        reader,
      )!.lines[0];
    expect(card("Asia/Kolkata")).toBe("Weekdays at 11:00 PM (Eastern Time).");
    expect(card("America/Toronto")).toBe("Weekdays at 11:00 PM.");
    // One clock in January and in July, an hour apart in April.
    expect(card("Asia/Beirut", "Africa/Cairo")).toMatch(/^Weekdays at 11:00 PM \(.+\)\.$/);
    const india = row("india", { timeZone: "Asia/Kolkata" });
    expect(avalonScheduledWhen(india, now, undefined, "en-US").full).toMatch(/3:00 PM, GMT\+5:30$/);
    expect(avalonScheduledListZone([india], undefined, "en-US").note).toBe(
      "Times are in India Standard Time.",
    );
  });

  it("says that new mail starts one, on the days and hours its person said, and edits only its words", () => {
    const every = { type: "interval", everyMs: 3_600_000 } as const;
    const any = row("any", { schedule: every, onMail: {}, nextAt: null });
    expect(avalonScheduledRepeat(any, null)).toBe("When new mail comes, checked hourly");
    expect(avalonScheduledWhen(any, now)).toEqual({ text: "When new mail comes", full: null });
    // It has no clock of its own to name.
    expect(avalonScheduledListZone([any]).note).toBeNull();
    const when = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" };
    const some = row("some", { schedule: every, onMail: { when } });
    expect(avalonScheduledRepeat(some, "Europe/London", undefined, "en-GB")).toBe(
      "When new mail comes, checked hourly · Weekdays · 09:00 – 18:00",
    );
    const draft = avalonScheduledDraft(some, "Only bills")!;
    expect(avalonScheduledDraftProblem(draft)).toBeNull();
    const key = { orgId: AvalonOrgId.make("org"), id: some.id };
    expect(avalonScheduledEditInput(key, draft)).toEqual({
      ...key,
      title: "some",
      words: "Only bills",
    });
  });

  it("names the agent and chat, and whose it is on Everyone's", () => {
    expect(avalonScheduledLine(row("a"), false)).toBe("Agent runs · Finance → Release group");
    const ownChat = { chatId: AvalonChatId.make("c-2"), name: "Finance" };
    expect(avalonScheduledLine(row("o", { destination: ownChat }), false)).toBe(
      "Agent runs · Finance",
    );
    expect(
      avalonScheduledLine(row("b", { agentRuns: false, agent: null, destination: null }), true),
    ).toBe("Maya Rossi · Just reminds");
  });
});

describe("Scheduled edit", () => {
  it("offers the form only where the host allows it on a fixed-time item", () => {
    expect(avalonScheduledDraft(row("a"), "Post the numbers")).toEqual({
      title: "a",
      words: "Post the numbers",
      at: "09:30",
      days: [1, 2, 3, 4, 5],
    });
    expect(avalonScheduledDraft(row("b", { can: { ...all, edit: false } }), "w")).toBeNull();
    expect(
      avalonScheduledDraft(row("c", { schedule: { type: "interval", everyMs: 3_600_000 } }), "w"),
    ).toBeNull();
  });

  it("waits for a title, words and a day, then sends them trimmed without touching around", () => {
    const draft = { title: " Weekly money ", words: " Sum it up ", at: "17:00", days: [5, 1] };
    expect(avalonScheduledDraftProblem({ ...draft, title: " " })).toBe("Give it a title.");
    expect(avalonScheduledDraftProblem({ ...draft, days: [] })).toBe("Pick at least one day.");
    expect(avalonScheduledDraftProblem(draft)).toBeNull();
    expect(
      avalonScheduledEditInput(
        { orgId: AvalonOrgId.make("org-1"), id: AvalonScheduledId.make("s-1") },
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
    expect(avalonScheduledAllowance(allowance, now)).toBe(
      "3 of 20 agent runs used today, resets in 9 h",
    );
  });

  it("says nothing of a ceiling the host doesn't enforce", () => {
    const allowance = { usedToday: 0, cap: 60, resetsAt: "2026-12-07T16:00:00.000Z" };
    expect(avalonScheduledAllowance({ ...allowance, limited: false }, now)).toBeNull();
    expect(avalonScheduledAllowance({ ...allowance, limited: true }, now)).toBe(
      "0 of 60 agent runs used today, resets in 9 h",
    );
  });
});

describe("Scheduled on web and phone", () => {
  it("says what Delete leaves: a card that can start it again, or nothing", () => {
    expect(avalonScheduledDeleteAsk().detail).toMatch(/^It stops for good\./);
    expect(avalonScheduledDeleteAsk(undefined, { startsAgain: true }).detail).toBe(
      "It won't happen. You can start it again from its card in chat.",
    );
  });

  it("offers Everyone's where the host says so, and keeps it on its own page after a refusal", () => {
    expect(avalonScheduledOffersEveryone({ canListEveryone: true }, "mine")).toBe(true);
    expect(avalonScheduledOffersEveryone({ canListEveryone: false }, "mine")).toBe(false);
    expect(avalonScheduledOffersEveryone(null, "mine")).toBe(false);
    expect(avalonScheduledOffersEveryone(null, "everyone")).toBe(true);
    expect(avalonScheduledEmpty("mine").title).toBe("Nothing scheduled yet");
    expect(avalonScheduledEmpty("everyone").title).toBe("Nobody has anything scheduled");
  });

  it("keeps a change's line only while the item still shows that change", () => {
    const pause = { by: { personId: AvalonPersonId.make("p-ana"), name: "Ana" }, note: null };
    const ran = { at: "2026-12-07T09:30:00.000Z", outcome: "posted" } as const;
    const paused = avalonScheduledSaid("Paused", row("a"), true);
    expect(avalonScheduledSaidShown(paused, row("a", { pause }))).toBe("Paused");
    expect(avalonScheduledSaidShown(paused, row("a"))).toBeNull();
    expect(avalonScheduledSaidShown(paused, row("a", { pause, lastRun: ran }))).toBeNull();
    expect(avalonScheduledSaidShown(avalonScheduledSaid("Deleted", row("a")), row("a"))).toBe(
      "Deleted",
    );
    expect(avalonScheduledSaidShown(null, row("a"))).toBeNull();
  });

  it("says a refused change in the host's own words, and a lost one as the connection", () => {
    const words =
      "This is the owner's own, in their private chat or just for them. Only they can resume it.";
    expect(
      avalonScheduledRefusal(new AvalonChatError({ reason: "not_allowed", message: words })),
    ).toBe(words);
    expect(avalonScheduledRefusal(new Error("socket closed"))).toMatch(/^That didn't change\. /);
  });
});

const noControls = { pause: false, resume: false, delete: false, runNow: false, edit: false };
const checkInDetail = (completed = false) =>
  ({
    item: { id: "native:checkin-afternoon", completed, can: noControls },
    words: "",
    runs: [],
  }) as unknown as AvalonScheduledDetail;
const checkInOn = (on: boolean) =>
  ({ scheduleId: "checkin-afternoon", on }) as unknown as AvalonCheckIn;

describe("avalonScheduledWithCheckIn", () => {
  it("offers Resume on a paused check-in and Pause on a running one", () => {
    expect(avalonScheduledWithCheckIn(checkInDetail(), checkInOn(false)).item.can).toEqual({
      ...noControls,
      resume: true,
    });
    expect(avalonScheduledWithCheckIn(checkInDetail(), checkInOn(true)).item.can).toEqual({
      ...noControls,
      pause: true,
      runNow: true,
    });
  });

  it("offers nothing to someone who can't use the check-in's switch", () => {
    expect(avalonScheduledWithCheckIn(checkInDetail(), null).item.can).toEqual(noControls);
  });

  it("finds the check-in behind a Scheduled item, and none behind any other", () => {
    expect(avalonScheduledCheckInId("native:checkin-morning" as AvalonScheduledId)).toBe(
      "checkin-morning",
    );
    expect(avalonScheduledCheckInId("mem-1" as AvalonScheduledId)).toBeNull();
  });
});
