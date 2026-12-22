import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Each item's folders from the top down, as JSON ids, kept by the database on every insert and
 * every change of parent: who may open a doc is decided in the queries that read it, and a walk up
 * the tree there is more than SQLite plans in a statement that big. Nothing reads the column alone.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [column] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_files') WHERE name = 'chain_json'`;
  if (column === undefined) yield* sql`ALTER TABLE avalon_files ADD COLUMN chain_json TEXT`;
  yield* sql`WITH RECURSIVE down(org_id, file_id, chain, depth) AS (
      SELECT org_id, file_id, '[]', 0 FROM avalon_files WHERE parent_id IS NULL
      UNION ALL SELECT k.org_id, k.file_id, json_insert(down.chain, '$[#]', down.file_id),
        down.depth + 1
      FROM avalon_files k JOIN down ON k.org_id = down.org_id AND k.parent_id = down.file_id
      WHERE down.depth < 64
    )
    UPDATE avalon_files SET chain_json = (SELECT down.chain FROM down
      WHERE down.org_id = avalon_files.org_id AND down.file_id = avalon_files.file_id)`;
  // The new row's parent already holds its own chain: the parent's, then the parent.
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_files_chain_made AFTER INSERT ON avalon_files BEGIN
    UPDATE avalon_files SET chain_json = CASE WHEN NEW.parent_id IS NULL THEN '[]'
        ELSE (SELECT json_insert(p.chain_json, '$[#]', p.file_id) FROM avalon_files p
          WHERE p.org_id = NEW.org_id AND p.file_id = NEW.parent_id) END
      WHERE org_id = NEW.org_id AND file_id = NEW.file_id;
  END`;
  // Moved: its own chain anew, then each row below it keeps what was under it, after the new one.
  // A parent with no chain (missing, or never written) leaves none below it: no chain opens nothing.
  yield* sql`DROP TRIGGER IF EXISTS avalon_files_chain_moved`;
  yield* sql`CREATE TRIGGER avalon_files_chain_moved AFTER UPDATE OF parent_id ON avalon_files
    WHEN NEW.parent_id IS NOT OLD.parent_id BEGIN
    UPDATE avalon_files SET chain_json = CASE WHEN NEW.parent_id IS NULL THEN '[]'
        ELSE (SELECT json_insert(p.chain_json, '$[#]', p.file_id) FROM avalon_files p
          WHERE p.org_id = NEW.org_id AND p.file_id = NEW.parent_id) END
      WHERE org_id = NEW.org_id AND file_id = NEW.file_id;
    UPDATE avalon_files SET chain_json = CASE WHEN (SELECT m.chain_json FROM avalon_files m
          WHERE m.org_id = NEW.org_id AND m.file_id = NEW.file_id) IS NULL THEN NULL
        ELSE (SELECT json_group_array(id ORDER BY part, at) FROM (
          SELECT j.value AS id, 0 AS part, j.key AS at FROM avalon_files m, json_each(m.chain_json) j
            WHERE m.org_id = NEW.org_id AND m.file_id = NEW.file_id
          UNION ALL SELECT NEW.file_id, 1, 0
          UNION ALL SELECT d.value, 2, d.key FROM json_each(avalon_files.chain_json) d
            WHERE d.key > (SELECT x.key FROM json_each(avalon_files.chain_json) x
              WHERE x.value = NEW.file_id))) END
      WHERE NEW.kind = 'folder' AND org_id = NEW.org_id AND file_id <> NEW.file_id
        AND EXISTS (SELECT 1 FROM json_each(avalon_files.chain_json) e WHERE e.value = NEW.file_id);
  END`;
  // Deleted in Docs before Files held every doc: Docs kept those for good, so Trash keeps them
  // until a person deletes them or brings them back (`files/upkeep.ts` `syncDoc`).
  // Only on the day of the move: a second run must not keep docs deleted since, or purged.
  const [made] =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_files_trash_kept'`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_files_trash_kept (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    record_id TEXT NOT NULL,
    PRIMARY KEY (org_id, record_id)
  )`;
  if (made === undefined)
    yield* sql`INSERT OR IGNORE INTO avalon_files_trash_kept (org_id, record_id)
      SELECT org_id, record_id FROM avalon_records WHERE register_id = 'docs' AND state = 'dropped'`;
  // A doc mirrored before the mark travelled with its bytes takes the mark its version carries.
  yield* sql`UPDATE avalon_files SET untrusted = 1 WHERE record_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM avalon_doc_versions v WHERE v.org_id = avalon_files.org_id
      AND v.record_id = avalon_files.record_id AND v.version = avalon_files.doc_version
      AND v.outside_source IS NOT NULL)`;
  yield* sql`INSERT INTO avalon_event_outside (org_id, event_id, outside_from)
    SELECT f.org_id, 'file-outside:' || f.file_id, v.outside_source FROM avalon_files f
    JOIN avalon_doc_versions v ON v.org_id = f.org_id AND v.record_id = f.record_id
      AND v.version = f.doc_version
    WHERE v.outside_source IS NOT NULL
    ON CONFLICT (org_id, event_id) DO NOTHING`;
  // Who below the owner level could open the file when each version was written: only they, and
  // the owner level, see that version or bring it back, however sight widens later. A line
  // written before this is the owner level's (NULL).
  const [readers] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_file_changes') WHERE name = 'readers_json'`;
  if (readers === undefined)
    yield* sql`ALTER TABLE avalon_file_changes ADD COLUMN readers_json TEXT`;
  // A version that brought an earlier one back (`AvalonFiles.bringBack`) says so in Versions.
  const [back] =
    yield* sql`SELECT 1 FROM pragma_table_info('avalon_file_changes') WHERE name = 'brought_back'`;
  if (back === undefined)
    yield* sql`ALTER TABLE avalon_file_changes ADD COLUMN brought_back INTEGER`;
  // Under Money, Avalon's own mark is `owners_only` alone, which Money opens; an "owners only"
  // audience is a person's, and shuts everyone out. What Avalon made there with both loses the
  // audience; mail and found keep theirs, and so does a label a person set.
  yield* sql`UPDATE avalon_files SET audience = NULL
    WHERE owners_only = 1 AND audience = 'owners'
      AND (role IS NULL OR role NOT IN ('mail', 'found'))
      AND EXISTS (SELECT 1 FROM avalon_files m WHERE m.org_id = avalon_files.org_id AND m.role = 'money'
        AND (m.file_id = avalon_files.file_id
          OR m.file_id IN (SELECT value FROM json_each(avalon_files.chain_json))))
      AND NOT EXISTS (SELECT 1 FROM avalon_files x WHERE x.org_id = avalon_files.org_id
        AND x.role IN ('mail', 'found')
        AND x.file_id IN (SELECT value FROM json_each(avalon_files.chain_json)))
      AND NOT EXISTS (SELECT 1 FROM avalon_file_changes c WHERE c.org_id = avalon_files.org_id
        AND c.file_id = avalon_files.file_id AND c.op = 'label' AND c.actor_kind <> 'system')`;
  // A task's folder follows the task now; Avalon's own owners-only mark on a labelled task's folder
  // kept out the very person who labelled it. A label a person set stays.
  yield* sql`UPDATE avalon_files SET audience = NULL
    WHERE role LIKE 'task:%' AND audience = 'owners' AND NOT EXISTS (SELECT 1 FROM avalon_file_changes c
      WHERE c.org_id = avalon_files.org_id AND c.file_id = avalon_files.file_id AND c.op = 'label'
        AND c.actor_kind <> 'system')`;
  // The backfill stops 64 folders down, and reaches nothing cut off from the top: such rows keep
  // no chain and open to nobody below the owner level. Said once, so the host's log shows it.
  const [unchained] = yield* sql<{ readonly rows: number }>`SELECT COUNT(*) AS rows
    FROM avalon_files WHERE chain_json IS NULL`;
  if (unchained !== undefined && unchained.rows > 0)
    yield* Effect.logWarning(
      `Avalon files: ${unchained.rows} left without folders above them, so only the owner level opens them`,
    );
});
