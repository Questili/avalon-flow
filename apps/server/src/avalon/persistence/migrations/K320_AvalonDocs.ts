import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";

const DOC_COLUMNS = `org_id, record_id, key, title, state, owner_kind, owner_id, party_id,
  project_id, category, sensitive, team_shared, confirmed, notes, fields_json, rev,
  source_chat_id, source_message_id, created_by_kind, created_by_id, assigned_by_person_id,
  assigned_by_agent_id, assigned_at, marked_by_person_id, asked_by_person_id, title_by,
  notes_by, request_hash, outside_cleared_seq, scope_id, origin_key, created_at, updated_at,
  closed_at`;

const VERSION_COLUMNS = `org_id, record_id, version, body_kind, body, file_json, title, kind,
  summary, operations_json, base_version, restored_from, actor_kind, actor_id, via, wakeup_id,
  chat_id, answered_message_id, answered_author_kind, answered_author_id, audience, worker_id,
  origin_key, created_at, file_attachment_id, outside_source`;

const LINK_COLUMNS = `org_id, record_id, kind, target, relation, chat_id, label, created_at`;

const CHANGE_COLUMNS = `seq, org_id, record_id, rev, at, actor_kind, actor_id, via, kind,
  fields_json, wakeup_id, chat_id, asked_by_person_id, coding_agent_key`;

const COMMENT_COLUMNS = `org_id, comment_id, record_id, seq, author_kind, author_id,
  asked_by_person_id, body, files_json, request_hash, created_at, removed_at, removed_by_kind,
  removed_by_id, coding_agent_key, outside_source`;

const COMMENT_FILE_COLUMNS = `org_id, attachment_id, comment_id`;

const LOOK_COLUMNS = `org_id, person_id, record_id, looked_at`;

const DOC_KIND_WORDS_SQL = `CASE d.category
  WHEN 'prd' THEN 'prd prds'
  WHEN 'proposal' THEN 'proposal proposals'
  WHEN 'quote' THEN 'quote quotes'
  WHEN 'spec' THEN 'spec specs'
  WHEN 'notes' THEN 'notes'
  WHEN 'report' THEN 'report reports'
  WHEN 'playbook' THEN 'playbook playbooks'
  WHEN 'policy' THEN 'policy policies'
  ELSE '' END`;

const failMismatch = (message: string) =>
  Effect.fail(new Migrator.MigrationError({ kind: "BadState", message }));

const assertEqualSet = Effect.fn("K320_AvalonDocs.assertEqualSet")(function* (
  sql: SqlClient.SqlClient,
  label: string,
  leftQuery: string,
  rightQuery: string,
) {
  const [counts] = yield* sql<{ leftCount: number; rightCount: number }>`SELECT
    (SELECT COUNT(*) FROM (${sql.literal(leftQuery)})) AS "leftCount",
    (SELECT COUNT(*) FROM (${sql.literal(rightQuery)})) AS "rightCount"`;
  if (counts === undefined || counts.leftCount !== counts.rightCount)
    return yield* failMismatch(
      `K320_AvalonDocs verification failed for ${label}: count mismatch (${counts?.leftCount ?? -1} vs ${counts?.rightCount ?? -1}).`,
    );
  const [leftDiff] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM (
    ${sql.literal(leftQuery)} EXCEPT ${sql.literal(rightQuery)}
  )`;
  const [rightDiff] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM (
    ${sql.literal(rightQuery)} EXCEPT ${sql.literal(leftQuery)}
  )`;
  if ((leftDiff?.n ?? 0) > 0 || (rightDiff?.n ?? 0) > 0)
    return yield* failMismatch(
      `K320_AvalonDocs verification failed for ${label}: row content mismatch (left-only=${leftDiff?.n ?? 0}, right-only=${rightDiff?.n ?? 0}).`,
    );
});

/**
 * Proves inside the migration transaction that every doc, link, change, comment, comment file,
 * look, sequence, and search row in `avalon_docs` / `avalon_doc_*` matches the legacy `avalon_records`
 * (`register_id = 'docs'`) data before the legacy doc rows are removed.
 */
