// oxlint-disable effecttsgo/global-date -- Fixtures read times as a device in each zone does.
import {
  avalonAgreementParts,
  AvalonChatId,
  AvalonMessageId,
  type AvalonPromiseFrom,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { formatAvalonTime } from "./avalonScreenState.ts";
import {
  avalonChatPromiseFilters,
  avalonContractLine,
  avalonDealAgreements,
  avalonNoticeDays,
  avalonPromiseFromText,
  avalonPromiseOf,
  AVALON_PROMISES,
} from "./avalonPromises.ts";

// Run under TZ=UTC, Pacific/Auckland and America/Los_Angeles: the day is the reader's own.
const day = (at: string) => formatAvalonTime(new Date(at), new Date("2030-01-01T00:00:00.000Z"));

it("refreshes both sides of a promise change without counting mistakes as closed", () => {
  expect([...avalonChatPromiseFilters("open", "done")]).toEqual(["open", "done", "both"]);
  expect([...avalonChatPromiseFilters("dropped", "open")]).toEqual(["dropped", "open", "both"]);
  expect([...avalonChatPromiseFilters("open", "mistake")]).toEqual(["open", "mistake"]);
  expect([...avalonChatPromiseFilters("open", "open")]).toEqual(["open"]);
});

describe("avalonPromiseFromText", () => {
  it("says where a promise was made, on the reader's own day", () => {
    const at = "2026-11-20T09:30:00.000Z";
    const cases: ReadonlyArray<[AvalonPromiseFrom, string]> = [
      [{ kind: "chat", at }, `From chat, ${day(at)}`],
      [{ kind: "meeting", at }, `From a meeting, ${day(at)}`],
      [{ kind: "mail", at }, `From a mail, ${day(at)}`],
      [{ kind: "meeting" }, "From a meeting"],
      [{ kind: "note", note: "At the site visit" as never }, "At the site visit"],
    ];
    for (const [from, text] of cases) expect(avalonPromiseFromText(from)).toBe(text);
    // Late evening in Los Angeles is the next day in Auckland: each reader reads their own.
    const offset = new Date("2026-11-20T23:30:00.000Z");
    const text = avalonPromiseFromText({ kind: "chat", at: offset.toISOString() as never });
    expect(text).toBe(`From chat, ${day(offset.toISOString())}`);
    expect(text).toContain(String(offset.getDate()));
  });
});

describe("avalonPromiseOf", () => {
  it("marks a promise and opens its message only where the host says the reader may", () => {
    const chatId = AvalonChatId.make("zoya-growth");
    const messageId = AvalonMessageId.make("m-said");
    expect(avalonPromiseOf({ category: "task" })).toBeNull();
    expect(avalonPromiseOf({ category: "obligation" })).toEqual({ from: null, open: null });
    expect(
      avalonPromiseOf({ category: "obligation", from: { kind: "chat", chatId, messageId } }),
    ).toEqual({ from: "From chat", open: { chatId, messageId } });
    expect(avalonPromiseOf({ category: "obligation", from: { kind: "chat" } })).toEqual({
      from: "From chat",
      open: null,
    });
  });
});

describe("avalonContractLine", () => {
  it("reads the renewal and the notice day as calendar days, amber within the heads-up", () => {
    const project = "P-1" as never;
    expect(avalonContractLine(undefined)).toBeNull();
    expect(avalonContractLine({ project, renewsOn: "2027-03-01" as never })).toEqual({
      text: "Renews 1 Mar",
      soon: false,
    });
    expect(
      avalonContractLine({
        project,
        renewsOn: "2027-03-01" as never,
        noticeBy: "2026-12-31" as never,
        soon: true,
      }),
    ).toEqual({ text: "Renews 1 Mar · notice by 31 Dec", soon: true });
  });
});

describe("avalonNoticeDays", () => {
  it("takes a whole number of days, 1 to 730, or nothing", () => {
    expect(avalonNoticeDays("")).toBeNull();
    expect(avalonNoticeDays(" 60 ")).toBe(60);
    for (const text of ["0", "731", "2.5", "sixty", "-3"])
      expect(avalonNoticeDays(text)).toEqual({ problem: AVALON_PROMISES.noticeDaysProblem });
  });
});

it("extracts only definite agreements and previews the company's civil due days", () => {
  const now = new Date("2026-11-20T01:00:00Z");
  const preview = (words: string) =>
    avalonDealAgreements(words, "Willow", now, "America/Los_Angeles");
  expect(
    preview(
      "I’ll send the proof Friday. Willow will send the logos Monday. We might do a second cover.",
    ),
  ).toEqual([
    {
      title: "Send the proof",
      side: "ours",
      dueAt: "2026-11-20",
      dueAllDay: true,
      from: "I’ll send the proof Friday",
    },
    {
      title: "Send the logos",
      side: "theirs",
      dueAt: "2026-11-23",
      dueAllDay: true,
      from: "Willow will send the logos Monday",
    },
  ]);
  expect(
    preview(
      "I will try to send it. Willow will send it? I’ll send it if they pay. Example: We will ship Monday. Birch will deliver lunch.",
    ),
  ).toEqual([]);
});

it("keeps next weekday in a single undated promise rather than guessing which Friday", () => {
  const now = new Date("2026-11-20T01:00:00Z");
  for (const phrase of ["next Friday", "by the end of NEXT Monday", "on next Sunday"]) {
    const words = "I’ll send the proof " + phrase;
    expect(avalonDealAgreements(words, "Willow", now, "America/Los_Angeles")).toEqual([
      { title: "Send the proof " + phrase, side: "ours", from: words },
    ]);
  }
});

it("keeps definite date phrases out of the title and previews a concrete company day", () => {
  // Thursday in Los Angeles, already Friday in UTC.
  const now = new Date("2026-11-20T01:00:00Z");
  for (const [phrase, day] of [
    ["this Friday", "2026-11-20"],
    ["Friday", "2026-11-20"],
    ["by end of Monday", "2026-11-23"],
    ["by the end of this Monday", "2026-11-23"],
    ["tomorrow", "2026-11-20"],
    ["on 2026-11-27", "2026-11-27"],
  ]) {
    const words = "I’ll send the proof " + phrase;
    expect(avalonDealAgreements(words, "Willow", now, "America/Los_Angeles")).toEqual([
      { title: "Send the proof", side: "ours", from: words, dueAt: day, dueAllDay: true },
    ]);
  }

  expect(
    avalonDealAgreements("I’ll send this tomorrow", "Willow", now, "America/Los_Angeles"),
  ).toEqual([
    {
      title: "Send this",
      side: "ours",
      from: "I’ll send this tomorrow",
      dueAt: "2026-11-20",
      dueAllDay: true,
    },
  ]);

  // Automatic chat capture takes only the original words and their positions.
  const chat = "I'll do this Friday. They’ll pay by end of Monday. I'll try to pay next Friday.";
  expect(avalonAgreementParts(chat).map((part) => part.words)).toEqual([
    "I'll do this Friday",
    "They’ll pay by end of Monday",
  ]);
});
