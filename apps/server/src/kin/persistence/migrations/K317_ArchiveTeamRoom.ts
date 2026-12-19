import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_chats SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE team_id = 'team-room' AND archived_at IS NULL`;
  yield* sql`UPDATE kin_chat_members AS m SET left_at = (
      SELECT c.archived_at FROM kin_chats c WHERE c.org_id = m.org_id AND c.chat_id = m.chat_id
    )
    WHERE m.left_at IS NULL AND m.principal_kind = 'person'
      AND EXISTS (SELECT 1 FROM kin_chats c WHERE c.org_id = m.org_id
        AND c.chat_id = m.chat_id AND c.team_id = 'team-room')
      AND NOT EXISTS (SELECT 1 FROM kin_people p WHERE p.org_id = m.org_id
        AND p.person_id = m.person_id AND p.removed_at IS NULL AND p.access IN ('owner','co_owner'))`;
});
