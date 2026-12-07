import type { KinMessage } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinRailItems } from "./kinChatRail.ts";
import type { KinChatRow } from "./kinChatScreen.ts";

// Invented Ambermill words only.
const row = (key: string, own: boolean, body: string, extra: Partial<KinMessage> = {}) =>
  ({
    type: "message",
    key,
    own,
    message: { body, status: "posted", ...extra } as KinMessage,
  }) as KinChatRow;
const other = (key: string) => ({ type: "day", key }) as unknown as KinChatRow;

describe("kinRailItems", () => {
  it("marks each of the reader's messages with the reply that followed it", () => {
    const items = kinRailItems([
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
    expect(kinRailItems([files, row("m2", true, "gone", { status: "deleted" })])).toEqual([
      { id: "m1", rowIndex: 0, userText: "clinic-brief.pdf", assistantText: null },
    ]);
  });

  it("has no marks in a chat where the reader said nothing", () => {
    expect(kinRailItems([row("m1", false, "Good morning.")])).toEqual([]);
  });
});
