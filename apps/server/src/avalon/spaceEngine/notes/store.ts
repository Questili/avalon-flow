import { AvalonAttachment, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface StoredNoteRow {
  readonly noteId: string;
  readonly recordId: string;
  readonly seq: number;
  readonly authorKind: "person" | "agent";
  readonly authorId: string;
  readonly body: string;
  readonly mentionsJson: string;
  readonly filesJson: string;
  readonly requestHash: string;
  readonly createdAt: number;
  readonly removedAt: number | null;
  readonly removedByKind: "person" | "agent" | null;
  readonly removedById: string | null;
  /** Set when the person's coding agent wrote it through this key. */
  readonly codingAgentKey: string | null;
}

const COLUMNS = `note_id AS "noteId", record_id AS "recordId", seq,
  author_kind AS "authorKind", author_id AS "authorId", body,
  mentions_json AS "mentionsJson", files_json AS "filesJson",
  request_hash AS "requestHash", created_at AS "createdAt",
  removed_at AS "removedAt", removed_by_kind AS "removedByKind",
  removed_by_id AS "removedById", coding_agent_key AS "codingAgentKey"`;

const StoredFiles = Schema.fromJsonString(Schema.Array(AvalonAttachment));
const StoredMentionIds = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeFiles = Schema.decodeSync(StoredFiles);
const encodeFiles = Schema.encodeSync(StoredFiles);
const decodeMentionIds = Schema.decodeSync(StoredMentionIds);
const encodeMentionIds = Schema.encodeSync(StoredMentionIds);

export const decodeStoredFiles = (json: string): ReadonlyArray<AvalonAttachment> => {
  try {
    return decodeFiles(json);
  } catch {
    return [];
  }
};

export const decodeStoredMentionIds = (json: string): ReadonlyArray<string> => {
  try {
    return decodeMentionIds(json);
  } catch {
    return [];
  }
};

export const ensureNotesSchema = Effect.fn("SpaceNotes.ensureSchema")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_record_notes (
    org_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    seq INTEGER NOT NULL CHECK (seq > 0),
    author_kind TEXT NOT NULL CHECK (author_kind IN ('person', 'agent')),
    author_id TEXT NOT NULL,
    body TEXT NOT NULL,
    mentions_json TEXT NOT NULL DEFAULT '[]',
    files_json TEXT NOT NULL DEFAULT '[]',
    request_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    removed_at INTEGER,
    removed_by_kind TEXT CHECK (removed_by_kind IN ('person', 'agent')),
    removed_by_id TEXT,
    coding_agent_key TEXT,
    PRIMARY KEY (org_id, note_id),
    UNIQUE (org_id, record_id, seq)
  ) STRICT`;
  // The person's coding agent wrote it through this key: never read as the person's own words.
  const [keyed] = yield* sql`SELECT 1 FROM pragma_table_info('avalon_engine_record_notes')
    WHERE name = 'coding_agent_key'`;
  if (keyed === undefined)
    yield* sql`ALTER TABLE avalon_engine_record_notes ADD COLUMN coding_agent_key TEXT`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_record_notes_record
    ON avalon_engine_record_notes (org_id, record_id, seq)`;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_record_note_files (
    org_id TEXT NOT NULL,
    attachment_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    PRIMARY KEY (org_id, attachment_id)
  ) STRICT`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_record_note_files_any_case
    ON avalon_engine_record_note_files (lower(attachment_id))`;
  yield* sql`CREATE INDEX IF NOT EXISTS avalon_engine_record_note_files_note
    ON avalon_engine_record_note_files (org_id, note_id)`;
});

export const listNoteRows = Effect.fn("SpaceNotes.store.list")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  before: number | undefined,
  limit: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    before === undefined
      ? yield* sql<StoredNoteRow>`SELECT ${sql.literal(COLUMNS)} FROM avalon_engine_record_notes
          WHERE org_id = ${orgId} AND record_id = ${recordId}
          ORDER BY seq DESC LIMIT ${limit + 1}`
      : yield* sql<StoredNoteRow>`SELECT ${sql.literal(COLUMNS)} FROM avalon_engine_record_notes
          WHERE org_id = ${orgId} AND record_id = ${recordId} AND seq < ${before}
          ORDER BY seq DESC LIMIT ${limit + 1}`;
  const hasMore = rows.length > limit;
  const page = (hasMore ? rows.slice(0, limit) : rows).toReversed();
  const [counted] = yield* sql<{ count: number }>`SELECT COUNT(*) AS count
    FROM avalon_engine_record_notes
    WHERE org_id = ${orgId} AND record_id = ${recordId} AND removed_at IS NULL`;
  const oldest = page[0]?.seq;
  return {
    rows: page,
    count: counted?.count ?? 0,
    ...(hasMore && oldest !== undefined ? { next: oldest } : {}),
  };
});

