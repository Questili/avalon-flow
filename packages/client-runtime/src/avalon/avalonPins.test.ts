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
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as DateTime from "effect/DateTime";

import { selectAvalonInboxView } from "./avalonInboxModel.ts";
import {
  AVALON_PINS_COPY,
  avalonChatMayWritePins,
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
  _tag: "record",
  key: "tasks:142",
  space: "tasks",
  title: "Check the cold room",
  state: "open",
  dueAt: "2026-11-27T15:00:00.000Z",
  dueAllDay: true,
  late: false,
} satisfies AvalonChatPin;
describe("pinned cards", () => {
  it.each([
    ["all-day", true, "Due today"],
    ["timed", false, "Due tomorrow"],
  ] as const)("counts a %s date in the same zone as Work", (_name, dueAllDay, line) => {
    expect(avalonPinView({ ...task, dueAllDay }, now, names).line).toBe(line);
  });

  it("calls a task late when Tasks does, by the company's day", () => {
    const line = (
      dueAt: string,
      iso: string,
      zones = { zone: "UTC", readerZone: "Asia/Kolkata" },
    ) =>
      avalonPinView({ ...task, dueAt, dueAllDay: false }, at(iso), zones).line?.replace(
        /\u202f/g,
        " ",
      );
    // 7:00 this morning has passed; 23:00 last night is yesterday at the company, not for the reader.
    const own = { zone: "UTC", readerZone: "UTC" };
    expect(line("2026-11-27T07:00:00.000Z", "2026-11-27T09:00:00.000Z", own)).toMatch(
      /^Late · due today, 0?7:00/,
    );
    expect(line("2026-11-26T23:00:00.000Z", "2026-11-27T09:00:00.000Z")).toBe("1 day late");
    expect(line("2026-11-27T15:00:00.000Z", "2026-11-27T09:00:00.000Z", own)).toBe("Due today");
  });

  it.each([
    ["task date", task, "Check the cold room", "Due today", "normal"],
    [
      "later task",
      { ...task, dueAt: "2026-12-09T15:00:00.000Z" },
      "Check the cold room",
      "Due in 12 days",
      "normal",
    ],
    [
      "late task",
      { ...task, dueAt: "2026-11-24T15:00:00.000Z", late: true },
      "Check the cold room",
      "3 days late",
      "late",
    ],
    ["task without date", { ...task, dueAt: null }, "Check the cold room", "Not started", "normal"],
    [
      "waiting",
      { ...task, state: "waiting", dueAt: null },
      "Check the cold room",
      "Waiting",
      "normal",
    ],
    [
      "doing",
      { ...task, state: "doing", dueAt: null },
      "Check the cold room",
      "In progress",
      "normal",
    ],
    ["done", { ...task, state: "done" }, "Check the cold room", "Done", "muted"],
    ["dropped", { ...task, state: "dropped" }, "Check the cold room", "Dropped", "muted"],
    ["gone", { ...meta, _tag: "gone" }, "No longer in Avalon Flow", null, "muted"],
    ["hidden", { _tag: "hidden", pinId: meta.pinId }, "A pin you can't open", null, "muted"],
  ] as const)("presents %s", (_name, pin, title, line, tone) => {
    expect(avalonPinView(pin, now, names)).toEqual({
      title,
      line,
      tone,
      opens: "key" in pin ? { key: pin.key, space: pin.space } : null,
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
