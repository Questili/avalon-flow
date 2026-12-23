import { describe, expect, it } from "@effect/vitest";
import {
  AVALON_COMPANY_CHAT_TEAM_ID,
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonChatPinId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonChatMember,
  type AvalonChatPin,
  type AvalonChatSummary,
  STORED_ID,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { selectAvalonInboxView } from "./avalonInboxModel.ts";
import {
  AVALON_PINS_COPY,
  avalonChatMayWritePins,
  avalonGoalPinnable,
  avalonNextDayStart,
  avalonPinFailureText,
  avalonPinnableChats,
  avalonPinStrip,
  avalonPinView,
} from "./avalonPins.ts";
import type { AvalonDirectory } from "./avalonScreenState.ts";

const names = { zone: "Asia/Kolkata", readerZone: "America/Los_Angeles" };
const at = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso));
const now = at("2026-11-27T02:00:00.000Z");
const meta = {
  pinId: AvalonChatPinId.make(`${STORED_ID.attachmentDash}pin-89fc7a33`),
  pinnedBy: "Rhea",
  pinnedAt: "2026-11-20T00:00:00.000Z",
};
const task = {
  ...meta,
  _tag: "task",
  key: "W-142",
  title: "Check the cold room",
  state: "open",
  dueAt: "2026-11-27T15:00:00.000Z",
  dueAllDay: true,
  late: false,
} satisfies AvalonChatPin;
const project = {
  ...meta,
  _tag: "project",
  key: "P-73",
  name: "Tidewater Freight",
  state: "doing",
  targetAt: "2026-12-27T15:00:00.000Z",
  targetAllDay: true,
  done: 7,
  total: 12,
  late: 2,
} satisfies AvalonChatPin;
const goal = {
  ...meta,
  _tag: "goal",
  key: "G-22",
  title: "Juniper Cold Chain hires",
  state: "open",
  measure: "manual",
  unit: "hires",
  current: 62,
  target: 100,
  dueOn: null,
  behind: true,
} satisfies AvalonChatPin;

