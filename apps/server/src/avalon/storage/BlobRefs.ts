import type { AvalonOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as BlobStore from "./BlobStore.ts";

export type BlobRefKind = "file" | "doc" | "attachment";

const REF_PERMITS = 64;
// Per process, like the host's one blob store: a put and the row naming it land under one
// permit, and collection takes them all, so it never reads the rows between the two.
const refGuard = Semaphore.makeUnsafe(REF_PERMITS);

/**
 * Runs a blob put (or a check that a blob is there) together with the row that keeps it, so
 * `collectBlobGarbage` can't read the rows in between and delete the blob. Never nest it.
 */
export const withBlobRefGuard = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  refGuard.withPermits(1)(effect);

/** Records that `refKey` keeps the blob `sha256`, so garbage collection leaves it. */
export const recordBlobRef = Effect.fn("BlobRefs.record")(function* (ref: {
  readonly orgId: AvalonOrgId;
  readonly kind: BlobRefKind;
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly scopeId: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO avalon_blob_refs (org_id, ref_kind, ref_key, sha256, scope_id, bytes, made_at)
    VALUES (${ref.orgId}, ${ref.kind}, ${ref.key}, ${ref.sha256}, ${ref.scopeId}, ${ref.bytes},
      ${now})
    ON CONFLICT (org_id, ref_kind, ref_key, sha256) DO UPDATE SET scope_id = excluded.scope_id`;
});

/**
 * Deletes blobs no row names. A file's reference lapses once neither the file nor a restore copy
 * holds those bytes. The store is the host's, so every company's references count; a blob put
 * under `withBlobRefGuard` is named before this reads the rows, so even `minAgeMs: 0` keeps it.
 */
export const collectBlobGarbage = Effect.fn("BlobRefs.collectGarbage")(function* (options?: {
  readonly minAgeMs?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  return yield* refGuard.withPermits(REF_PERMITS)(
    Effect.gen(function* () {
      const rows = yield* sql.withTransaction(
        Effect.gen(function* () {
          // oxlint-disable-next-line t3code/avalon-file-reads -- only whether a row still holds these bytes; shown to no one.
          yield* sql`DELETE FROM avalon_blob_refs WHERE ref_kind = 'file'
            AND NOT EXISTS (SELECT 1 FROM avalon_files f WHERE f.org_id = avalon_blob_refs.org_id
              AND f.file_id = avalon_blob_refs.ref_key AND f.sha256 = avalon_blob_refs.sha256)
            AND NOT EXISTS (SELECT 1 FROM avalon_file_copies c WHERE c.org_id = avalon_blob_refs.org_id
              AND c.sha256 = avalon_blob_refs.sha256)`;
          return yield* sql<{ sha256: string }>`SELECT DISTINCT sha256 FROM avalon_blob_refs
            UNION SELECT sha256 FROM avalon_memory_slots
            UNION SELECT sha256 FROM avalon_memory_slot_versions`;
        }),
      );
      return yield* blobs.deleteUnreferenced(new Set(rows.map((row) => row.sha256)), options);
    }),
  );
});
