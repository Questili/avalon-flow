import type { KinOrgId } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Every place outside a chat that names a stored file by its attachment id. A file a chat clear
 * deletes is one none of these name: a bill's photo, a statement, a doc's image or page, a
 * picture, a Files restore copy, a comment's file, a person's picture or the company logo.
 */
export const KEPT_FILE_HOLDERS = [
  { table: "kin_doc_files", column: "attachment_id" },
  { table: "kin_doc_versions", column: "file_attachment_id" },
  { table: "kin_bill_reads", column: "attachment_id" },
  { table: "kin_bank_statements", column: "attachment_id" },
  { table: "kin_picture_images", column: "attachment_id" },
  { table: "kin_file_copies", column: "attachment_id" },
  { table: "kin_record_comment_files", column: "attachment_id" },
  { table: "kin_people", column: "avatar_attachment_id" },
  { table: "kin_company_profile", column: "json_extract(profile_json, '$.logo.attachmentId')" },
] as const;

/** Whether the attachment id in `column` is named by a holder of `orgId`. */
export const keptFileSql = (sql: SqlClient.SqlClient, orgId: KinOrgId, column: string) =>
  sql.or(
    KEPT_FILE_HOLDERS.map(
      (holder) =>
        sql`${sql.literal(column)} IN (SELECT ${sql.literal(holder.column)} FROM ${sql.literal(holder.table)}
          WHERE org_id = ${orgId} AND ${sql.literal(holder.column)} IS NOT NULL)`,
    ),
  );

/** Said on a send that was waiting on its Confirm in a chat that was cleared. */
export const CLEARED_ASK_REASON = "Its chat was cleared before anyone confirmed it.";

/**
 * Nullable columns outside a chat's own rows that name one of its cards. A clear empties them:
 * the row stays as the record of what happened, without the card it was shown on.
 */
export const CARD_POINTERS = [
  { table: "kin_connection_asks", column: "widget_id" },
  { table: "kin_bank_statements", column: "review_widget_id" },
  { table: "kin_bank_statements", column: "password_widget_id" },
  { table: "kin_bill_senders", column: "widget_id" },
  { table: "kin_list_proposals", column: "widget_id" },
  { table: "kin_receipt_proposals", column: "widget_id" },
  { table: "kin_profile_changes", column: "widget_id" },
  { table: "kin_pr_review_posts", column: "widget_id" },
  { table: "kin_social_posts", column: "card_id" },
  { table: "kin_worker_attempts", column: "ready_card_id" },
  { table: "kin_questions", column: "widget_id" },
  { table: "kin_questions", column: "raise_widget_id" },
] as const;

/** Nullable columns outside a chat's own rows that name one of its messages; a clear empties them. */
export const MESSAGE_POINTERS = [
  { table: "kin_records", column: "source_message_id" },
  { table: "kin_doc_versions", column: "answered_message_id" },
  { table: "kin_doc_jobs", column: "answered_message_id" },
  { table: "kin_key_pushes", column: "message_id" },
  { table: "kin_questions", column: "message_id" },
] as const;
