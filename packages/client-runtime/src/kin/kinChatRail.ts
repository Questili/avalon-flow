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

/** T3's rail draws from two marks; a chat with one message of the reader's shows none. */
export const KIN_RAIL_MIN_ITEMS = 2;

type MessageRow = Extract<KinFeedRow, { type: "message" }>;

// An agent's final word in a turn: not a progress update, a teammate's comment or a card line.
const isAnswer = (row: MessageRow) =>
  !row.own &&
  row.message.author._tag === "agent" &&
  row.message.progress !== true &&
  row.message.kind === "text" &&
  row.message.status === "posted";

/**
 * The rail's marks: one per message the reader sent, in the feed's order. Its preview is the
 * agent reply that names it in `replyTo`, else the first agent reply after it before the reader's
 * next message that answers nothing else; a teammate's comment or a progress update never is.
 * Earlier history joins the rail as it loads, since the marks come from the rows on screen.
 */
export function kinRailItems(rows: ReadonlyArray<KinChatRow>): ReadonlyArray<KinRailItem> {
  const own: Array<{ row: MessageRow; rowIndex: number; next: number }> = [];
  const answers: Array<{ row: MessageRow; rowIndex: number }> = [];
  rows.forEach((row, rowIndex) => {
    if (row.type !== "message" || row.message.status === "deleted") return;
    if (row.own) {
      const last = own.at(-1);
      if (last !== undefined) last.next = rowIndex;
      own.push({ row, rowIndex, next: rows.length });
    } else if (isAnswer(row)) answers.push({ row, rowIndex });
  });
  const ids = new Set(own.map((one) => one.row.message.messageId));
  return own.map(({ row, rowIndex, next }) => {
    const id = row.message.messageId;
    const answer =
      answers.find((one) => one.row.message.replyTo === id) ??
      answers.find(
        (one) =>
          one.rowIndex > rowIndex &&
          one.rowIndex < next &&
          (one.row.message.replyTo === null || !ids.has(one.row.message.replyTo)),
      );
    return {
      id: row.key,
      rowIndex,
      userText: words(row),
      assistantText: answer === undefined ? null : words(answer.row),
    };
  });
}
