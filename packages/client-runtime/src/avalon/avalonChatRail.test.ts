import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonRailItems } from "./avalonChatRail.ts";
import type { AvalonChatRow } from "./avalonChatScreen.ts";

// Invented Ambermill words only.
const agent = { _tag: "agent" } as AvalonMessage["author"];
const teammate = { _tag: "human" } as AvalonMessage["author"];
const row = (key: string, own: boolean, body: string, extra: Partial<AvalonMessage> = {}) =>
  ({
    type: "message",
    key,
    own,
    message: {
      messageId: key,
      body,
      kind: "text",
      status: "posted",
      author: own ? teammate : agent,
      replyTo: null,
      ...extra,
    } as AvalonMessage,
  }) as AvalonChatRow;
const other = (key: string) => ({ type: "day", key }) as unknown as AvalonChatRow;
const previews = (rows: ReadonlyArray<AvalonChatRow>) =>
  avalonRailItems(rows).map((item) => [item.userText, item.assistantText]);

describe("avalonRailItems", () => {
  it("marks each of the reader's messages with the agent's reply that followed it", () => {
    const items = avalonRailItems([
      other("day-1"),
      row("m1", true, "Is INV-1 paid yet?"),
      row("m2", false, "Not yet: it is 12 days   overdue."),
      row("m3", false, "I can draft a reminder."),
      row("m4", true, "Draft it."),
      row("m5", true, "And copy Meera."),
      row("m6", false, "Done."),
    ]);
    expect(items).toEqual([
      {
        id: "m1",
        rowIndex: 1,
        userText: "Is INV-1 paid yet?",
        assistantText: "Not yet: it is 12 days overdue.",
      },
      { id: "m4", rowIndex: 4, userText: "Draft it.", assistantText: null },
      { id: "m5", rowIndex: 5, userText: "And copy Meera.", assistantText: "Done." },
    ]);
  });

  it("never previews a teammate's comment or a progress update as the reply", () => {
    expect(
      previews([
        row("m1", true, "Chase Orbit Dental."),
        row("m2", false, "I spoke to them yesterday.", { author: teammate }),
        row("m3", false, "Looking up the invoice…", { progress: true }),
        row("m4", false, "Sent the reminder for INV-4."),
        row("m5", true, "Thanks."),
        row("m6", false, "Nice one.", { author: teammate }),
      ]),
    ).toEqual([
      ["Chase Orbit Dental.", "Sent the reminder for INV-4."],
      ["Thanks.", null],
    ]);
  });

  it("puts a reply on the message it names, not on a later one it follows", () => {
    expect(
      previews([
        row("m1", true, "What is Harbourline owed?"),
        row("m2", true, "And who chases it?"),
        row("m3", false, "Meera chases it.", { replyTo: "m2" as AvalonMessage["replyTo"] }),
        row("m4", false, "Harbourline owes ₹42,000.", {
          replyTo: "m1" as AvalonMessage["replyTo"],
        }),
      ]),
    ).toEqual([
      ["What is Harbourline owed?", "Harbourline owes ₹42,000."],
      ["And who chases it?", "Meera chases it."],
    ]);
  });

  it("names a message of files only by its files, and skips a deleted one", () => {
    const files = row("m1", true, "", {
      attachments: [
        {
          type: "file",
          id: "f1",
          name: "clinic-brief.pdf",
          mimeType: "application/pdf",
          sizeBytes: 1,
        },
      ],
    });
    expect(avalonRailItems([files, row("m2", true, "gone", { status: "deleted" })])).toEqual([
      { id: "m1", rowIndex: 0, userText: "clinic-brief.pdf", assistantText: null },
    ]);
  });

  it("has no marks in a chat where the reader said nothing", () => {
    expect(avalonRailItems([row("m1", false, "Good morning.")])).toEqual([]);
  });
});
