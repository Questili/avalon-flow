// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import { KinAgentId, KinPersonId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinWorkDueText,
  kinWorkNameOfText,
  kinWorkStaleNotice,
  KIN_WORK_REFRESH_FAILED,
  KIN_WORK_STALE,
  type KinWorkNames,
} from "./kinWork.ts";
const me = { _tag: "person", personId: KinPersonId.make("invented-owner") } as const;
const priya = { _tag: "person", personId: KinPersonId.make("invented-priya") } as const;
const lead = { _tag: "agent", agentId: KinAgentId.make("invented-lead") } as const;
const names: KinWorkNames = {
  people: new Map([
    [me.personId, "Invented Owner"],
    [priya.personId, "Priya"],
  ]),
  agents: new Map([[lead.agentId, "Tech lead"]]),
  me: me.personId,
  zone: "UTC",
};

describe("kinWorkName", () => {
  const names = {
    people: new Map([
      ["p-me", "Rhea"],
      ["p-zoya", "Zoya"],
    ]),
    agents: new Map([["a-fin", "Finance"]]),
    me: KinPersonId.make("p-me"),
  };
  it.each([
    ["yourself", "person:p-me", "You"],
    ["a teammate", "person:p-zoya", "Zoya"],
    ["an agent, by name", "agent:a-fin", "Finance"],
    ["an unlisted teammate", "person:p-gone", "A teammate"],
    ["an unlisted agent, never by id", "agent:a-gone", "An agent"],
  ])("names %s", (_, text, expected) => {
    expect(kinWorkNameOfText(text, names)).toBe(expected);
  });

  it("leaves text that names nobody", () => {
    expect(kinWorkNameOfText("next week", names)).toBeNull();
  });
});

describe("kinWorkStaleNotice", () => {
  it.each([
    ["offline", { message: KIN_WORK_STALE, retry: false, tone: "offline" }],
    ["connected", { message: KIN_WORK_REFRESH_FAILED, retry: true, tone: "unanswered" }],
    ["connecting", null],
  ] as const)("on a held page that is behind, with the link %s, says %j", (link, notice) => {
    expect(kinWorkStaleNotice(link)).toEqual(notice);
  });

  it("offline, says when the rows shown were last read, as a chat's offline line does", () => {
    const readAt = Date.parse("2026-11-11T08:00:00.000Z");
    expect(kinWorkStaleNotice("offline", readAt, (date) => date.toISOString())).toEqual({
      message: "Offline. Last updated 2026-11-11T08:00:00.000Z.",
      retry: false,
      tone: "offline",
    });
    // Kin not answering keeps the rows too, says their time, and offers one Try again.
    expect(kinWorkStaleNotice("connected", readAt, (date) => date.toISOString())).toEqual({
      message: "Avalon Flow isn't answering. Last updated 2026-11-11T08:00:00.000Z.",
      retry: true,
      tone: "unanswered",
    });
  });
});

describe("kinWorkRow", () => {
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
    expect(kinWorkDueText(due, where, new Date(before))).toBe("tomorrow");
    expect(kinWorkDueText(due, where, new Date(after))).toBe("today");
  });
});
