import { AvalonChatId, AvalonMessageId } from "@t3tools/contracts/avalonChat";
import {
  AvalonRecordId,
  type AvalonRecordLink,
  type AvalonRecordRef,
} from "@t3tools/contracts/avalonWork";
import { describe, expect, it } from "vite-plus/test";

import { avalonLinked } from "./avalonLinked.ts";

const at = "2026-11-12T06:00:00.000Z";
const ref = (key: string, title = `${key} title`): AvalonRecordRef => ({
  recordId: AvalonRecordId.make(`rec_${key}`),
  key,
  title,
});
const recordLink = (key: string): AvalonRecordLink => ({
  kind: "record",
  relation: "relates",
  target: `rec_${key}`,
  chatId: null,
  label: null,
  createdAt: at,
  record: ref(key),
});
const chatId = AvalonChatId.make("chat_team");

describe("avalonLinked", () => {
  it.each([
    ["a doc it links to", { links: [recordLink("D-11")] }, "docs", { _tag: "doc", key: "D-11" }],
    [
      "a doc linking to it",
      { linkedFrom: [recordLink("D-11")] },
      "docs",
      { _tag: "doc", key: "D-11" },
    ],
    [
      "a Space's record it links to",
      { links: [recordLink("job:12")] },
      "records",
      { _tag: "record", key: "job:12" },
    ],
    [
      "a Space's record linking to it",
      { linkedFrom: [recordLink("job:12")] },
      "records",
      { _tag: "record", key: "job:12" },
    ],
    [
      "a message opens its chat at that message",
      {
        links: [
          {
            kind: "message",
            relation: "source",
            target: "msg_1",
            chatId,
            label: "Asked here",
            createdAt: at,
          },
        ],
      },
      "chats",
      { _tag: "chat", chatId, messageId: AvalonMessageId.make("msg_1") },
    ],
    [
      "a message in a chat this reader isn't in is told, and opens nothing",
      {
        links: [
          {
            kind: "message",
            relation: "source",
            target: "msg_1",
            chatId: null,
            label: null,
            createdAt: at,
            closedChat: { agent: "Chief of staff" },
          },
        ],
      },
      "chats",
      null,
    ],
  ] as const)("%s", (_name, detail, group, open) => {
    const { groups } = avalonLinked({ key: "D-1", links: [], ...detail });
    expect(groups.map((one) => one.group)).toEqual([group]);
    expect(groups[0]!.items[0]!.open).toEqual(open);
  });

  it("words a chat this reader isn't in with its agent, or as a chat when it had none", () => {
    const closed = (agent: string | null): AvalonRecordLink => ({
      kind: "message",
      relation: "source",
      target: `msg_${agent ?? "none"}`,
      chatId: null,
      label: null,
      createdAt: at,
      closedChat: { agent },
    });
    const { groups } = avalonLinked({
      key: "D-1",
      links: [closed("Chief of staff"), closed(null)],
    });
    expect(groups[0]!.items.map((item) => item.title)).toEqual([
      "Where this came from: a chat with Chief of staff",
      "Where this came from: a chat",
    ]);
    // A link with no chat and no word of one stays out, as before.
    const { closedChat: _told, ...bare } = closed(null);
    expect(avalonLinked({ key: "D-1", links: [bare] }).groups).toEqual([]);
  });

  it("names an untitled record by its key", () => {
    const { groups } = avalonLinked({
      key: "D-1",
      links: [recordLink("job:1"), { ...recordLink("job:2"), record: ref("job:2", " ") }],
    });
    expect(groups[0]!.items.map((one) => one.title)).toEqual(["job:1 title", "job:2"]);
  });

  it("orders groups, drops itself, repeats and what opens nowhere, and caps each group", () => {
    const records = ["job:2", "job:3", "job:4", "job:5", "job:6", "job:7", "job:8"];
    const detail = {
      key: "D-11",
      links: [
        recordLink("D-5"),
        recordLink("job:2"),
        recordLink("D-11"),
        {
          kind: "url",
          relation: "relates",
          target: "https://example.com",
          chatId: null,
          label: null,
          createdAt: at,
        },
        { ...recordLink("job:99"), record: undefined },
      ],
      linkedFrom: records.map(recordLink),
      linkedFromMore: 10,
    } as const;
    const { groups, unlisted } = avalonLinked(detail);
    expect(groups.map((one) => [one.group, one.items.map((item) => item.key), one.more])).toEqual([
      ["records", records.slice(0, 5), 2],
      ["docs", ["D-5"], 0],
    ]);
    expect(unlisted).toBe(10);
    expect(avalonLinked(detail, 5, new Set(["records"])).groups[0]).toMatchObject({
      items: records.map((key) => ({ key })),
      more: 0,
    });
  });
});