/** Who wrote or removed comments, by id: people and agents, those who left included. */
export const noteAuthors = Effect.fn("SpaceNotes.store.authors")(function* (
  orgId: AvalonOrgId,
  ids: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const unique = [...new Set(ids)];
  if (unique.length === 0)
    return new Map<string, { readonly name: string; readonly handle: string | null }>();
  const rows = yield* sql<{ id: string; name: string; handle: string | null }>`
    SELECT person_id AS id, display_name AS name, handle FROM avalon_people
      WHERE org_id = ${orgId} AND ${sql.in("person_id", unique)}
    UNION ALL
    SELECT agent_id AS id, display_name AS name, NULL AS handle FROM avalon_agents
      WHERE org_id = ${orgId} AND ${sql.in("agent_id", unique)}`;
  return new Map(rows.map((row) => [row.id, { name: row.name, handle: row.handle }]));
});

export const findNoteById = Effect.fn("SpaceNotes.store.findById")(function* (
  orgId: AvalonOrgId,
  noteId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<StoredNoteRow>`SELECT ${sql.literal(COLUMNS)}
    FROM avalon_engine_record_notes
    WHERE org_id = ${orgId} AND note_id = ${noteId} LIMIT 1`;
  return row;
});

export const insertNoteRow = Effect.fn("SpaceNotes.store.insert")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly noteId: string;
  readonly recordId: string;
  readonly authorKind: "person" | "agent";
  readonly authorId: string;
  readonly body: string;
  readonly mentions: ReadonlyArray<string>;
  readonly files: ReadonlyArray<AvalonAttachment>;
  readonly requestHash: string;
  readonly createdAt: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [inserted] = yield* sql<StoredNoteRow>`INSERT INTO avalon_engine_record_notes (
      org_id, note_id, record_id, seq, author_kind, author_id, body,
      mentions_json, files_json, request_hash, created_at
    ) VALUES (
      ${input.orgId}, ${input.noteId}, ${input.recordId},
      (SELECT COALESCE(MAX(seq), 0) + 1 FROM avalon_engine_record_notes
        WHERE org_id = ${input.orgId} AND record_id = ${input.recordId}),
      ${input.authorKind}, ${input.authorId}, ${input.body},
      ${encodeMentionIds(input.mentions)}, ${encodeFiles(input.files)},
      ${input.requestHash}, ${input.createdAt}
    ) RETURNING ${sql.literal(COLUMNS)}`;
  for (const file of input.files) {
    yield* sql`INSERT OR IGNORE INTO avalon_engine_record_note_files
      (org_id, attachment_id, note_id, record_id)
      VALUES (${input.orgId}, ${file.id}, ${input.noteId}, ${input.recordId})`;
  }
  return inserted!;
});

export const markNoteRemoved = Effect.fn("SpaceNotes.store.remove")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly noteId: string;
  readonly removedAt: number;
  readonly removedByKind: "person" | "agent";
  readonly removedById: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const [updated] = yield* sql<StoredNoteRow>`UPDATE avalon_engine_record_notes
    SET removed_at = COALESCE(removed_at, ${input.removedAt}),
        removed_by_kind = COALESCE(removed_by_kind, ${input.removedByKind}),
        removed_by_id = COALESCE(removed_by_id, ${input.removedById})
    WHERE org_id = ${input.orgId} AND note_id = ${input.noteId}
    RETURNING ${sql.literal(COLUMNS)}`;
  return updated;
});

/** Record holding a standing (non-removed) comment's attachment, or undefined if none/removed. */
export const findAttachmentRecord = Effect.fn("SpaceNotes.store.attachmentRecord")(function* (
  attachmentId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ orgId: AvalonOrgId; recordId: string }>`SELECT
      f.org_id AS "orgId", f.record_id AS "recordId"
    FROM avalon_engine_record_note_files f
    JOIN avalon_engine_record_notes n ON n.org_id = f.org_id AND n.note_id = f.note_id
    WHERE lower(f.attachment_id) = ${attachmentId.toLowerCase()} AND n.removed_at IS NULL
    LIMIT 1`;
  return row;
});
