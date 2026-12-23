/** Said on a send that was waiting on its Confirm in a chat that was cleared. */
export const CLEARED_ASK_REASON = "Its chat was cleared before anyone confirmed it.";

/**
 * Nullable columns outside a chat's own rows that name one of its cards. A clear empties them:
 * the row stays as the record of what happened, without the card it was shown on.
 */
export const CARD_POINTERS = [
  { table: "avalon_connection_asks", column: "widget_id" },
  { table: "avalon_bank_statements", column: "review_widget_id" },
  { table: "avalon_bank_statements", column: "password_widget_id" },
  { table: "avalon_bill_senders", column: "widget_id" },
  { table: "avalon_list_proposals", column: "widget_id" },
  { table: "avalon_receipt_proposals", column: "widget_id" },
  { table: "avalon_profile_changes", column: "widget_id" },
  { table: "avalon_pr_review_posts", column: "widget_id" },
  { table: "avalon_social_posts", column: "card_id" },
  { table: "avalon_worker_attempts", column: "ready_card_id" },
  { table: "avalon_questions", column: "widget_id" },
  { table: "avalon_questions", column: "raise_widget_id" },
] as const;

/** Nullable columns outside a chat's own rows that name one of its messages; a clear empties them. */
export const MESSAGE_POINTERS = [
  { table: "avalon_records", column: "source_message_id" },
  { table: "avalon_docs", column: "source_message_id" },
  { table: "avalon_doc_versions", column: "answered_message_id" },
  { table: "avalon_doc_jobs", column: "answered_message_id" },
  { table: "avalon_key_pushes", column: "message_id" },
  { table: "avalon_questions", column: "message_id" },
] as const;
