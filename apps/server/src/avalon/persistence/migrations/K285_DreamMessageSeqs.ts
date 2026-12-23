import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Each chat's `last_seq` when a night claimed its material, and at the night before it: messages
 * are windowed by seq, since a wall clock that steps back can stamp a later message before a
 * claim. Nights from before it have none and fall back to `created_at`. Safe to run twice.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = new Set(
    (yield* sql<{ name: string }>`PRAGMA table_info(avalon_dream_runs)`).map(({ name }) => name),
  );
  if (!columns.has("material_from_seqs"))
    yield* sql`ALTER TABLE avalon_dream_runs ADD COLUMN material_from_seqs TEXT`;
  if (!columns.has("material_until_seqs"))
    yield* sql`ALTER TABLE avalon_dream_runs ADD COLUMN material_until_seqs TEXT`;
});
