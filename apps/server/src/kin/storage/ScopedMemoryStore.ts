import { KinChatError, type KinOrgId, type KinScopeId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import * as BlobStore from "./BlobStore.ts";
import * as ScopedMarkdownMemory from "./ScopedMarkdownMemory.ts";

// Memory as rows over content-addressed markdown: each scope's slots, their versions and their
// sections, in SQLite, with the text in the blob store. Every call names the scopes the caller
// may use (`KinScopes.effectiveTurnScopes` for a turn); a slot outside them reads as missing.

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
  readonly orgId: KinOrgId;
  readonly scopeId: KinScopeId;
  readonly path: string;
}

export interface MemorySlotSummary {
  readonly scopeId: KinScopeId;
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
  readonly scopeId: KinScopeId;
  readonly path: string;
  readonly heading: string;
}

export interface MemoryWriteResult {
  readonly sha256: string;
  readonly previousSha256: string | null;
  readonly changed: boolean;
}

type Admitted = ReadonlySet<KinScopeId>;

const notFound = new KinChatError({ reason: "not_found", message: "No such memory." });

type StoreError =
  | KinChatError
  | MemorySlotConflict
  | ScopedMarkdownMemory.MarkdownInvalidSlotError
  | ScopedMarkdownMemory.MarkdownSlotCapExceededError
  | BlobStore.BlobStoreError
  | SqlError;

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
    readonly read: (
      slot: MemorySlotRef,
      admitted: Admitted,
    ) => Effect.Effect<string | undefined, StoreError>;
    readonly list: (
      orgId: KinOrgId,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemorySlotSummary>, StoreError>;
    /** The pinned slots (RULES, MEMORY, USER) of the admitted scopes, as one cacheable prefix. */
    readonly promptSnapshot: (
      orgId: KinOrgId,
      admitted: Admitted,
    ) => Effect.Effect<string, StoreError>;
    /** Every section heading of the admitted scopes' slots, in slot then document order. */
    readonly index: (
      orgId: KinOrgId,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemoryIndexEntry>, StoreError>;
    readonly history: (
      slot: MemorySlotRef,
      admitted: Admitted,
    ) => Effect.Effect<ReadonlyArray<MemorySlotVersion>, StoreError>;
    /** Puts back a version this slot once held, as a new version. */
    readonly restore: (
      slot: MemorySlotRef,
      input: {
        readonly sha256: string;
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
      },
    ) => Effect.Effect<MemoryWriteResult, StoreError>;
    /**
     * Removes text from a slot and from its whole history: versions that held it are dropped, so
     * their blobs are collected (`collectBlobGarbage`).
     */
    readonly erase: (
      slot: MemorySlotRef,
      input: {
        readonly pattern: string | RegExp;
        readonly by: MemoryWriterKind;
        readonly admitted: Admitted;
      },
    ) => Effect.Effect<
      { readonly erasedNow: number; readonly droppedVersions: number },
      StoreError | ScopedMarkdownMemory.MarkdownInvalidRedactionError
    >;
  }
>()("t3/kin/storage/ScopedMemoryStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  const markdown = yield* ScopedMarkdownMemory.ScopedMarkdownMemory;
  const decoder = new TextDecoder("utf-8");

  const admit = (scopeId: KinScopeId, admitted: Admitted) =>
    admitted.has(scopeId) ? Effect.void : Effect.fail(notFound);
  const inAdmitted = (admitted: Admitted) => sql.in([...admitted]);

  const currentSha = Effect.fn("ScopedMemoryStore.currentSha")(function* (slot: MemorySlotRef) {
    const [row] = yield* sql<{ sha256: string }>`SELECT sha256 FROM kin_memory_slots
      WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}`;
    return row?.sha256 ?? null;
  });

  const readBlob = (sha256: string) =>
    blobs.get(sha256, { verify: true }).pipe(Effect.map((bytes) => decoder.decode(bytes)));

  // The slot row, its version and its sections change together, after the text is stored.
  const commit = Effect.fn("ScopedMemoryStore.commit")(function* (
    slot: MemorySlotRef,
    stored: ScopedMarkdownMemory.PutMarkdownResult,
    by: MemoryWriterKind,
    expectedSha256: string | null | undefined,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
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
        yield* sql`INSERT INTO kin_memory_slots (org_id, scope_id, path, sha256, bytes, updated_at)
          VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${stored.sha256}, ${stored.bytes},
            ${now})
          ON CONFLICT (org_id, scope_id, path) DO UPDATE SET sha256 = excluded.sha256,
            bytes = excluded.bytes, updated_at = excluded.updated_at`;
        yield* sql`INSERT INTO kin_memory_slot_versions (org_id, scope_id, path, sha256,
            previous_sha256, at, by_kind)
          VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${stored.sha256}, ${previous},
            ${now}, ${by})`;
        yield* sql`DELETE FROM kin_memory_chunks WHERE org_id = ${slot.orgId}
          AND scope_id = ${slot.scopeId} AND path = ${slot.path}`;
        for (const [ordinal, chunk] of stored.chunks.entries())
          yield* sql`INSERT INTO kin_memory_chunks (org_id, scope_id, path, ordinal, heading, text,
              chunk_hash)
            VALUES (${slot.orgId}, ${slot.scopeId}, ${slot.path}, ${ordinal}, ${chunk.heading},
              ${chunk.text}, ${chunk.chunkHash})`;
        return { sha256: stored.sha256, previousSha256: previous, changed: true };
      }),
    );
  });

  const write: ScopedMemoryStore["Service"]["write"] = Effect.fn("ScopedMemoryStore.write")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      const stored = yield* markdown.putMarkdown({
        scopeId: slot.scopeId,
        path: slot.path,
        content: input.content,
      });
      return yield* commit(slot, stored, input.by, input.expectedSha256);
    },
  );

  const read: ScopedMemoryStore["Service"]["read"] = Effect.fn("ScopedMemoryStore.read")(
    function* (slot, admitted) {
      yield* admit(slot.scopeId, admitted);
      const sha = yield* currentSha(slot);
      return sha === null ? undefined : yield* readBlob(sha);
    },
  );

  const list: ScopedMemoryStore["Service"]["list"] = Effect.fn("ScopedMemoryStore.list")(
    function* (orgId, admitted) {
      if (admitted.size === 0) return [];
      return yield* sql<MemorySlotSummary>`SELECT scope_id AS "scopeId", path, sha256, bytes,
          updated_at AS "updatedAt" FROM kin_memory_slots
        WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        ORDER BY scope_id, path`;
    },
  );

  const promptSnapshot: ScopedMemoryStore["Service"]["promptSnapshot"] = Effect.fn(
    "ScopedMemoryStore.promptSnapshot",
  )(function* (orgId, admitted) {
    if (admitted.size === 0) return "";
    const pinned = yield* sql<{ scopeId: KinScopeId; path: string; sha256: string }>`SELECT
        scope_id AS "scopeId", path, sha256 FROM kin_memory_slots
      WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)}
        AND path IN ('RULES.md', 'MEMORY.md', 'USER.md')`;
    const entries = yield* Effect.forEach(pinned, (row) =>
      readBlob(row.sha256).pipe(
        Effect.map((content) => ({ scopeId: row.scopeId, path: row.path, content })),
      ),
    );
    return yield* markdown.buildCachedPrefix(entries);
  });

  const index: ScopedMemoryStore["Service"]["index"] = Effect.fn("ScopedMemoryStore.index")(
    function* (orgId, admitted) {
      if (admitted.size === 0) return [];
      return yield* sql<MemoryIndexEntry>`SELECT scope_id AS "scopeId", path, heading
        FROM kin_memory_chunks
        WHERE org_id = ${orgId} AND scope_id IN ${inAdmitted(admitted)} AND heading <> ''
        ORDER BY scope_id, path, ordinal`;
    },
  );

  const history: ScopedMemoryStore["Service"]["history"] = Effect.fn("ScopedMemoryStore.history")(
    function* (slot, admitted) {
      yield* admit(slot.scopeId, admitted);
      return yield* sql<MemorySlotVersion>`SELECT seq, sha256, previous_sha256 AS "previousSha256",
          at, by_kind AS "byKind" FROM kin_memory_slot_versions
        WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
        ORDER BY seq`;
    },
  );

  const restore: ScopedMemoryStore["Service"]["restore"] = Effect.fn("ScopedMemoryStore.restore")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      const [held] = yield* sql`SELECT 1 FROM kin_memory_slot_versions
        WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
          AND sha256 = ${input.sha256} LIMIT 1`;
      if (held === undefined) return yield* notFound;
      const content = yield* readBlob(input.sha256);
      const stored = yield* markdown.putMarkdown({
        scopeId: slot.scopeId,
        path: slot.path,
        content,
      });
      return yield* commit(slot, stored, input.by, undefined);
    },
  );

  const erase: ScopedMemoryStore["Service"]["erase"] = Effect.fn("ScopedMemoryStore.erase")(
    function* (slot, input) {
      yield* admit(slot.scopeId, input.admitted);
      const versions = yield* sql<{ seq: number; sha256: string }>`SELECT seq, sha256
        FROM kin_memory_slot_versions
        WHERE org_id = ${slot.orgId} AND scope_id = ${slot.scopeId} AND path = ${slot.path}
        ORDER BY seq`;
      const current = yield* currentSha(slot);
      if (current === null) return yield* notFound;
      // Only whether an older version held the text matters; its cleaned copy is never kept.
      const tainted: Array<number> = [];
      for (const version of versions) {
        if (version.sha256 === current) continue;
        const older = yield* markdown.eraseText({
          scopeId: slot.scopeId,
          path: slot.path,
          currentSha256: version.sha256,
          redactPattern: input.pattern,
        });
        if (older.erasedCount > 0) tainted.push(version.seq);
      }
      const now = yield* markdown.eraseText({
        scopeId: slot.scopeId,
        path: slot.path,
        currentSha256: current,
        redactPattern: input.pattern,
      });
      yield* sql.withTransaction(
        Effect.gen(function* () {
          for (const seq of tainted)
            yield* sql`DELETE FROM kin_memory_slot_versions WHERE seq = ${seq}`;
          if (now.erasedCount === 0) return;
          yield* sql`DELETE FROM kin_memory_slot_versions WHERE org_id = ${slot.orgId}
            AND scope_id = ${slot.scopeId} AND path = ${slot.path} AND sha256 = ${current}`;
          yield* commit(slot, now, input.by, current);
        }),
      );
      return {
        erasedNow: now.erasedCount,
        droppedVersions: tainted.length + (now.erasedCount > 0 ? 1 : 0),
      };
    },
  );

  return ScopedMemoryStore.of({
    write,
    read,
    list,
    promptSnapshot,
    index,
    history,
    restore,
    erase,
  });
});

/** Needs `BlobStore` and `ScopedMarkdownMemory` over it. */
export const layer = Layer.effect(ScopedMemoryStore, make);