describe("pinned cards", () => {
  it.each([
    ["all-day", true, "Due today"],
    ["timed", false, "Due tomorrow"],
  ] as const)("counts a %s date in the same zone as Work", (_name, dueAllDay, line) => {
    expect(avalonPinView({ ...task, dueAllDay }, now, names).line).toBe(line);
  });

  const { unit: _unit, ...unitlessGoal } = goal;
  it.each([
    ["task date", task, "Check the cold room", "Due today", "normal", "task"],
    [
      "later task",
      { ...task, dueAt: "2026-12-09T15:00:00.000Z" },
      "Check the cold room",
      "Due in 12 days",
      "normal",
      "task",
    ],
    [
      "late task",
      { ...task, dueAt: "2026-11-24T15:00:00.000Z", late: true },
      "Check the cold room",
      "3 days late",
      "late",
      "task",
    ],
    [
      "task without date",
      { ...task, dueAt: null },
      "Check the cold room",
      "Not started",
      "normal",
      "task",
    ],
    [
      "waiting",
      { ...task, state: "waiting", dueAt: null },
      "Check the cold room",
      "Waiting",
      "normal",
      "task",
    ],
    [
      "doing",
      { ...task, state: "doing", dueAt: null },
      "Check the cold room",
      "In progress",
      "normal",
      "task",
    ],
    [
      "steps",
      { ...task, steps: { done: 2, total: 5 }, dueAt: "2026-12-04T15:00:00.000Z" },
      "Check the cold room",
      "2 of 5 steps · due Fri",
      "normal",
      "task",
    ],
    ["done", { ...task, state: "done" }, "Check the cold room", "Done", "muted", "task"],
    ["dropped", { ...task, state: "dropped" }, "Check the cold room", "Dropped", "muted", "task"],
    [
      "project",
      project,
      "Tidewater Freight",
      "7 of 12 done · 2 late · ends in 30 days",
      "late",
      "project",
    ],
    [
      "project without date",
      { ...project, targetAt: null, late: 0 },
      "Tidewater Freight",
      "7 of 12 done",
      "normal",
      "project",
    ],
    ["goal", goal, "Juniper Cold Chain hires", "62 of 100 hires · behind", "late", "goal"],
    [
      "goal without unit",
      { ...unitlessGoal, behind: false },
      "Juniper Cold Chain hires",
      "62 of 100",
      "normal",
      "goal",
    ],
    ["gone", { ...meta, _tag: "gone" }, "No longer in Avalon Flow", null, "muted", null],
    ["hidden", { _tag: "hidden", pinId: meta.pinId }, "A pin you can't open", null, "muted", null],
  ] as const)("presents %s", (_name, pin, title, line, tone, kind) => {
    expect(avalonPinView(pin, now, names)).toEqual({
      title,
      line,
      tone,
      opens: kind === null || !("key" in pin) ? null : { kind, key: pin.key },
    });
  });

  it.each([
    ["2026-03-08T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
    ["2026-11-01T07:00:00.000Z", "2026-11-02T08:00:00.000Z"],
  ])("finds the next Los Angeles day start across DST from %s", (start, next) => {
    expect(avalonNextDayStart(at(start), ["America/Los_Angeles"])).toEqual(at(next));
  });

  it("uses the earliest of the company's and reader's next day starts", () => {
    expect(avalonNextDayStart(now, [names.readerZone, names.zone])).toEqual(
      at("2026-11-27T08:00:00.000Z"),
    );
    expect(avalonNextDayStart(now, [])).toBeNull();
  });

  it("shapes strip state, hides unpin on hidden pins and read-only chats, and keeps gone unpinnable", () => {
    const gone: AvalonChatPin = { ...meta, pinId: AvalonChatPinId.make("pin-gone"), _tag: "gone" };
    const hidden: AvalonChatPin = { _tag: "hidden", pinId: AvalonChatPinId.make("pin-hidden") };
    const pins: ReadonlyArray<AvalonChatPin> = [task, gone, hidden];
    const views = pins.map((pin) => avalonPinView(pin, now, names));

    const writer = avalonPinStrip(pins, views, { canUnpin: true, writable: true });
    expect(writer.count).toBe(3);
    expect(writer.rest).toBe(2);
    expect(writer.more).toBe("+2");
    expect(writer.largeLabel).toBe("3 pinned");
    expect(writer.canUnpinAny).toBe(true);
    expect(writer.hasActions).toBe(true);
    expect(writer.items.map((item) => item.canUnpin)).toEqual([true, true, false]);

    const guest = avalonPinStrip(pins, views, { canUnpin: true, writable: false });
    expect(guest.canUnpinAny).toBe(false);
    expect(guest.items.map((item) => item.canUnpin)).toEqual([false, false, false]);

    const onlyHidden = avalonPinStrip([hidden], [avalonPinView(hidden, now, names)], {
      canUnpin: true,
      writable: true,
    });
    expect(onlyHidden.count).toBe(1);
    expect(onlyHidden.more).toBeNull();
    expect(onlyHidden.canUnpinAny).toBe(false);
    expect(onlyHidden.hasActions).toBe(false);
  });

  it("turns a goal pin into a plain glance when the reader has no Money place", () => {
    const goalView = avalonPinView(goal, now, names);
    const taskView = avalonPinView(task, now, names);

    const guestNoMoney = avalonPinStrip([goal], [goalView], {
      canUnpin: true,
      writable: false,
      hasMoney: false,
    });
    expect(guestNoMoney.first?.view.opens).toBeNull();
    expect(guestNoMoney.hasActions).toBe(false);

    const teammateNoMoney = avalonPinStrip([goal, task], [goalView, taskView], {
      canUnpin: true,
      writable: true,
      hasMoney: false,
    });
    expect(teammateNoMoney.items[0]?.view.opens).toBeNull();
    expect(teammateNoMoney.items[0]?.canUnpin).toBe(true);
    expect(teammateNoMoney.items[1]?.view.opens).toEqual({ kind: "task", key: "W-142" });
    expect(teammateNoMoney.hasActions).toBe(true);

    const withMoney = avalonPinStrip([goal], [goalView], {
      canUnpin: true,
      writable: false,
      hasMoney: true,
    });
    expect(withMoney.first?.view.opens).toEqual({ kind: "goal", key: "G-22" });
    expect(withMoney.hasActions).toBe(true);
  });

  it("checks active non-guest membership for writing pins", () => {
    const orgId = AvalonOrgId.make("org-tidewater");
    const personId = AvalonPersonId.make("person-rhea");
    const member = (
      role: AvalonChatMember["role"],
      leftAt: string | null = null,
    ): AvalonChatMember => ({
      orgId,
      memberId: AvalonMemberId.make("mem-1"),
      chatId: AvalonChatId.make("chat-1"),
      principal: { _tag: "person", personId },
      role,
      joinedAt: "2026-11-20T00:00:00.000Z",
      leftAt,
      mutedUntil: null,
    });

    expect(avalonChatMayWritePins([member("owner")], personId)).toBe(true);
    expect(avalonChatMayWritePins([member("member")], personId)).toBe(true);
    expect(avalonChatMayWritePins([member("guest")], personId)).toBe(false);
    expect(avalonChatMayWritePins([member("owner", "2026-11-21T00:00:00.000Z")], personId)).toBe(
      false,
    );
    expect(avalonChatMayWritePins([member("owner")], null)).toBe(false);
  });

  it("excludes money goals from pin actions", () => {
    expect(avalonGoalPinnable({ measure: "tasks_done" })).toBe(true);
    expect(avalonGoalPinnable({ measure: "clients_won" })).toBe(true);
    expect(avalonGoalPinnable({ measure: "manual" })).toBe(true);
    expect(avalonGoalPinnable({ measure: "revenue_received" })).toBe(false);
    expect(avalonGoalPinnable({ measure: "manual", currency: "USD" })).toBe(false);
  });

  it("lists only active writable chats in this org in chat-list order", () => {
    const orgId = AvalonOrgId.make("org-tidewater");
    const otherOrg = AvalonOrgId.make("org-other");
    const me = AvalonPersonId.make("person-rhea");
    const retiredAgent = AvalonAgentId.make("agent-retired");
    const activeAgent = AvalonAgentId.make("agent-chief");
    const member = (
      chatId: AvalonChatId,
      role: AvalonChatMember["role"] = "owner",
      leftAt: string | null = null,
      memberOrgId: AvalonOrgId = orgId,
    ): AvalonChatMember => ({
      orgId: memberOrgId,
      memberId: AvalonMemberId.make(`mem-${chatId}`),
      chatId,
      principal: { _tag: "person", personId: me },
      role,
      joinedAt: "2026-11-20T00:00:00.000Z",
      leftAt,
      mutedUntil: null,
    });
    const chat = (id: string, patch: Partial<AvalonChatSummary> = {}): AvalonChatSummary => {
      const chatId = AvalonChatId.make(id);
      return {
        chatId,
        orgId,
        kind: "team_group",
        title: id,
        teamId: null,
        createdAt: "2026-11-20T00:00:00.000Z",
        archivedAt: null,
        members: [member(chatId, "owner", null, patch.orgId ?? orgId)],
        lastSeq: 0,
        lastMessageAt: null,
        lastMessage: null,
        unread: 0,
        ...patch,
      };
    };
    const chats: ReadonlyArray<AvalonChatSummary> = [
      chat("chat-guest", {
        title: "Read-only group",
        members: [member(AvalonChatId.make("chat-guest"), "guest")],
      }),
      chat("chat-archived", {
        title: "Old group",
        archivedAt: "2026-11-22T00:00:00.000Z",
      }),
      chat("chat-other-org", { orgId: otherOrg, title: "Other org" }),
      chat("chat-retired", {
        kind: "direct",
        title: null,
        members: [
          member(AvalonChatId.make("chat-retired")),
          {
            orgId,
            memberId: AvalonMemberId.make("mem-ret-agent"),
            chatId: AvalonChatId.make("chat-retired"),
            principal: { _tag: "agent", agentId: retiredAgent },
            role: "member",
            joinedAt: "2026-11-20T00:00:00.000Z",
            leftAt: null,
            mutedUntil: null,
          },
        ],
      }),
      chat("chat-direct", {
        kind: "direct",
        title: null,
        members: [
          member(AvalonChatId.make("chat-direct")),
          {
            orgId,
            memberId: AvalonMemberId.make("mem-active-agent"),
            chatId: AvalonChatId.make("chat-direct"),
            principal: { _tag: "agent", agentId: activeAgent },
            role: "member",
            joinedAt: "2026-11-20T00:00:00.000Z",
            leftAt: null,
            mutedUntil: null,
          },
        ],
      }),
      chat("chat-company", {
        title: "Tidewater Freight",
        teamId: AVALON_COMPANY_CHAT_TEAM_ID,
      }),
    ];
    const directory: AvalonDirectory = {
      known: true,
      me: new Set([me]),
      agentNames: new Map([
        [activeAgent, "Chief of staff"],
        [retiredAgent, "Old lead"],
      ]),
      retiredAgents: new Set([retiredAgent]),
    };
    const picked = avalonPinnableChats({
      orgId,
      inbox: selectAvalonInboxView({ chats, waiting: [] }),
      directory,
    });
    expect(picked.map((one) => ({ chatId: one.chatId, title: one.title }))).toEqual([
      { chatId: "chat-company", title: "Tidewater Freight" },
      { chatId: "chat-direct", title: "Chief of staff" },
    ]);
  });

  it("keeps the server's refusal sentences verbatim for pin and unpin failures", () => {
    expect(
      avalonPinFailureText(
        new AvalonChatError({
          reason: "not_allowed",
          message: "Not everyone in this chat can see this, so it can't be pinned here.",
        }),
        "pin",
      ),
    ).toBe("Not everyone in this chat can see this, so it can't be pinned here.");
    expect(avalonPinFailureText(new Error("socket closed"), "unpin")).toContain(
      AVALON_PINS_COPY.unpinFailed,
    );
  });
});
