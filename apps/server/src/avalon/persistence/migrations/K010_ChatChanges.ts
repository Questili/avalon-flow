import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE avalon_chats ADD COLUMN change_seq INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE avalon_messages ADD COLUMN change_seq INTEGER NOT NULL DEFAULT 0`;
  // Old clients may have missed edits before this migration; replay existing rows once.
  yield* sql`UPDATE avalon_chats SET change_seq = last_seq + 1`;
  yield* sql`UPDATE avalon_messages SET change_seq = (SELECT change_seq FROM avalon_chats WHERE avalon_chats.org_id = avalon_messages.org_id AND avalon_chats.chat_id = avalon_messages.chat_id)`;
  yield* sql`CREATE INDEX idx_avalon_messages_changes ON avalon_messages(org_id, chat_id, change_seq, seq)`;
  yield* sql`CREATE TRIGGER avalon_message_insert_change AFTER INSERT ON avalon_messages BEGIN
    UPDATE avalon_chats SET change_seq = change_seq + 1 WHERE org_id = NEW.org_id AND chat_id = NEW.chat_id;
    UPDATE avalon_messages SET change_seq = (SELECT change_seq FROM avalon_chats WHERE org_id = NEW.org_id AND chat_id = NEW.chat_id)
      WHERE org_id = NEW.org_id AND message_id = NEW.message_id;
  END`;
  // The internal watermark update must not recursively allocate another change.
  yield* sql`CREATE TRIGGER avalon_message_update_change AFTER UPDATE ON avalon_messages
    WHEN NEW.change_seq = OLD.change_seq BEGIN
    UPDATE avalon_chats SET change_seq = change_seq + 1 WHERE org_id = NEW.org_id AND chat_id = NEW.chat_id;
    UPDATE avalon_messages SET change_seq = (SELECT change_seq FROM avalon_chats WHERE org_id = NEW.org_id AND chat_id = NEW.chat_id)
      WHERE org_id = NEW.org_id AND message_id = NEW.message_id;
  END`;
  for (const event of ["INSERT", "UPDATE", "DELETE"] as const) {
    const row = event === "DELETE" ? "OLD" : "NEW";
    yield* sql.unsafe(`CREATE TRIGGER avalon_widget_${event.toLowerCase()}_change AFTER ${event} ON avalon_widgets BEGIN
      UPDATE avalon_chats SET change_seq = change_seq + 1 WHERE org_id = ${row}.org_id AND chat_id = ${row}.chat_id;
      UPDATE avalon_messages SET change_seq = (SELECT change_seq FROM avalon_chats WHERE org_id = ${row}.org_id AND chat_id = ${row}.chat_id)
        WHERE org_id = ${row}.org_id AND message_id = ${row}.message_id;
    END`);
  }
});
