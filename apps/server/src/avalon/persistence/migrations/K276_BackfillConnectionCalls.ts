import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Copies pre-K268 `avalon_connection_calls` rows into `avalon_operations` so Recent use keeps its
 * history on upgrade. Safe to run twice; keeps `avalon_connection_calls` intact.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_operations (
      org_id, op_id, at, operation, mark, actor_kind, actor_id, via, target, status,
      tapped_by, private_to, args_json, result_bytes, ms, error
    )
    SELECT
      org_id,
      call_id,
      created_at,
      CASE
        WHEN status = 'offered' THEN 'connection:offer:' || tool_name
        WHEN connection_id IS NOT NULL AND tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'mail.send'
        WHEN connection_id IS NOT NULL THEN 'mcp:' || connection_id || '/' || tool_name
        ELSE 'connection:' || tool_name
      END,
      CASE
        WHEN status = 'offered' THEN 'change'
        WHEN connection_id IS NOT NULL AND tool_name IN ('mail_send', 'mail_reply', 'mail_forward')
          THEN 'sendsMail'
        WHEN mode = 'ask' THEN 'unknown'
        ELSE 'read'
      END,
      'agent',
      agent_id,
      'turn:' || wakeup_id,
      connection_id,
      CASE
        WHEN status = 'awaiting_approval' THEN 'held'
        WHEN status = 'offered' THEN 'ok'
        ELSE status
      END,
      NULL,
      private_to,
      args_json,
      COALESCE(result_bytes, result_chars),
      duration_ms,
      refused_reason
    FROM avalon_connection_calls
    WHERE true
    ON CONFLICT (org_id, op_id) DO NOTHING`;
});
