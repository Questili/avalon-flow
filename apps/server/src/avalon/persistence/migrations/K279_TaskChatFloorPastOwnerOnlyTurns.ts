import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelSql } from "../../people/AvalonAccess.ts";

/**
 * Raises `shared_from_seq` and non-owner-level members' `joined_seq` just past the last post from
 * an `owner_only` wake-up in each task chat. Owner-level readers stay unaffected; safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_chats AS c
    SET shared_from_seq = MAX(
      COALESCE(c.shared_from_seq, 1),
      (SELECT MAX(m.seq) + 1 FROM avalon_messages m
        JOIN avalon_wakeups w ON w.org_id = m.org_id
          AND (w.wakeup_id = m.posting_wakeup_id OR w.wakeup_id = m.source_wakeup_id)
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND w.audience = 'owner_only')
    )
    WHERE c.task_record_id IS NOT NULL
      AND COALESCE(c.shared_from_seq, 0) < COALESCE((
        SELECT MAX(m.seq) + 1 FROM avalon_messages m
        JOIN avalon_wakeups w ON w.org_id = m.org_id
          AND (w.wakeup_id = m.posting_wakeup_id OR w.wakeup_id = m.source_wakeup_id)
        WHERE m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND w.audience = 'owner_only'
      ), 0)`;
  yield* sql`UPDATE avalon_chat_members AS m
    SET joined_seq = (
      SELECT c.shared_from_seq FROM avalon_chats c
      WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
    )
    WHERE m.principal_kind = 'person'
      AND m.person_id IS NOT NULL
      AND NOT ${sql.literal(ownerLevelSql("m.org_id", "m.person_id"))}
      AND EXISTS (
        SELECT 1 FROM avalon_chats c
        WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
          AND c.task_record_id IS NOT NULL
          AND c.shared_from_seq IS NOT NULL
          AND COALESCE(m.joined_seq, 0) < c.shared_from_seq
          AND EXISTS (
            SELECT 1 FROM avalon_messages msg
            JOIN avalon_wakeups w ON w.org_id = msg.org_id
              AND (w.wakeup_id = msg.posting_wakeup_id OR w.wakeup_id = msg.source_wakeup_id)
            WHERE msg.org_id = c.org_id AND msg.chat_id = c.chat_id
              AND w.audience = 'owner_only'
          )
      )`;
});
