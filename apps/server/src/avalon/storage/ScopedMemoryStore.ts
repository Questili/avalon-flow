import { AvalonChatError, type AvalonOrgId, type AvalonScopeId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { withBlobRefGuard } from "./BlobRefs.ts";
import * as BlobStore from "./BlobStore.ts";
import * as ScopedMarkdownMemory from "./ScopedMarkdownMemory.ts";

// Memory as rows over content-addressed markdown: each scope's slots, their versions and their
// sections, in SQLite, with the text in the blob store. Every call names the scopes the caller
// may use (`AvalonScopes.effectiveTurnScopes` for a turn); a slot outside them reads as missing.

export type MemoryWriterKind = "person" | "agent" | "system";

export class MemorySlotConflict extends Schema.TaggedError<MemorySlotConflict>()(
  "MemorySlotConflict",
  {
    scopeId: Schema.String,
    path: Schema.String,
    expectedSha256: Schema.NullOr(Schema.String),
    actualSha256: Schema.NullOr(Schema.String),
  },
) {
  override get message(): string {
    return `Memory slot '${this.path}' in scope '${this.scopeId}' changed since it was read.`;
  }
}

export interface MemorySlotRef {
  readonly orgId: AvalonOrgId;
  readonly scopeId: AvalonScopeId;
  readonly path: string;
}

export interface MemorySlotSummary {
  readonly scopeId: AvalonScopeId;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly updatedAt: number;
}

export interface MemorySlotVersion {
  readonly seq: number;
  readonly sha256: string;
  readonly previousSha256: string | null;
  readonly at: number;
  readonly byKind: MemoryWriterKind;
}

export interface MemoryIndexEntry {
  readonly scopeId: AvalonScopeId;
  readonly path: string;
  readonly heading: string;
}

export interface MemoryWriteResult {
  readonly sha256: string;
  readonly previousSha256: string | null;
  readonly changed: boolean;
}

export interface MemoryBatchWriteItem {
  readonly slot: MemorySlotRef;
  readonly content: string;
  readonly by: MemoryWriterKind;
  readonly expectedSha256?: string | null;
}

export interface MemoryBatchWriteResult<A = void> {
  readonly results: ReadonlyArray<{
    readonly slot: MemorySlotRef;
    readonly result: MemoryWriteResult;
  }>;
  readonly extra: A;
}

type Admitted = ReadonlySet<AvalonScopeId>;

const notFound = new AvalonChatError({ reason: "not_found", message: "No such memory." });

type StoreError =
  | AvalonChatError
  | MemorySlotConflict
  | ScopedMarkdownMemory.MarkdownInvalidSlotError
  | ScopedMarkdownMemory.MarkdownSlotCapExceededError
  | BlobStore.BlobStoreError
  | SqlError;

/** Rows `list` returns at most. */
const MEMORY_LIST_LIMIT = 500;
/** Headings `index` returns at most, the same cap as the memory index the agent reads. */
const MEMORY_INDEX_LIMIT = 200;
/** The latest versions `history` returns. */
const MEMORY_HISTORY_LIMIT = 200;
/** Characters of pinned text `promptSnapshot` takes; a slot that would pass it is left out. */
const MEMORY_SNAPSHOT_MAX_CHARS = 32_000;
/** Rows read at a time when a call has to go through many. */
const PAGE = 200;

export interface MemorySlotContent {
  readonly content: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly updatedAt: number;
}

export interface MemoryEraseResult {
  readonly erasedNow: number;
  readonly droppedVersions: number;
}

export class ScopedMemoryStore extends Context.Service<
  ScopedMemoryStore,
  {
    /**
     * Sets a slot's text. `expectedSha256` guards a read-modify-write: `null` means the slot must
     * not exist yet, a hash means it must still hold that text.
     */
    readonly write: (
      slot: MemorySlotRef,
      input: {
        readonly content: string;
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
        readonly expectedSha256?: string | null;
      },
    ) => Effect.Effect<MemoryWriteResult, StoreError>;
    /**
     * Writes multiple slots under one outer `withBlobRefGuard` followed by one `sql.withTransaction`,
     * preserving the strict lock order (`withBlobRefGuard` -> `sql.withTransaction`) against
     * `collectBlobGarbage`.
     */
    readonly writeBatch: <A = void, E = never>(
      items: ReadonlyArray<MemoryBatchWriteItem>,
      options: {
        readonly admitted: Admitted;
        readonly onInvalidItem?: (
          item: MemoryBatchWriteItem,
          error:
            | ScopedMarkdownMemory.MarkdownInvalidSlotError
            | ScopedMarkdownMemory.MarkdownSlotCapExceededError,
        ) => Effect.Effect<void>;
        readonly afterWritesInTx?: (
          results: ReadonlyArray<{
            readonly slot: MemorySlotRef;
            readonly result: MemoryWriteResult;
          }>,
        ) => Effect.Effect<A, E>;
      },
    ) => Effect.Effect<MemoryBatchWriteResult<A>, StoreError | E>;
    readonly read: (
      slot: MemorySlotRef,
      admitted: Admitted,
    ) => Effect.Effect<string | undefined, StoreError>;
    /** The text of one version this slot held, as `history` lists it. */
    readonly readVersion: (
      slot: MemorySlotRef,
      sha256: string,
      admitted: Admitted,
    ) => Effect.Effect<string, StoreError>;
    readonly list: (
      orgId: AvalonOrgId,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemorySlotSummary>, StoreError>;
    /** The pinned slots (RULES, MEMORY, USER) of the admitted scopes, as one cacheable prefix. */
    readonly promptSnapshot: (
      orgId: AvalonOrgId,
      admitted: Admitted,
    ) => Effect.Effect<string, StoreError>;
    /** Section headings of the admitted scopes' slots, in slot then document order. */
    readonly index: (
      orgId: AvalonOrgId,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemoryIndexEntry>, StoreError>;
    /** The slot's latest versions, oldest first. */
    readonly history: (
      slot: MemorySlotRef,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemorySlotVersion>, StoreError>;
    /** All distinct blob hashes ever held by this slot (unbounded by `history`'s 200-row cap). */
    readonly versionShas: (
      slot: MemorySlotRef,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<string>, StoreError>;
    /**
     * Puts back a version this slot still holds in its history, as a new version.
     * `expectedSha256` guards it like `write`.
     */
    readonly restore: (
      slot: MemorySlotRef,
      input: {
        readonly sha256: string;
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
        readonly expectedSha256?: string | null;
      },
    ) => Effect.Effect<MemoryWriteResult, StoreError>;
    /**
     * Removes text from a slot and from its whole history: versions that held it are dropped, so
     * their blobs are collected (`collectBlobGarbage`). Fails with `MemorySlotConflict` if the
     * slot changed while it looked.
     */
    readonly erase: (
      slot: MemorySlotRef,
      input: {
        readonly pattern: string | RegExp;
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
      },
    ) => Effect.Effect<
      MemoryEraseResult,
      StoreError | ScopedMarkdownMemory.MarkdownInvalidRedactionError
    >;
    /**
     * Structural hard erasure across a slot's current text and full version history: historical
     * versions where `transform` reports `changed: true` are dropped, and the current version is
     * rewritten with `nextContent` (rebuilding `avalon_memory_chunks`) so erased blobs are collected.
     */
    readonly eraseTransform: (
      slot: MemorySlotRef,
      input: {
        readonly transform: (content: string) => {
          readonly changed: boolean;
          readonly nextContent: string;
        };
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
      },
    ) => Effect.Effect<MemoryEraseResult, StoreError>;
    /**
     * Removes every slot, version and section of one scope, such as a leaver's own
     * (`private:<personId>`). Not an agent's call: it takes no admitted scopes.
     */
    readonly deleteScope: (
      orgId: AvalonOrgId,
      scopeId: AvalonScopeId,
    ) => Effect.Effect<{ readonly slots: number; readonly versions: number }, SqlError>;
    /** Reads every slot in one admitted scope, returning path -> content + metadata. */
    readonly readScope: (
      orgId: AvalonOrgId,
      scopeId: AvalonScopeId,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyMap<string, MemorySlotContent>, StoreError>;
    /** Whether `orgId` has any memory slot stored yet. */
    readonly hasAnySlots: (orgId: AvalonOrgId) => Effect.Effect<boolean, SqlError>;
  }
>()("t3/avalon/storage/ScopedMemoryStore") {}

const chunksOf = <A>(items: ReadonlyArray<A>) =>
  Array.from({ length: Math.ceil(items.length / PAGE) }, (_, at) =>
    items.slice(at * PAGE, (at + 1) * PAGE),
  );

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  const markdown = yield* ScopedMarkdownMemory.ScopedMarkdownMemory;
  const decoder = new TextDecoder("utf-8");

  const admit = (scopeId: AvalonScopeId, admitted: Admitted) =>
    admitted.has(scopeId) ? Effect.void : Effect.fail(notFound);
  const inAdmitted = (admitted: Admitted) => sql.in([...admitted]);

  const currentSha = Effect.fn("ScopedMemoryStore.currentSha")(function* (slot: MemorySlotRef) {
    const [row] = yield* sql<{ sha256: string }>`SELECT sha256 FROM avalon_memory_slots
      WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}`;
    return row?.sha256 ?? null;
  });

  /** The slot's text and its last version together: the same text can come back (A, B, A). */
  const head = Effect.fn("ScopedMemoryStore.head")(function* (slot: MemorySlotRef) {
    const [row] = yield* sql<{ sha256: string | null; maxSeq: number | null }>`SELECT
        (SELECT sha256 FROM avalon_memory_slots WHERE org_id = ${slot.orgId}
          AND scope_id = ${slot.scopeId} AND path = ${slot.path}) AS sha256,
        (SELECT MAX(seq) FROM avalon_memory_slot_versions WHERE org_id = ${slot.orgId}
          AND scope_id = ${slot.scopeId} AND path = ${slot.path}) AS "maxSeq"`;
    return { sha256: row?.sha256 ?? null, maxSeq: row?.maxSeq ?? null };
  });

  const holds = Effect.fn("ScopedMemoryStore.holds")(function* (
    slot: MemorySlotRef,
    sha256: string,
  ) {
    const [held] = yield* sql`SELECT 1 FROM avalon_memory_slot_versions
      WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
        AND sha256 = ${sha256} LIMIT 1`;
    return held !== undefined;
  });

  const readBlob = (sha256: string) =>
    blobs.get(sha256, { verify: true }).pipe(Effect.map((bytes) => decoder.decode(bytes)));

  // The slot row, its version and its sections change together, after the text is stored.
  // Caller must already be inside `sql.withTransaction` (and outside-guarded by `withBlobRefGuard`).
  const commitInTx = Effect.fn("ScopedMemoryStore.commitInTx")(function* (
    slot: MemorySlotRef,
    stored: ScopedMarkdownMemory.PutMarkdownResult,
    by: MemoryWriterKind,
    expectedSha256: string | null | undefined,
    stillHeld?: string,
  ) {
    if (stillHeld !== undefined && !(yield* holds(slot, stillHeld))) return yield* notFound;
    const previous = yield* currentSha(slot);
    if (expectedSha256 !== undefined && expectedSha256 !== previous)
      return yield* new MemorySlotConflict({
        scopeId: slot.scopeId,
        path: slot.path,
        expectedSha256,
        actualSha256: previous,
      });
    if (previous === stored.sha256)
      return { sha256: stored.sha256, previousSha256: previous, changed: false };
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO avalon_memory_slots (org_id, scope_id, path, sha256, bytes, updated_at)
      VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${stored.sha256}, ${stored.bytes},
        ${now})
      ON CONFLICT (org_id, scope_id, path) DO UPDATE SET sha256 = excluded.sha256,
        bytes = excluded.bytes, updated_at = excluded.updated_at`;
    yield* sql`INSERT INTO avalon_memory_slot_versions (org_id, scope_id, path, sha256,
        previous_sha256, at, by_kind)
      VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${stored.sha256}, ${previous},
        ${now}, ${by})`;
    yield* sql`DELETE FROM avalon_memory_chunks WHERE org_id = ${slot.orgId}
      AND scope_id = ${slot.scopeId} AND path = ${slot.path}`;
    for (const [ordinal, chunk] of stored.chunks.entries())
      yield* sql`INSERT INTO avalon_memory_chunks (org_id, scope_id, path, ordinal, heading, text,
          chunk_hash)
        VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${ordinal}, ${chunk.heading},
          ${chunk.text}, ${chunk.chunkHash})`;
    return { sha256: stored.sha256, previousSha256: previous, changed: true };
  });

  const commit = Effect.fn("ScopedMemoryStore.commit")(function* (
    slot: MemorySlotRef,
    stored: ScopedMarkdownMemory.PutMarkdownResult,
    by: MemoryWriterKind,
    expectedSha256: string | null | undefined,
    stillHeld?: string,
  ) {
    return yield* sql.withTransaction(commitInTx(slot, stored, by, expectedSha256, stillHeld));
  });

  // Each blob put and the row naming it run under one `withBlobRefGuard`, so a collection that
  // starts between them can't take the blob.
  const write: ScopedMemoryStore["Service"]["write"] = Effect.fn("ScopedMemoryStore.write")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      return yield* withBlobRefGuard(
        Effect.gen(function* () {
          const stored = yield* markdown.putMarkdown({
            scopeId: slot.scopeId,
            path: slot.path,
            content: input.content,
          });
          return yield* commit(slot, stored, input.by, input.expectedSha256);
        }),
      );
    },
  );

  const writeBatch: ScopedMemoryStore["Service"]["writeBatch"] = Effect.fn(
    "ScopedMemoryStore.writeBatch",
  )(function* <A = void, E = never>(
    items: ReadonlyArray<MemoryBatchWriteItem>,
    options: {
      readonly admitted: Admitted;
      readonly onInvalidItem?: (
        item: MemoryBatchWriteItem,
        error:
          | ScopedMarkdownMemory.MarkdownInvalidSlotError
          | ScopedMarkdownMemory.MarkdownSlotCapExceededError,
      ) => Effect.Effect<void>;
      readonly afterWritesInTx?: (
        results: ReadonlyArray<{
          readonly slot: MemorySlotRef;
          readonly result: MemoryWriteResult;
        }>,
      ) => Effect.Effect<A, E>;
    },
  ): Effect.fn.Return<MemoryBatchWriteResult<A>, StoreError | E> {
    for (const item of items) {
      yield* admit(item.slot.scopeId, options.admitted);
    }
    return yield* withBlobRefGuard(
      Effect.gen(function* () {
        const prepared: Array<{
          readonly item: MemoryBatchWriteItem;
          readonly stored: ScopedMarkdownMemory.PutMarkdownResult;
        }> = [];
        for (const item of items) {
          const stored = yield* markdown
            .putMarkdown({
              scopeId: item.slot.scopeId,
              path: item.slot.path,
              content: item.content,
            })
            .pipe(
              Effect.matchEffect({
                onSuccess: (value) =>
                  Effect.succeed<ScopedMarkdownMemory.PutMarkdownResult | undefined>(value),
                onFailure: (error) => {
                  if (
                    options.onInvalidItem !== undefined &&
                    (error._tag === "MarkdownInvalidSlotError" ||
                      error._tag === "MarkdownSlotCapExceededError")
                  ) {
                    return options.onInvalidItem(item, error).pipe(Effect.as(undefined));
                  }
                  return Effect.fail(error);
                },
              }),
            );
          if (stored !== undefined) {
            prepared.push({ item, stored });
          }
        }
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const results: Array<{
              readonly slot: MemorySlotRef;
              readonly result: MemoryWriteResult;
            }> = [];
            for (const { item, stored } of prepared) {
              const result = yield* commitInTx(item.slot, stored, item.by, item.expectedSha256);
              results.push({ slot: item.slot, result });
            }
            const extra =
              options.afterWritesInTx === undefined
                ? (undefined as A)
                : yield* options.afterWritesInTx(results);
            return { results, extra };
          }),
        );
      }),
    );
  });

  const read: ScopedMemoryStore["Service"]["read"] = Effect.fn("ScopedMemoryStore.read")(
    function* (slot, admitted) {
      yield* admit(slot.scopeId, admitted);
      const sha = yield* currentSha(slot);
      return sha === null ? undefined : yield* readBlob(sha);
    },
  );

  const readVersion: ScopedMemoryStore["Service"]["readVersion"] = Effect.fn(
    "ScopedMemoryStore.readVersion",
  )(function* (slot, sha256, admitted) {
    yield* admit(slot.scopeId, admitted);
    if (!(yield* holds(slot, sha256))) return yield* notFound;
    return yield* readBlob(sha256);
  });

  const list: ScopedMemoryStore["Service"]["list"] = Effect.fn("ScopedMemoryStore.list")(
    function* (orgId, admitted) {
      if (admitted.size === 0) return [];
      return yield* sql<MemorySlotSummary>`SELECT scope_id AS "scopeId", path, sha256, bytes,
          updated_at AS "updatedAt" FROM avalon_memory_slots
        WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        ORDER BY scope_id, path LIMIT ${MEMORY_LIST_LIMIT}`;
    },
  );

  const promptSnapshot: ScopedMemoryStore["Service"]["promptSnapshot"] = Effect.fn(
    "ScopedMemoryStore.promptSnapshot",
  )(function* (orgId, admitted) {
    if (admitted.size === 0) return "";
    // In the prefix's own order, so the budget keeps what it would show first.
    const pinned = yield* sql<{ scopeId: AvalonScopeId; path: string; sha256: string }>`SELECT
        scope_id AS "scopeId", path, sha256 FROM avalon_memory_slots
      WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        AND path IN ('RULES.md', 'MEMORY.md', 'USER.md')
      ORDER BY CASE path WHEN 'RULES.md' THEN 0 WHEN 'MEMORY.md' THEN 1 ELSE 2 END, scope_id
      LIMIT ${PAGE}`;
    const entries: Array<ScopedMarkdownMemory.CachedPrefixEntry> = [];
    let chars = 0;
    for (const row of pinned) {
      const content = yield* readBlob(row.sha256);
      if (chars + content.length > MEMORY_SNAPSHOT_MAX_CHARS) continue;
      chars += content.length;
      entries.push({ scopeId: row.scopeId, path: row.path, content });
    }
    return yield* markdown.buildCachedPrefix(entries);
  });

  const index: ScopedMemoryStore["Service"]["index"] = Effect.fn("ScopedMemoryStore.index")(
    function* (orgId, admitted) {
      if (admitted.size === 0) return [];
      return yield* sql<MemoryIndexEntry>`SELECT scope_id AS "scopeId", path, heading
        FROM avalon_memory_chunks
        WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)} AND heading <> ''
        ORDER BY scope_id, path, ordinal LIMIT ${MEMORY_INDEX_LIMIT}`;
    },
  );

  const history: ScopedMemoryStore["Service"]["history"] = Effect.fn("ScopedMemoryStore.history")(
    function* (slot, admitted) {
      yield* admit(slot.scopeId, admitted);
      const latest = yield* sql<MemorySlotVersion>`SELECT seq, sha256,
          previous_sha256 AS "previousSha256", at, by_kind AS "byKind"
        FROM avalon_memory_slot_versions
        WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
        ORDER BY seq DESC LIMIT ${MEMORY_HISTORY_LIMIT}`;
      return latest.toReversed();
    },
  );

  const versionShas: ScopedMemoryStore["Service"]["versionShas"] = Effect.fn(
    "ScopedMemoryStore.versionShas",
  )(function* (slot, admitted) {
    yield* admit(slot.scopeId, admitted);
    const shas: Array<string> = [];
    let after = "";
    let more = true;
    while (more) {
      const page = yield* sql<{ sha256: string }>`SELECT DISTINCT sha256
        FROM avalon_memory_slot_versions
        WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
          AND sha256 > ${after}
        ORDER BY sha256 LIMIT ${PAGE}`;
      for (const { sha256 } of page) shas.push(sha256);
      more = page.length === PAGE;
      after = page.at(-1)?.sha256 ?? after;
    }
    return shas;
  });

  const restore: ScopedMemoryStore["Service"]["restore"] = Effect.fn("ScopedMemoryStore.restore")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      return yield* withBlobRefGuard(
        Effect.gen(function* () {
          if (!(yield* holds(slot, input.sha256))) return yield* notFound;
          const content = yield* readBlob(input.sha256);
          const stored = yield* markdown.putMarkdown({
            scopeId: slot.scopeId,
            path: slot.path,
            content,
          });
          // An erase may have dropped the version while its text was read.
          return yield* commit(slot, stored, input.by, input.expectedSha256, input.sha256);
        }),
      );
    },
  );

  const erase: ScopedMemoryStore["Service"]["erase"] = Effect.fn("ScopedMemoryStore.erase")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      return yield* withBlobRefGuard(
        Effect.gen(function* () {
          const seen = yield* head(slot);
          const current = seen.sha256;
          if (current === null) return yield* notFound;
          // Older texts are only checked, in memory; their cleaned copies are never stored.
          const purge = new Set<string>();
          let after = "";
          let more = true;
          while (more) {
            const page = yield* sql<{ sha256: string }>`SELECT DISTINCT sha256
              FROM avalon_memory_slot_versions
              WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
                AND sha256 <> ${current} AND sha256 > ${after}
              ORDER BY sha256 LIMIT ${PAGE}`;
            for (const { sha256 } of page) {
              const older = yield* ScopedMarkdownMemory.applyRedaction(
                yield* readBlob(sha256),
                input.pattern,
              );
              if (older.erasedCount > 0) purge.add(sha256);
            }
            more = page.length === PAGE;
            after = page.at(-1)?.sha256 ?? after;
          }
          const now = yield* ScopedMarkdownMemory.applyRedaction(
            yield* readBlob(current),
            input.pattern,
          );
          const stored =
            now.erasedCount > 0
              ? yield* markdown.putMarkdown({
                  scopeId: slot.scopeId,
                  path: slot.path,
                  content: now.nextContent,
                })
              : undefined;
          if (stored !== undefined) purge.add(current);
          return yield* sql.withTransaction(
            Effect.gen(function* () {
              const still = yield* head(slot);
              if (still.sha256 !== current || still.maxSeq !== seen.maxSeq)
                return yield* new MemorySlotConflict({
                  scopeId: slot.scopeId,
                  path: slot.path,
                  expectedSha256: current,
                  actualSha256: still.sha256,
                });
              const where = sql`org_id = ${slot.orgId} AND scope_id = ${slot.scopeId}
                AND path = ${slot.path}`;
              let droppedVersions = 0;
              for (const chunk of chunksOf([...purge])) {
                const [counted] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
                  FROM avalon_memory_slot_versions WHERE ${where} AND sha256 IN ${sql.in(chunk)}`;
                droppedVersions += counted?.n ?? 0;
                yield* sql`DELETE FROM avalon_memory_slot_versions
                  WHERE ${where} AND sha256 IN ${sql.in(chunk)}`;
              }
              if (stored !== undefined) yield* commitInTx(slot, stored, input.by, current);
              // A kept version must not point at text that is gone.
              for (const chunk of chunksOf([...purge]))
                yield* sql`UPDATE avalon_memory_slot_versions SET previous_sha256 = NULL
                  WHERE ${where} AND previous_sha256 IN ${sql.in(chunk)}`;
              return { erasedNow: now.erasedCount, droppedVersions };
            }),
          );
        }),
      );
    },
  );

  const eraseTransform: ScopedMemoryStore["Service"]["eraseTransform"] = Effect.fn(
    "ScopedMemoryStore.eraseTransform",
  )(function* (slot, input) {
    yield* admit(slot.scopeId, input.admitted);
    return yield* withBlobRefGuard(
      Effect.gen(function* () {
        const seen = yield* head(slot);
        const current = seen.sha256;
        if (current === null) return yield* notFound;
        const purge = new Set<string>();
        let after = "";
        let more = true;
        while (more) {
          const page = yield* sql<{ sha256: string }>`SELECT DISTINCT sha256
            FROM avalon_memory_slot_versions
            WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
              AND sha256 <> ${current} AND sha256 > ${after}
            ORDER BY sha256 LIMIT ${PAGE}`;
          for (const { sha256 } of page) {
            const older = input.transform(yield* readBlob(sha256));
            if (older.changed) purge.add(sha256);
          }
          more = page.length === PAGE;
          after = page.at(-1)?.sha256 ?? after;
        }
        const now = input.transform(yield* readBlob(current));
        const stored = now.changed
          ? yield* markdown.putMarkdown({
              scopeId: slot.scopeId,
              path: slot.path,
              content: now.nextContent,
            })
          : undefined;
        if (stored !== undefined) purge.add(current);
        if (purge.size === 0 && stored === undefined) {
          return { erasedNow: 0, droppedVersions: 0 };
        }
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const still = yield* head(slot);
            if (still.sha256 !== current || still.maxSeq !== seen.maxSeq)
              return yield* new MemorySlotConflict({
                scopeId: slot.scopeId,
                path: slot.path,
                expectedSha256: current,
                actualSha256: still.sha256,
              });
            const where = sql`org_id = ${slot.orgId} AND scope_id = ${slot.scopeId}
              AND path = ${slot.path}`;
            let droppedVersions = 0;
            for (const chunk of chunksOf([...purge])) {
              const [counted] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
                FROM avalon_memory_slot_versions WHERE ${where} AND sha256 IN ${sql.in(chunk)}`;
              droppedVersions += counted?.n ?? 0;
              yield* sql`DELETE FROM avalon_memory_slot_versions
                WHERE ${where} AND sha256 IN ${sql.in(chunk)}`;
            }
            if (stored !== undefined) yield* commitInTx(slot, stored, input.by, current);
            for (const chunk of chunksOf([...purge]))
              yield* sql`UPDATE avalon_memory_slot_versions SET previous_sha256 = NULL
                WHERE ${where} AND previous_sha256 IN ${sql.in(chunk)}`;
            return { erasedNow: now.changed ? 1 : 0, droppedVersions };
          }),
        );
      }),
    );
  });

  const deleteScope: ScopedMemoryStore["Service"]["deleteScope"] = Effect.fn(
    "ScopedMemoryStore.deleteScope",
  )(function* (orgId, scopeId) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [slots] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_memory_slots
          WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
        const [versions] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
          FROM avalon_memory_slot_versions WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
        yield* sql`DELETE FROM avalon_memory_chunks WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
        yield* sql`DELETE FROM avalon_memory_slot_versions
          WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
        yield* sql`DELETE FROM avalon_memory_slots WHERE org_id = ${orgId} AND scope_id = ${scopeId}`;
        return { slots: slots?.n ?? 0, versions: versions?.n ?? 0 };
      }),
    );
  });

  const readScope: ScopedMemoryStore["Service"]["readScope"] = Effect.fn(
    "ScopedMemoryStore.readScope",
  )(function* (orgId, scopeId, admitted) {
    yield* admit(scopeId, admitted);
    const result = new Map<string, MemorySlotContent>();
    let after = "";
    let more = true;
    while (more) {
      const page = yield* sql<{
        path: string;
        sha256: string;
        bytes: number;
        updatedAt: number;
      }>`SELECT path, sha256, bytes, updated_at AS "updatedAt" FROM avalon_memory_slots
        WHERE org_id = ${orgId} AND scope_id = ${scopeId} AND path > ${after}
        ORDER BY path LIMIT ${PAGE}`;
      for (const row of page) {
        const content = yield* readBlob(row.sha256);
        result.set(row.path, {
          content,
          sha256: row.sha256,
          bytes: row.bytes,
          updatedAt: row.updatedAt,
        });
      }
      more = page.length === PAGE;
      after = page.at(-1)?.path ?? after;
    }
    return result;
  });

  const hasAnySlots: ScopedMemoryStore["Service"]["hasAnySlots"] = Effect.fn(
    "ScopedMemoryStore.hasAnySlots",
  )(function* (orgId) {
    const [row] = yield* sql`SELECT 1 FROM avalon_memory_slots WHERE org_id = ${orgId} LIMIT 1`;
    return row !== undefined;
  });

  return ScopedMemoryStore.of({
    write,
    writeBatch,
    read,
    readVersion,
    list,
    promptSnapshot,
    index,
    history,
    versionShas,
    restore,
    erase,
    eraseTransform,
    deleteScope,
    readScope,
    hasAnySlots,
  });
});

/** Needs `BlobStore` and `ScopedMarkdownMemory` over it. */
export const layer = Layer.effect(ScopedMemoryStore, make);

/** Live Avalon memory storage stack backed by `<stateDir>/kin/blobs` and SQLite. */
export const liveLayer = layer.pipe(
  Layer.provideMerge(ScopedMarkdownMemory.layer),
  Layer.provideMerge(BlobStore.hostLayer),
);
