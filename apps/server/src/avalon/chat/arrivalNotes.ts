import { AvalonMessageId, type AvalonMessage } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type * as SqlClient from "effect/sql/SqlClient";

const PREFIX = STORED_ID.arrives;

export const arrivalNoteId = (key: string) => AvalonMessageId.make(`${PREFIX}${key}`);

export const isDismissedArrival = (message: AvalonMessage) =>
  message.author._tag === "system" &&
  message.status === "dismissed" &&
  message.messageId.startsWith(PREFIX);

export const dismissedArrivalSql = (sql: SqlClient.SqlClient) =>
  sql`(author_kind = 'system' AND status = 'dismissed'
    AND substr(message_id, 1, ${PREFIX.length}) = ${PREFIX})`;
