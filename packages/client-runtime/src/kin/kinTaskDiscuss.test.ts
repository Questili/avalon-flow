// @effect-diagnostics globalDate:off - Fixtures read due days against a fixed date.
import {
  KinChatId,
  KinPersonId,
  type KinChatSummary,
  type KinChatTaskRef,
  type KinTaskDiscussion,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinTaskChatReadOnly, kinTaskDiscussView, kinTaskPinView } from "./kinTaskDiscuss.ts";

// Northwind Bakery, invented.
const rhea = KinPersonId.make("rhea");
const priya = KinPersonId.make("priya");
const chatId = KinChatId.make("chat-task");
const person = (personId: KinPersonId, name: string) => ({
  principal: { _tag: "person" as const, personId },
  name,
});
const discussion = (over: Partial<KinTaskDiscussion> = {}) =>
  ({
    chatId,
    unread: 1,
    lastMessage: {
      body: "Invented: the oven is booked\nfor Friday",
      author: { _tag: "person", personId: priya },
      authorName: "Priya",
      at: "2026-12-08T10:00:00.000Z",
      attachmentCount: 0,
    },
    members: [
      person(rhea, "Rhea"),
      { principal: { _tag: "agent", agentId: "milo" }, name: "Milo" },
      person(priya, "Priya"),
    ],
    ...over,
  }) as KinTaskDiscussion;

describe("kinTaskDiscussView", () => {
  it("names everyone but the reader, people first, and keeps the first line", () => {
    const view = kinTaskDiscussView({ discussion: discussion(), live: null, names: { me: rhea } });
    expect(view.others).toEqual(["Priya", "Milo"]);
    expect(view.last?.text).toBe("Invented: the oven is booked");
    expect(view).toMatchObject({ unread: 1, joined: true, solo: false });
  });

  it("takes the unread count and a newer message from the reader's inbox row", () => {
    const live = {
      chatId,
      unread: 4,
      lastMessage: {
        body: "Invented: moved to Saturday",
        author: { _tag: "human", personId: priya, memberId: "m-priya" },
        createdAt: "2026-12-08T11:00:00.000Z",
        attachments: [{ type: "file", name: "plan.pdf" }],
      },
    } as unknown as KinChatSummary;
    const view = kinTaskDiscussView({ discussion: discussion(), live, names: { me: rhea } });
    expect(view.unread).toBe(4);
    expect(view.last).toEqual({
      who: { _tag: "person", personId: priya },
      at: "2026-12-08T11:00:00.000Z",
      text: "Invented: moved to Saturday",
      file: "plan.pdf",
    });
  });

  it("is solo with nobody else before a chat exists, and not joined outside its members", () => {
    expect(
      kinTaskDiscussView({
        discussion: { chatId: null, unread: 0, lastMessage: null, members: [person(rhea, "Rhea")] },
        live: null,
        names: { me: rhea },
      }).solo,
    ).toBe(true);
    expect(
      kinTaskDiscussView({
        discussion: discussion({ members: [person(priya, "Priya")] }),
        live: null,
        names: { me: rhea },
      }).joined,
    ).toBe(false);
  });
});

describe("kinTaskPinView and kinTaskChatReadOnly", () => {
  const task = (over: Partial<KinChatTaskRef> = {}) =>
    ({
      key: "W-12",
      title: "Invented: cake order form",
      state: "doing",
      dueAt: "2026-12-07T00:00:00.000Z",
      dueAllDay: true,
      late: false,
      closedAt: null,
      ...over,
    }) as KinChatTaskRef;
  const zones = { zone: "UTC" };
  const now = new Date("2026-12-08T12:00:00.000Z");

  it("is late past its day, and drops the date once closed", () => {
    expect(kinTaskPinView(task(), zones, now)).toMatchObject({ late: true, closed: false });
    expect(kinTaskPinView(task({ state: "done" }), zones, now)).toMatchObject({
      due: null,
      late: false,
      closed: true,
    });
  });

  it("reads only a dropped task's chat", () => {
    expect(kinTaskChatReadOnly(task({ state: "dropped" }))).toBe(true);
    expect(kinTaskChatReadOnly(task({ state: "done" }))).toBe(false);
    expect(kinTaskChatReadOnly(undefined)).toBe(false);
  });
});