export const verifyAvalonDocsMigration = Effect.fn("K320_AvalonDocs.verify")(function* (
  sql: SqlClient.SqlClient,
) {
  const [state] = yield* sql<{ legacyCount: number; docCount: number }>`SELECT
    (SELECT COUNT(*) FROM avalon_records WHERE register_id = 'docs') AS "legacyCount",
    (SELECT COUNT(*) FROM avalon_docs) AS "docCount"`;
  // On a second run after legacy doc rows were already cleared, skip legacy-vs-new equality.
  if ((state?.legacyCount ?? 0) > 0 || (state?.docCount ?? 0) === 0) {
    yield* assertEqualSet(
      sql,
      "avalon_docs",
      `SELECT ${DOC_COLUMNS} FROM avalon_records WHERE register_id = 'docs'`,
      `SELECT ${DOC_COLUMNS} FROM avalon_docs`,
    );
    yield* assertEqualSet(
      sql,
      "avalon_doc_links",
      `SELECT ${LINK_COLUMNS} FROM avalon_record_links l
        WHERE EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = l.org_id
          AND r.record_id = l.record_id AND r.register_id = 'docs')`,
      `SELECT ${LINK_COLUMNS} FROM avalon_doc_links`,
    );
    yield* assertEqualSet(
      sql,
      "avalon_doc_changes",
      `SELECT ${CHANGE_COLUMNS} FROM avalon_record_changes c
        WHERE EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = c.org_id
          AND r.record_id = c.record_id AND r.register_id = 'docs')`,
      `SELECT ${CHANGE_COLUMNS} FROM avalon_doc_changes`,
    );
    yield* assertEqualSet(
      sql,
      "avalon_doc_comments",
      `SELECT ${COMMENT_COLUMNS} FROM avalon_record_comments c
        WHERE EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = c.org_id
          AND r.record_id = c.record_id AND r.register_id = 'docs')`,
      `SELECT ${COMMENT_COLUMNS} FROM avalon_doc_comments`,
    );
    yield* assertEqualSet(
      sql,
      "avalon_doc_comment_files",
      `SELECT ${COMMENT_FILE_COLUMNS} FROM avalon_record_comment_files f
        WHERE EXISTS (SELECT 1 FROM avalon_record_comments c
          JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
          WHERE c.org_id = f.org_id AND c.comment_id = f.comment_id AND r.register_id = 'docs')`,
      `SELECT ${COMMENT_FILE_COLUMNS} FROM avalon_doc_comment_files`,
    );
    yield* assertEqualSet(
      sql,
      "avalon_doc_looks",
      `SELECT ${LOOK_COLUMNS} FROM avalon_looks l
        WHERE EXISTS (SELECT 1 FROM avalon_records r WHERE r.org_id = l.org_id
          AND r.record_id = l.record_id AND r.register_id = 'docs')`,
      `SELECT ${LOOK_COLUMNS} FROM avalon_doc_looks`,
    );
  }
  const [seqGap] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM (
    SELECT org_id, next_number FROM avalon_registers WHERE register_id = 'docs'
  ) reg
  LEFT JOIN avalon_doc_sequences seq ON seq.org_id = reg.org_id
  WHERE seq.org_id IS NULL OR seq.next_number < reg.next_number`;
  if ((seqGap?.n ?? 0) > 0)
    return yield* failMismatch(
      `K320_AvalonDocs verification failed for avalon_doc_sequences: ${seqGap?.n ?? 0} org(s) missing or behind.`,
    );
  const [keyGap] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM (
    SELECT org_id, MAX(CASE WHEN key GLOB 'D-[0-9]*' THEN CAST(substr(key, 3) AS INTEGER) ELSE 0 END) AS max_num
    FROM avalon_docs GROUP BY org_id
  ) d
  LEFT JOIN avalon_doc_sequences seq ON seq.org_id = d.org_id
  WHERE seq.org_id IS NULL OR seq.next_number <= d.max_num`;
  if ((keyGap?.n ?? 0) > 0)
    return yield* failMismatch(
      `K320_AvalonDocs verification failed for avalon_doc_sequences max key: ${keyGap?.n ?? 0} org(s) behind max doc key.`,
    );
  const hasFts =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_doc_search'`;
  if (hasFts.length > 0) {
    const [searchCounts] = yield* sql<{ docs: number; rows: number; fts: number }>`SELECT
      (SELECT COUNT(*) FROM avalon_docs) AS docs,
      (SELECT COUNT(*) FROM avalon_doc_search_rows) AS rows,
      (SELECT COUNT(*) FROM avalon_doc_search) AS fts`;
    if (
      searchCounts === undefined ||
      searchCounts.docs !== searchCounts.rows ||
      searchCounts.docs !== searchCounts.fts
    )
      return yield* failMismatch(
        `K320_AvalonDocs verification failed for avalon_doc_search: docs=${searchCounts?.docs ?? -1}, rows=${searchCounts?.rows ?? -1}, fts=${searchCounts?.fts ?? -1}.`,
      );
  }
});

