import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Unified storage: what names a blob in `storage/BlobStore.ts`, and scoped markdown memory kept
 * as rows over those blobs. New tables only, so nothing that exists changes, and dropping them
 * leaves every file, doc and memory where it was. Scopes are K293's `scope_id`s.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Every reason a blob is kept. The blob store is shared by the host, so garbage collection
  // keeps any sha256 some row here names, whichever company named it.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_blob_refs (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    ref_kind TEXT NOT NULL CHECK (ref_kind IN ('file', 'doc', 'attachment')),
    ref_key TEXT NOT NULL,
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    scope_id TEXT,
    bytes INTEGER NOT NULL,
    made_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, ref_kind, ref_key, sha256)
  ) WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_blob_refs_sha ON avalon_blob_refs (sha256)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_blob_refs_scope
    ON avalon_blob_refs (org_id, scope_id)`;
  // The current text of each memory slot (`MEMORY.md`, `RULES.md`, `USER.md`, a journal day).
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_memory_slots (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    scope_id TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    bytes INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, scope_id, path)
  ) WITHOUT ROWID`;
  // Every version a slot had, so an owner can read and put back what an agent changed. An
  // erase removes the rows that held the erased text, so its blob can be collected. Only the
  // kind of writer is kept: a person's id here would need its own place in what leaving clears.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_memory_slot_versions (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    scope_id TEXT NOT NULL,
    path TEXT NOT NULL,
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    previous_sha256 TEXT,
    at INTEGER NOT NULL,
    by_kind TEXT NOT NULL CHECK (by_kind IN ('person', 'agent', 'system'))
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_memory_slot_versions_slot
    ON avalon_memory_slot_versions (org_id, scope_id, path, seq)`;
  // The current text's sections, for the memory index and search, rebuilt on every write.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_memory_chunks (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id) ON DELETE CASCADE,
    scope_id TEXT NOT NULL,
    path TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    heading TEXT NOT NULL,
    text TEXT NOT NULL,
    chunk_hash TEXT NOT NULL,
    PRIMARY KEY (org_id, scope_id, path, ordinal)
  ) WITHOUT ROWID`;
});
