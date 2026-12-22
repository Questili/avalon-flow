import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonPersonId,
  ThreadId,
  type AvalonMessage,
  type AvalonMessageLink,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonReplyButtons } from "./avalonReplyButtons.ts";

// Invented Ambermill names only.
const here = AvalonChatId.make("chat-finance");
const agent: AvalonMessage["author"] = {
  _tag: "agent",
  agentId: AvalonAgentId.make("finance"),
  memberId: AvalonMemberId.make("member-finance"),
  ownerPersonId: AvalonPersonId.make("rhea"),
  threadId: ThreadId.make("thread-finance"),
};
const human: AvalonMessage["author"] = {
  _tag: "human",
  personId: AvalonPersonId.make("meera"),
  memberId: AvalonMemberId.make("member-meera"),
};
const task = (text: string, key = text): AvalonMessageLink => ({
  text,
  to: { _tag: "record", key, kind: "task" },
  note: `${text} · Open`,
});
const client = (text: string, key: string): AvalonMessageLink => ({
  text,
  to: { _tag: "record", key, kind: "client" },
  note: text,
});
const person = (text: string): AvalonMessageLink => ({
  text,
  to: { _tag: "person", personId: text.toLowerCase() },
  note: null,
});
const chat = (text: string, chatId: string): AvalonMessageLink => ({
  text,
  to: { _tag: "chat", chatId },
  note: null,
});
const settings: AvalonMessageLink = { text: "Settings", to: { _tag: "settings" }, note: null };

const reply = (
  links: ReadonlyArray<AvalonMessageLink> | undefined,
  extra: Partial<Pick<AvalonMessage, "author" | "kind" | "status" | "form">> = {},
) => ({
  author: agent,
  kind: "text" as const,
  status: "posted" as const,
  chatId: here,
  ...(links === undefined ? {} : { links }),
  ...extra,
});
const labels = (message: ReturnType<typeof reply>) =>
  avalonReplyButtons(message).map((b) => b.label);

describe("the buttons under an agent's reply", () => {
  it.each([
    ["no links", reply(undefined), []],
    ["an empty list", reply([]), []],
    ["a person's message", reply([task("W-7")], { author: human }), []],
    ["a system line", reply([task("W-7")], { author: { _tag: "system" }, kind: "system" }), []],
    ["a deleted reply", reply([task("W-7")], { status: "deleted" }), []],
    ["a suggested reply", reply([task("W-7")], { status: "suggested" }), []],
    ["a brief", reply([task("W-7")], { form: "brief" }), []],
    ["only Settings", reply([settings]), []],
    ["the chat it is in", reply([chat("Finance", here)]), []],
    ["one task", reply([task("W-7")]), ["Open W-7"]],
    [
      "records before chats before people, each in the reply's order",
      reply([
        person("Meera"),
        chat("Growth", "chat-growth"),
        task("Logo files", "W-3"),
        client("Harbourline", "C-2"),
      ]),
      ["Open Logo files", "Open Harbourline", "Open Growth"],
    ],
    [
      "at most three",
      reply([task("W-1"), task("W-2"), task("W-3"), task("W-4")]),
      ["Open W-1", "Open W-2", "Open W-3"],
    ],
    [
      "one target named twice, kept as first written",
      reply([
        chat("Growth", "chat-growth"),
        chat("growth chat", "chat-growth"),
        task("Logo files", "W-3"),
        task("W-3"),
      ]),
      ["Open Logo files", "Open Growth"],
    ],
    ["a person after records", reply([person("Dev"), task("W-7")]), ["Open W-7", "Open Dev"]],
  ])("%s", (_name, message, expected) => {
    expect(labels(message)).toEqual(expected);
  });

  it("carries the target the host gave, and its line", () => {
    expect(avalonReplyButtons(reply([task("Logo files", "W-3")]))).toEqual([
      {
        id: "record:W-3",
        label: "Open Logo files",
        note: "Logo files · Open",
        to: { _tag: "record", key: "W-3", kind: "task" },
      },
    ]);
  });
});