/**
 * Moves Files' docs out of `avalon_records` into `avalon_docs` and `avalon_doc_*` (versions FK rebuilt,
 * links, changes, comments, looks, sequences, search), proves exact equality in-tx, then cleans up.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_docs (
    org_id TEXT NOT NULL REFERENCES avalon_orgs(org_id),
    record_id TEXT NOT NULL,
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'open'
      CHECK (state IN ('open', 'doing', 'waiting', 'done', 'dropped')),
    owner_kind TEXT NOT NULL CHECK (owner_kind IN ('person', 'agent')),
    owner_id TEXT NOT NULL,
    party_id TEXT,
    project_id TEXT,
    category TEXT,
    sensitive INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
    team_shared INTEGER NOT NULL DEFAULT 0 CHECK (team_shared IN (0, 1)),
    confirmed INTEGER NOT NULL DEFAULT 1 CHECK (confirmed IN (0, 1)),
    notes TEXT NOT NULL DEFAULT '',
    fields_json TEXT NOT NULL DEFAULT '{}',
    rev INTEGER NOT NULL DEFAULT 1 CHECK (rev >= 1),
    source_chat_id TEXT,
    source_message_id TEXT,
    created_by_kind TEXT NOT NULL CHECK (created_by_kind IN ('person', 'agent', 'system')),
    created_by_id TEXT,
    assigned_by_person_id TEXT REFERENCES avalon_people(person_id),
    assigned_by_agent_id TEXT,
    assigned_at INTEGER,
    marked_by_person_id TEXT,
    asked_by_person_id TEXT,
    title_by TEXT,
    notes_by TEXT,
    request_hash TEXT,
    outside_cleared_seq INTEGER,
    scope_id TEXT,
    origin_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    PRIMARY KEY (org_id, record_id),
    UNIQUE (org_id, key),
    UNIQUE (org_id, origin_key)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_updated
    ON avalon_docs (org_id, updated_at DESC, key)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_party ON avalon_docs (org_id, party_id)
    WHERE party_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_project ON avalon_docs (org_id, project_id)
    WHERE project_id IS NOT NULL`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_scope ON avalon_docs (org_id, scope_id)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_title ON avalon_docs (org_id, lower(title))`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_docs_state ON avalon_docs (org_id, state)`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_sequences (
    org_id TEXT NOT NULL PRIMARY KEY REFERENCES avalon_orgs(org_id),
    next_number INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1)
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_links (
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    kind TEXT NOT NULL
      CHECK (kind IN ('message', 'worker', 'pull_request', 'record', 'memory', 'url')),
    target TEXT NOT NULL,
    relation TEXT NOT NULL
      CHECK (relation IN ('source', 'attempt', 'evidence', 'relates', 'blocks', 'parent')),
    chat_id TEXT,
    label TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, record_id, kind, target),
    FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_doc_links_target
    ON avalon_doc_links (org_id, kind, target)`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    at INTEGER NOT NULL,
    actor_kind TEXT NOT NULL CHECK (actor_kind IN ('person', 'agent', 'system')),
    actor_id TEXT,
    via TEXT NOT NULL CHECK (via IN ('lead', 'owner', 'worker', 'github', 'import')),
    kind TEXT NOT NULL CHECK (kind IN ('created', 'updated', 'linked')),
    fields_json TEXT NOT NULL,
    wakeup_id TEXT,
    chat_id TEXT,
    asked_by_person_id TEXT,
    coding_agent_key TEXT,
    FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
  )`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_doc_changes_record
    ON avalon_doc_changes (org_id, record_id, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_doc_changes_org
    ON avalon_doc_changes (org_id, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_doc_changes_wakeup
    ON avalon_doc_changes (org_id, wakeup_id) WHERE wakeup_id IS NOT NULL`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_comments (
    org_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK (seq > 0),
    author_kind TEXT NOT NULL CHECK (author_kind IN ('person', 'agent')),
    author_id TEXT NOT NULL,
    asked_by_person_id TEXT,
    body TEXT NOT NULL,
    files_json TEXT NOT NULL DEFAULT '[]',
    request_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    removed_at INTEGER,
    removed_by_kind TEXT CHECK (removed_by_kind IN ('person', 'agent')),
    removed_by_id TEXT,
    coding_agent_key TEXT,
    outside_source TEXT,
    PRIMARY KEY (org_id, comment_id),
    UNIQUE (org_id, record_id, seq),
    FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_comment_files (
    org_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    PRIMARY KEY (org_id, attachment_id),
    FOREIGN KEY (org_id, comment_id) REFERENCES avalon_doc_comments(org_id, comment_id)
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_looks (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    looked_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, record_id),
    FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
  )`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_doc_search_rows (
    id INTEGER PRIMARY KEY,
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    UNIQUE (org_id, record_id),
    FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
  )`;

  const existingSearch = yield* sql`SELECT 1 FROM sqlite_master WHERE name = 'avalon_doc_search'`;
  if (existingSearch.length === 0) {
    yield* sql`CREATE VIRTUAL TABLE avalon_doc_search USING fts5(
      title, body, kind, tokenize = 'unicode61 remove_diacritics 2')`.pipe(
      Effect.catchIf(
        (cause) =>
          Predicate.hasProperty(cause.reason.cause, "errcode") && cause.reason.cause.errcode === 1,
        (cause) =>
          Effect.logWarning("Avalon doc search index unavailable; search will scan.", cause),
      ),
    );
  }

  // 1. Copy every doc row from avalon_records into avalon_docs.
  yield* sql`INSERT INTO avalon_docs (${sql.literal(DOC_COLUMNS)})
    SELECT ${sql.literal(DOC_COLUMNS)} FROM avalon_records WHERE register_id = 'docs'
    ON CONFLICT DO NOTHING`;

  // 2. Seed per-org doc numbering sequences from avalon_registers and existing keys.
  yield* sql`INSERT INTO avalon_doc_sequences (org_id, next_number)
    SELECT org_id, MAX(n) FROM (
      SELECT org_id, next_number AS n FROM avalon_registers WHERE register_id = 'docs'
      UNION ALL
      SELECT org_id,
        MAX(CASE WHEN key GLOB 'D-[0-9]*' THEN CAST(substr(key, 3) AS INTEGER) ELSE 0 END) + 1 AS n
      FROM avalon_docs GROUP BY org_id
    ) GROUP BY org_id
    ON CONFLICT (org_id) DO UPDATE SET next_number = MAX(avalon_doc_sequences.next_number, excluded.next_number)`;

  // 3. Rebuild avalon_doc_versions if its FK still points to avalon_records instead of avalon_docs.
  const [versionsTable] = yield* sql<{ sql: string | null }>`SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'avalon_doc_versions'`;
  if (versionsTable?.sql?.includes("avalon_records") === true) {
    yield* sql`CREATE TABLE avalon_doc_versions_v2 (
      org_id TEXT NOT NULL,
      record_id TEXT NOT NULL,
      version INTEGER NOT NULL CHECK (version >= 1),
      body_kind TEXT NOT NULL DEFAULT 'markdown' CHECK (body_kind IN ('markdown', 'file')),
      body TEXT NOT NULL DEFAULT '',
      file_json TEXT,
      title TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('created', 'edited', 'rewritten', 'restored')),
      summary TEXT NOT NULL,
      operations_json TEXT NOT NULL,
      base_version INTEGER,
      restored_from INTEGER,
      actor_kind TEXT NOT NULL CHECK (actor_kind IN ('person', 'agent', 'system')),
      actor_id TEXT,
      via TEXT NOT NULL,
      wakeup_id TEXT,
      chat_id TEXT,
      answered_message_id TEXT,
      answered_author_kind TEXT CHECK (answered_author_kind IN ('person', 'agent')),
      answered_author_id TEXT,
      audience TEXT CHECK (audience IN ('owner_only', 'shared')),
      worker_id TEXT,
      origin_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      file_attachment_id TEXT,
      outside_source TEXT,
      PRIMARY KEY (org_id, record_id, version),
      UNIQUE (org_id, origin_key),
      FOREIGN KEY (org_id, record_id) REFERENCES avalon_docs(org_id, record_id)
    )`;
    yield* sql`INSERT INTO avalon_doc_versions_v2 (${sql.literal(VERSION_COLUMNS)})
      SELECT ${sql.literal(VERSION_COLUMNS)} FROM avalon_doc_versions`;
    yield* assertEqualSet(
      sql,
      "avalon_doc_versions",
      `SELECT ${VERSION_COLUMNS} FROM avalon_doc_versions`,
      `SELECT ${VERSION_COLUMNS} FROM avalon_doc_versions_v2`,
    );
    yield* sql`DROP TABLE avalon_doc_versions`;
    yield* sql`ALTER TABLE avalon_doc_versions_v2 RENAME TO avalon_doc_versions`;
    yield* sql`CREATE INDEX IF NOT EXISTS idx_avalon_doc_versions_file
      ON avalon_doc_versions (file_attachment_id) WHERE file_attachment_id IS NOT NULL`;
  }

  // 4. Copy doc links, change history, comments, comment files, and looks.
  yield* sql`INSERT INTO avalon_doc_links (${sql.literal(LINK_COLUMNS)})
    SELECT ${sql.literal(LINK_COLUMNS)} FROM avalon_record_links l
    WHERE EXISTS (SELECT 1 FROM avalon_docs d WHERE d.org_id = l.org_id AND d.record_id = l.record_id)
    ON CONFLICT DO NOTHING`;

  yield* sql`INSERT INTO avalon_doc_changes (${sql.literal(CHANGE_COLUMNS)})
    SELECT ${sql.literal(CHANGE_COLUMNS)} FROM avalon_record_changes c
    WHERE EXISTS (SELECT 1 FROM avalon_docs d WHERE d.org_id = c.org_id AND d.record_id = c.record_id)
    ON CONFLICT DO NOTHING`;

  yield* sql`INSERT INTO avalon_doc_comments (${sql.literal(COMMENT_COLUMNS)})
    SELECT ${sql.literal(COMMENT_COLUMNS)} FROM avalon_record_comments c
    WHERE EXISTS (SELECT 1 FROM avalon_docs d WHERE d.org_id = c.org_id AND d.record_id = c.record_id)
    ON CONFLICT DO NOTHING`;

  yield* sql`INSERT INTO avalon_doc_comment_files (${sql.literal(COMMENT_FILE_COLUMNS)})
    SELECT ${sql.literal(COMMENT_FILE_COLUMNS)} FROM avalon_record_comment_files f
    WHERE EXISTS (SELECT 1 FROM avalon_doc_comments c WHERE c.org_id = f.org_id AND c.comment_id = f.comment_id)
    ON CONFLICT DO NOTHING`;

  yield* sql`INSERT INTO avalon_doc_looks (${sql.literal(LOOK_COLUMNS)})
    SELECT ${sql.literal(LOOK_COLUMNS)} FROM avalon_looks l
    WHERE EXISTS (SELECT 1 FROM avalon_docs d WHERE d.org_id = l.org_id AND d.record_id = l.record_id)
    ON CONFLICT DO NOTHING`;

  // 5. Populate avalon_doc_search for every migrated doc.
  const hasDocFts =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_doc_search'`;
  if (hasDocFts.length > 0) {
    yield* sql`DELETE FROM avalon_doc_search`;
    yield* sql`INSERT INTO avalon_doc_search_rows (org_id, record_id)
      SELECT org_id, record_id FROM avalon_docs ORDER BY org_id, record_id
      ON CONFLICT DO NOTHING`;
    yield* sql`INSERT INTO avalon_doc_search (rowid, title, body, kind)
      SELECT m.id, d.title,
        COALESCE((SELECT v.body FROM avalon_doc_versions v
          WHERE v.org_id = d.org_id AND v.record_id = d.record_id
          ORDER BY v.version DESC LIMIT 1), ''),
        ${sql.literal(DOC_KIND_WORDS_SQL)}
      FROM avalon_docs d
      JOIN avalon_doc_search_rows m ON m.org_id = d.org_id AND m.record_id = d.record_id`;
  }

  // 6. Prove every migrated row matches before touching legacy rows.
  yield* verifyAvalonDocsMigration(sql);

  // 7. Remove migrated doc rows from legacy record tables so docs live only in avalon_docs.
  const hasLegacyFts =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_search'`;
  if (hasLegacyFts.length > 0) {
    yield* sql`DELETE FROM avalon_search WHERE rowid IN (
      SELECT s.id FROM avalon_search_rows s
      JOIN avalon_records r ON r.org_id = s.org_id AND r.record_id = s.record_id
      WHERE r.register_id = 'docs'
    )`;
  }
  yield* sql`DELETE FROM avalon_search_rows WHERE EXISTS (
    SELECT 1 FROM avalon_records r WHERE r.org_id = avalon_search_rows.org_id
      AND r.record_id = avalon_search_rows.record_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_looks WHERE EXISTS (
    SELECT 1 FROM avalon_records r WHERE r.org_id = avalon_looks.org_id
      AND r.record_id = avalon_looks.record_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_record_comment_files WHERE EXISTS (
    SELECT 1 FROM avalon_record_comments c
    JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    WHERE c.org_id = avalon_record_comment_files.org_id
      AND c.comment_id = avalon_record_comment_files.comment_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_record_comments WHERE EXISTS (
    SELECT 1 FROM avalon_records r WHERE r.org_id = avalon_record_comments.org_id
      AND r.record_id = avalon_record_comments.record_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_record_changes WHERE EXISTS (
    SELECT 1 FROM avalon_records r WHERE r.org_id = avalon_record_changes.org_id
      AND r.record_id = avalon_record_changes.record_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_record_links WHERE EXISTS (
    SELECT 1 FROM avalon_records r WHERE r.org_id = avalon_record_links.org_id
      AND r.record_id = avalon_record_links.record_id AND r.register_id = 'docs'
  )`;
  yield* sql`DELETE FROM avalon_records WHERE register_id = 'docs'`;

  // Which record an old entry became. The move to Spaces fills it; docs follow their client and
  // project through it, so it has to be there before any move has run.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_moved (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    old_id TEXT NOT NULL,
    rid INTEGER NOT NULL,
    PRIMARY KEY (org_id, old_id),
    FOREIGN KEY (org_id, rid) REFERENCES avalon_engine_ids(org_id, rid)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_moved_rid ON avalon_engine_moved (org_id, rid)`;
});
