import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The fixed tables of the Space engine. Publishing a Space adds one `avalon_k_<number>` table for each
 * kind of record it describes. A number belongs to one company, and every row reaches its company
 * through a foreign key, so a record can't be filed under, or linked to, another company's.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // `definition` goes up at each publish and pause; it is what a check card was made against.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_companies (
    org_id TEXT NOT NULL PRIMARY KEY,
    definition INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_versions (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    space TEXT NOT NULL,
    version INTEGER NOT NULL,
    body TEXT NOT NULL,
    check_id TEXT NOT NULL,
    by_id TEXT NOT NULL,
    why TEXT,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, space, version)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_versions_kept
    BEFORE DELETE ON avalon_engine_versions
    BEGIN SELECT RAISE(ABORT, 'every published version is kept'); END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_versions_fixed
    BEFORE UPDATE ON avalon_engine_versions
    BEGIN SELECT RAISE(ABORT, 'a published version is never edited'); END`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_spaces (
    org_id TEXT NOT NULL,
    space TEXT NOT NULL,
    live INTEGER NOT NULL,
    paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
    PRIMARY KEY (org_id, space),
    FOREIGN KEY (org_id, space, live) REFERENCES avalon_engine_versions(org_id, space, version)
  ) STRICT, WITHOUT ROWID`;

  // One working draft for each Space, live or not, with its last check and the cards asked for.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_drafts (
    org_id TEXT NOT NULL,
    space TEXT NOT NULL,
    rev INTEGER NOT NULL,
    json TEXT NOT NULL,
    saved_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, space)
  ) STRICT, WITHOUT ROWID`;

  // Names people type are data here. Tables and columns are named by these numbers, never by them.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_kinds (
    kind INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    name TEXT NOT NULL,
    retired_at INTEGER,
    UNIQUE (org_id, name),
    UNIQUE (org_id, kind)
  ) STRICT`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_fields (
    org_id TEXT NOT NULL,
    kind INTEGER NOT NULL,
    field INTEGER NOT NULL,
    name TEXT NOT NULL,
    holds TEXT NOT NULL,
    type TEXT NOT NULL,
    to_kind INTEGER,
    places INTEGER NOT NULL DEFAULT 0,
    retired_at INTEGER,
    PRIMARY KEY (kind, field),
    FOREIGN KEY (org_id, kind) REFERENCES avalon_engine_kinds(org_id, kind),
    FOREIGN KEY (org_id, to_kind) REFERENCES avalon_engine_kinds(org_id, kind)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS avalon_engine_fields_live
    ON avalon_engine_fields (kind, name) WHERE retired_at IS NULL`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_counters (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    name TEXT NOT NULL,
    n INTEGER NOT NULL,
    PRIMARY KEY (org_id, name)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_counters_rise
    BEFORE UPDATE ON avalon_engine_counters WHEN NEW.n < OLD.n
    BEGIN SELECT RAISE(ABORT, 'a number is never given twice'); END`;

  // Currencies the company has records in, so an amount in several is worked out only for those.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_currencies (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    code TEXT NOT NULL,
    PRIMARY KEY (org_id, code)
  ) STRICT, WITHOUT ROWID`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_ids (
    rid INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL,
    kind INTEGER NOT NULL,
    id TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    made_by TEXT NOT NULL,
    UNIQUE (org_id, id),
    UNIQUE (org_id, rid),
    UNIQUE (rid, kind),
    FOREIGN KEY (org_id, kind) REFERENCES avalon_engine_kinds(org_id, kind)
  ) STRICT`;
  // Append-only: only the fields that changed, before and after, under their numbers. A row with no
  // record is a change to the definition itself, so one sequence orders everything.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    kind INTEGER,
    rid INTEGER,
    rev INTEGER,
    at INTEGER NOT NULL,
    by_id TEXT NOT NULL,
    via TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('add', 'edit', 'move', 'reverse', 'publish', 'pause', 'roles')),
    definition INTEGER NOT NULL,
    was TEXT NOT NULL DEFAULT '{}',
    became TEXT NOT NULL DEFAULT '{}',
    CHECK ((op IN ('publish', 'pause', 'roles')) = (rid IS NULL)),
    CHECK ((rid IS NULL) = (kind IS NULL)),
    FOREIGN KEY (org_id, rid) REFERENCES avalon_engine_ids(org_id, rid),
    FOREIGN KEY (rid, kind) REFERENCES avalon_engine_ids(rid, kind)
  ) STRICT`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_changes_record
    ON avalon_engine_changes (rid, seq)`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_changes_org
    ON avalon_engine_changes (org_id, seq)`;
  // What one agent turn did, for the receipt under each of its replies.
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_changes_turn
    ON avalon_engine_changes (org_id, via) WHERE via >= 'turn:' AND via < 'turn;'`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_changes_kept
    BEFORE DELETE ON avalon_engine_changes
    BEGIN SELECT RAISE(ABORT, 'history is kept'); END`;
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_changes_fixed
    BEFORE UPDATE ON avalon_engine_changes
    BEGIN SELECT RAISE(ABORT, 'history is never edited'); END`;
  // What each request was answered, so sending it again changes nothing.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_requests (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    request_id TEXT NOT NULL,
    asked TEXT NOT NULL,
    seq INTEGER NOT NULL,
    wrote TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, request_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_requests_at ON avalon_engine_requests (at)`;

  // Links from a field that holds several records, in the order they were given.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_links (
    org_id TEXT NOT NULL,
    from_rid INTEGER NOT NULL,
    field INTEGER NOT NULL,
    to_rid INTEGER NOT NULL,
    place INTEGER NOT NULL,
    PRIMARY KEY (from_rid, field, to_rid),
    FOREIGN KEY (org_id, from_rid) REFERENCES avalon_engine_ids(org_id, rid),
    FOREIGN KEY (org_id, to_rid) REFERENCES avalon_engine_ids(org_id, rid)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_links_here
    ON avalon_engine_links (to_rid, field, from_rid)`;
  // One row for each text field, so a field the reader can't see is never matched.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_words_of (
    word_id INTEGER PRIMARY KEY,
    org_id TEXT NOT NULL,
    rid INTEGER NOT NULL,
    kind INTEGER NOT NULL,
    field INTEGER NOT NULL,
    UNIQUE (rid, field),
    FOREIGN KEY (org_id, rid) REFERENCES avalon_engine_ids(org_id, rid),
    FOREIGN KEY (rid, kind) REFERENCES avalon_engine_ids(rid, kind)
  ) STRICT`;
  yield* sql`CREATE VIRTUAL TABLE IF NOT EXISTS avalon_engine_words USING fts5(
    t, content = '', contentless_delete = 1,
    tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')`;

  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_roles (
    org_id TEXT NOT NULL,
    space TEXT NOT NULL,
    person TEXT NOT NULL,
    role TEXT NOT NULL,
    by_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person, space, role)
  ) STRICT, WITHOUT ROWID`;
  // Whoever leaves loses every role. Coming back brings none by itself (`giveRolesBack`).
  yield* sql`CREATE TRIGGER IF NOT EXISTS avalon_engine_roles_left
    AFTER UPDATE OF removed_at ON avalon_people
    WHEN OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL
    BEGIN
      INSERT INTO avalon_engine_changes (org_id, at, by_id, via, op, definition, became)
        SELECT r.org_id, COALESCE(CAST(unixepoch(NEW.removed_at, 'subsec') * 1000 AS INTEGER),
          CAST(unixepoch('subsec') * 1000 AS INTEGER)), r.person, 'left', 'roles',
          c.definition, json_object('did', 'roles', 'space', r.space, 'person', r.person,
            'gave', json_array(), 'took', json_group_array(r.role), 'left', json('true'))
        FROM avalon_engine_roles r JOIN avalon_engine_companies c ON c.org_id = r.org_id
        WHERE r.org_id = NEW.org_id AND r.person = NEW.person_id
        GROUP BY r.space;
      DELETE FROM avalon_engine_roles
        WHERE org_id = NEW.org_id AND person = NEW.person_id;
    END`;

  // Unfinished records of kinds that wait on people, so whoever asked hears once that one is done.
  // `done_seq` is set once it is finished and until they are told; then the row goes.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_wait_open (
    org_id TEXT NOT NULL REFERENCES avalon_engine_companies(org_id),
    record_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    added_by TEXT NOT NULL,
    done_seq INTEGER,
    done_by TEXT,
    PRIMARY KEY (org_id, record_id)
  ) STRICT, WITHOUT ROWID`;
  // The newest change that was looked at for them. No row: nothing before now was ever looked at.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_wait_cursor (
    org_id TEXT NOT NULL PRIMARY KEY REFERENCES avalon_engine_companies(org_id),
    last_seq INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`;

  // Lists people saved, for themselves or for everyone, and how each person last left a list.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_saved_views (
    org_id TEXT NOT NULL,
    view_id TEXT NOT NULL,
    space TEXT NOT NULL,
    screen TEXT NOT NULL,
    block TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1)),
    name TEXT NOT NULL,
    spec TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, view_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_saved_views_place
    ON avalon_engine_saved_views (org_id, space, screen, block)`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_view_choices (
    org_id TEXT NOT NULL,
    person_id TEXT NOT NULL,
    space TEXT NOT NULL,
    screen TEXT NOT NULL,
    block TEXT NOT NULL,
    choice TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (org_id, person_id, space, screen, block)
  ) STRICT, WITHOUT ROWID`;

  // Which record holds which file, kept by triggers on each file field (`catalog.ts`). A file taken
  // off stays with `held` 0, so undoing that can put it back.
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_files (
    org_id TEXT NOT NULL,
    rid INTEGER NOT NULL,
    field INTEGER NOT NULL,
    file_id TEXT NOT NULL,
    held INTEGER NOT NULL CHECK (held IN (0, 1)),
    PRIMARY KEY (rid, field, file_id)
  ) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_files_file
    ON avalon_engine_files (org_id, file_id)`;
});
