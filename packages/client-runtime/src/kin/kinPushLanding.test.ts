import { KinChatId, KinMessageId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinPushPlace,
  kinTaskSetComments,
  kinTaskSetFromParams,
  kinTaskSetParams,
} from "./kinPushLanding.ts";

const chatId = KinChatId.make("chat_team");
const noticeChat = KinChatId.make("chat_notice");
const messageId = KinMessageId.make("msg_7");
const fallback = { chatId: noticeChat, messageId };
const record = (key: string, commentIds?: ReadonlyArray<string>) => ({
  recordKind: "task",
  key,
  ...(commentIds === undefined ? {} : { commentIds }),
});

describe("kinPushPlace", () => {
  it.each([
    [
      "a chat at its message",
      { _tag: "chat", chatId, messageId },
      { _tag: "chat", chatId, messageId },
    ],
    [
      "a chat with no anchor at its end",
      { _tag: "chat", chatId: noticeChat },
      { _tag: "chat", chatId: noticeChat, messageId: null },
    ],
    [
      "a takeover's notice, at the notice in its own chat",
      { _tag: "notice", chatId: noticeChat, messageId },
      { _tag: "chat", chatId: noticeChat, messageId },
    ],
    [
      "one comment, to its task with the comment named",
      { _tag: "record", recordKind: "task", key: "W-4", commentIds: ["cmt_1"], fallback },
      {
        _tag: "record",
        chatId,
        key: "W-4",
        kind: "task",
        commentIds: ["cmt_1"],
        fallback,
      },
    ],
    [
      "a deal, as a deal",
      { _tag: "record", recordKind: "deal", key: "DL-2" },
      { _tag: "record", chatId, key: "DL-2", kind: "deal", commentIds: [], fallback: null },
    ],
    [
      "six comments, to those six in the server's order",
      {
        _tag: "set",
        title: "Zoya commented on 6 tasks",
        records: ["W-9", "W-3", "W-5", "W-1", "W-2", "W-8"].map((key) => record(key, [`c-${key}`])),
      },
      {
        _tag: "set",
        title: "Zoya commented on 6 tasks",
        records: ["W-9", "W-3", "W-5", "W-1", "W-2", "W-8"].map((key) => ({
          kind: "task",
          key,
          commentIds: [`c-${key}`],
        })),
      },
    ],
    [
      "a mixed set, tasks and projects together",
      {
        _tag: "set",
        title: "2 changes",
        records: [record("W-1"), { recordKind: "project", key: "P-2" }],
      },
      {
        _tag: "set",
        title: "2 changes",
        records: [
          { kind: "task", key: "W-1", commentIds: [] },
          { kind: "project", key: "P-2", commentIds: [] },
        ],
      },
    ],
    [
      "a new device, to that device",
      { _tag: "device", personId: "zoya", deviceId: "sess-1" },
      { _tag: "device", personId: "zoya", deviceId: "sess-1" },
    ],
  ] as const)("lands %s", (_name, landing, expected) => {
    expect(kinPushPlace({ chatId, subject: undefined, landing })).toEqual(expected);
  });

  it("prefers the landing over the subject", () => {
    expect(
      kinPushPlace({
        chatId,
        subject: { _tag: "tasks" },
        landing: { _tag: "set", title: "2 tasks", records: [record("W-1"), record("W-2")] },
      }),
    ).toMatchObject({ _tag: "set" });
  });

  // A build that reads landings must still open something when a later host sends one it can't.
  describe("a landing this build can't read", () => {
    it.each([
      ["an unknown kind", { _tag: "meeting", meetingId: "m-1" }],
      ["a set with nothing readable", { _tag: "set", title: "x", records: [{ recordKind: "x" }] }],
      ["a record of an unknown kind with no fallback", { _tag: "record", recordKind: "invoice" }],
      ["a malformed key", { _tag: "record", recordKind: "task", key: "../settings" }],
      ["not an object", "set"],
    ])("falls back to the subject for %s", (_name, landing) => {
      expect(kinPushPlace({ chatId, subject: { _tag: "tasks" }, landing })).toEqual({
        _tag: "tasks",
        chatId,
      });
      expect(kinPushPlace({ chatId, subject: undefined, landing })).toEqual({
        _tag: "chat",
        chatId,
        messageId: null,
      });
      expect(kinPushPlace({ chatId: undefined, subject: undefined, landing })).toBeNull();
    });

    it("opens a record of a later kind at its fallback notice", () => {
      expect(
        kinPushPlace({
          chatId,
          subject: { _tag: "tasks" },
          landing: { _tag: "record", recordKind: "invoice", key: "IN-3", fallback },
        }),
      ).toEqual({ _tag: "chat", chatId: noticeChat, messageId });
    });

    it("keeps the records of a set it knows, in order", () => {
      expect(
        kinPushPlace({
          chatId,
          subject: { _tag: "tasks" },
          landing: {
            _tag: "set",
            title: "3 changes",
            records: [record("W-1"), { recordKind: "meeting", key: "M-1" }, record("W-2")],
          },
        }),
      ).toEqual({
        _tag: "set",
        title: "3 changes",
        records: [
          { kind: "task", key: "W-1", commentIds: [] },
          { kind: "task", key: "W-2", commentIds: [] },
        ],
      });
    });

    it("ignores fields a later build adds", () => {
      expect(
        kinPushPlace({
          chatId,
          subject: undefined,
          landing: { _tag: "chat", chatId, messageId, scrollTo: "end" },
        }),
      ).toEqual({ _tag: "chat", chatId, messageId });
    });
  });

  it("with no landing, keeps the subject's place", () => {
    expect(kinPushPlace({ chatId, subject: { _tag: "tasks" }, landing: undefined })).toEqual({
      _tag: "tasks",
      chatId,
    });
  });
});

describe("kinTaskSetFromParams", () => {
  it("round-trips a set through its link, in order", () => {
    const place = kinPushPlace({
      chatId: undefined,
      subject: undefined,
      landing: {
        _tag: "set",
        title: "Zoya commented on 2 tasks",
        records: [record("W-9", ["cmt_a"]), record("W-2", ["cmt_b"])],
      },
    });
    if (place?._tag !== "set") throw new Error("expected a set");
    const set = kinTaskSetFromParams(kinTaskSetParams(place));
    expect(set?.title).toBe("Zoya commented on 2 tasks");
    expect(set?.keys).toEqual(["W-9", "W-2"]);
    expect([...(set?.commentIds ?? [])]).toEqual(["cmt_a", "cmt_b"]);
  });

  it("drops keys it can't read and repeats, and names an untitled set by its count", () => {
    expect(kinTaskSetFromParams({ keys: "W-1,../x,W-1,W-3" })).toEqual({
      title: "2 tasks",
      keys: ["W-1", "W-3"],
      commentIds: new Set(),
    });
  });

  it("is nothing without a readable key, so Tasks opens whole", () => {
    expect(kinTaskSetFromParams({})).toBeNull();
    expect(kinTaskSetFromParams({ keys: "nope", title: "x" })).toBeNull();
  });

  it("shows under a record only the comments the notice named", () => {
    const set = kinTaskSetFromParams({ keys: "W-1", comments: "c2" });
    if (set === null) throw new Error("expected a set");
    expect(
      kinTaskSetComments(set, [{ commentId: "c1" }, { commentId: "c2" }]).map((c) => c.commentId),
    ).toEqual(["c2"]);
  });
});
