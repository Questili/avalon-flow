import type { KinFeedRow } from "./kinChatFeed.ts";
import type { KinChatRow } from "./kinChatScreen.ts";
import { kinMessageCopyText } from "./kinMessagePage.ts";

/** One mark on a chat's rail: a message of the reader's, and the reply that answered it. */
export interface KinRailItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
}

const words = (row: Extract<KinFeedRow, { type: "message" }>) => {
  const text = kinMessageCopyText(row.message).replace(/\s+/g, " ").trim();
  if (text !== "") return text;
  const files = row.message.attachments ?? [];
  return files.length === 0 ? null : files.map((file) => file.name).join(", ");
};

/**
 * The rail's marks: one per message the reader sent, in the feed's order, each with the start of
 * what the others said after it, up to the reader's next message. Earlier history joins the rail
 * as it loads, since the marks come from the rows on screen.
 */
export function kinRailItems(rows: ReadonlyArray<KinChatRow>): ReadonlyArray<KinRailItem> {
  const items: Array<KinRailItem> = [];
  let open: { id: string; rowIndex: number; userText: string | null; reply: string | null } | null =
    null;
  const close = () => {
    if (open !== null)
      items.push({
        id: open.id,
        rowIndex: open.rowIndex,
        userText: open.userText,
        assistantText: open.reply,
      });
  };
  rows.forEach((row, rowIndex) => {
    if (row.type !== "message" || row.message.status === "deleted") return;
    if (row.own) {
      close();
      open = { id: row.key, rowIndex, userText: words(row), reply: null };
      return;
    }
    if (open !== null && open.reply === null) open.reply = words(row);
  });
  close();
  return items;
}
