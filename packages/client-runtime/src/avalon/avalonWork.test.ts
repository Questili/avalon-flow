// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import { AvalonAgentId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonWorkDueText,
  avalonWorkNameOfText,
  avalonWorkStaleNotice,
  type AvalonWorkNames,
} from "./avalonWork.ts";
const me = { _tag: "person", personId: AvalonPersonId.make("invented-owner") } as const;
const priya = { _tag: "person", personId: AvalonPersonId.make("invented-priya") } as const;
const lead = { _tag: "agent", agentId: AvalonAgentId.make("invented-lead") } as const;
const names: AvalonWorkNames = {
  people: new Map([
    [me.personId, "Invented Owner"],
    [priya.personId, "Priya"],
  ]),
  agents: new Map([[lead.agentId, "Tech lead"]]),
  me: me.personId,
  zone: "UTC",
};

describe("avalonWorkName", () => {
  const names = {
    people: new Map([
      ["p-me", "Rhea"],
      ["p-zoya", "Zoya"],
    ]),
    agents: new Map([["a-fin", "Finance"]]),
    me: AvalonPersonId.make("p-me"),
  };
  it.each([
    ["yourself", "person:p-me", "You"],
    ["a teammate", "person:p-zoya", "Zoya"],
    ["an agent, by name", "agent:a-fin", "Finance"],
    ["an unlisted teammate", "person:p-gone", "A teammate"],
    ["an unlisted agent, never by id", "agent:a-gone", "An agent"],
  ])("names %s", (_, text, expected) => {
    expect(avalonWorkNameOfText(text, names)).toBe(expected);
  });

  it("leaves text that names nobody", () => {
    expect(avalonWorkNameOfText("next week", names)).toBeNull();
  });
});

describe("avalonWorkStaleNotice", () => {
  it.each([
    [
      "offline",
      {
        message:
          "Can't reach Avalon Flow. Showing the last update. If other websites open, ask whoever runs Avalon Flow's computer to check it.",
        retry: false,
        tone: "offline",
      },
    ],
    [
      "connected",
      {
        message: "Avalon Flow isn't answering. Showing the last update.",
        retry: true,
        tone: "unanswered",
      },
    ],
    ["connecting", null],
  ] as const)("on a held page that is behind, with the link %s, says %j", (link, notice) => {
    expect(avalonWorkStaleNotice(link)).toEqual(notice);
  });

  it("offline, says when the rows shown were last read, as a chat's offline line does", () => {
    const readAt = Date.parse("2026-11-11T08:00:00.000Z");
    expect(avalonWorkStaleNotice("offline", readAt, (date) => date.toISOString())).toEqual({
      message:
        "Can't reach Avalon Flow. Last updated 2026-11-11T08:00:00.000Z. If other websites open, ask whoever runs Avalon Flow's computer to check it.",
      retry: false,
      tone: "offline",
    });
    // Avalon not answering keeps the rows too, says their time, and offers one Try again.
    expect(avalonWorkStaleNotice("connected", readAt, (date) => date.toISOString())).toEqual({
      message: "Avalon Flow isn't answering. Last updated 2026-11-11T08:00:00.000Z.",
      retry: true,
      tone: "unanswered",
    });
  });
});

describe("avalonWorkRow", () => {
  // K227: the day and the today it counts from are both the owner's, and a day has no time.
  it.each([
    [
      "Asia/Kolkata",
      "2026-11-20T18:29:59.999Z",
      "2026-11-19T18:29:00.000Z",
      "2026-11-19T18:31:00.000Z",
    ],
    [
      "America/New_York",
      "2026-11-21T04:59:59.999Z",
      "2026-11-20T04:59:00.000Z",
      "2026-11-20T05:01:00.000Z",
    ],
    ["UTC", "2026-11-20T23:59:59.999Z", "2026-11-19T23:59:00.000Z", "2026-11-20T00:01:00.000Z"],
  ])("prints a due day as the day only where the owner is (%s)", (zone, dueAt, before, after) => {
    const where = { ...names, zone };
    const due = { dueAt, dueAllDay: true };
    expect(avalonWorkDueText(due, where, new Date(before))).toBe("tomorrow");
    expect(avalonWorkDueText(due, where, new Date(after))).toBe("today");
  });
});
