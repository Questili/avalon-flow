import type { AvalonChatMember, AvalonMessage } from "@t3tools/contracts/avalonChat";
import type * as SqlClient from "effect/sql/SqlClient";
import { dismissedArrivalSql, isDismissedArrival } from "./arrivalNotes.ts";

export const isDismissedSystemLine = (message: AvalonMessage) =>
  isDismissedArrival(message) ||
  (message.author._tag === "system" &&
    message.kind === "system" &&
    message.status === "dismissed" &&
    message.widgetId === null);

export const dismissedSystemLineSql = (sql: SqlClient.SqlClient) =>
  sql`(${dismissedArrivalSql(sql)} OR
    (author_kind = 'system' AND kind = 'system' AND status = 'dismissed' AND widget_id IS NULL))`;

/** A deleted or withdrawn message: only its tombstone metadata, never its words or payloads. */
const clearedLine = (message: AvalonMessage): AvalonMessage => {
  const {
    attachments: _attachments,
    refs: _refs,
    fileRefs: _fileRefs,
    files: _files,
    links: _links,
    embeds: _embeds,
    ui: _ui,
    turnChanges: _turnChanges,
    outsideMedia: _outsideMedia,
    ...rest
  } = message;
  return { ...rest, body: "" };
};

export function messageForViewer(
  message: AvalonMessage,
  viewer: AvalonChatMember["principal"] | undefined,
): AvalonMessage {
  if (viewer?._tag === "person" && isDismissedSystemLine(message)) {
    // A tombstone can evict a cached row, but carries none of the old line's content.
    const { orgId, chatId, messageId, seq, changeSeq, authorRole, createdAt, editedAt } = message;
    return {
      orgId,
      chatId,
      messageId,
      seq,
      changeSeq,
      authorRole,
      createdAt,
      editedAt,
      author: { _tag: "system" },
      kind: "system",
      status: "dismissed",
      body: "",
      intent: null,
      mentions: [],
      widgetId: null,
      replyTo: null,
      floorRunId: null,
      sentBy: null,
    };
  }
  if (message.withdrawn !== undefined || message.status === "deleted") {
    const { clientMessageId: _, ...line } = clearedLine(message);
    return line;
  }
  if (
    (viewer?._tag === "person" &&
      message.author._tag === "human" &&
      viewer.personId === message.author.personId) ||
    (viewer?._tag === "agent" &&
      message.author._tag === "agent" &&
      viewer.agentId === message.author.agentId)
  )
    return message;
  const { clientMessageId: _, ...visible } = message;
  return visible;
}
