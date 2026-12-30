import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as BlobStore from "./BlobStore.ts";

export type BlobRefKind = "file" | "doc" | "attachment";

// Only the final reference check and unlink of a small batch exclude new blob writes.
let activeGuards = 0;
let unlinkDone: Deferred.Deferred<void> | undefined;
const gcBatchMutex = Semaphore.makeUnsafe(1);

const releaseUnlinkGate = () => {
  const done = unlinkDone;
  unlinkDone = undefined;
  if (done !== undefined) Deferred.doneUnsafe(done, Exit.void);
};

/**
 * Runs a blob put (or a check that a blob is there) together with the row that keeps it, so
 * `collectBlobGarbage` can't read the rows in between and delete the blob. Never nest it.
 */
export const withBlobRefGuard = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.gen(function* () {
      while (unlinkDone !== undefined) {
        yield* Deferred.await(unlinkDone);
      }
      activeGuards += 1;
    }),
    () => effect,
    () =>
      Effect.sync(() => {
        activeGuards -= 1;
      }),
  );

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
 * holds those bytes. Scans disk unlocked so active uploads are never stalled; each small batch of
 * unlink candidates is deferred if a guarded write is active, otherwise checked again on the writer.
 */
export const collectBlobGarbage = Effect.fn("BlobRefs.collectGarbage")(function* (options?: {
  readonly minAgeMs?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  // Check read-only first so idle 10-minute sweeps avoid taking a SQLite writer transaction.
  const [hasStaleFileRef] = yield* NodeSqliteClient.readOnly(
    // oxlint-disable-next-line t3code/avalon-file-reads -- only whether a row still holds these bytes; shown to no one.
    sql<{ hit: number }>`SELECT 1 AS hit FROM avalon_blob_refs WHERE ref_kind = 'file'
      AND NOT EXISTS (SELECT 1 FROM avalon_files f WHERE f.org_id = avalon_blob_refs.org_id
        AND f.file_id = avalon_blob_refs.ref_key AND f.sha256 = avalon_blob_refs.sha256)
      AND NOT EXISTS (SELECT 1 FROM avalon_file_copies c WHERE c.org_id = avalon_blob_refs.org_id
        AND c.sha256 = avalon_blob_refs.sha256)
      LIMIT 1`,
  );
  if (hasStaleFileRef !== undefined) {
    // oxlint-disable-next-line t3code/avalon-file-reads -- only whether a row still holds these bytes; shown to no one.
    yield* sql`DELETE FROM avalon_blob_refs WHERE ref_kind = 'file'
      AND NOT EXISTS (SELECT 1 FROM avalon_files f WHERE f.org_id = avalon_blob_refs.org_id
        AND f.file_id = avalon_blob_refs.ref_key AND f.sha256 = avalon_blob_refs.sha256)
      AND NOT EXISTS (SELECT 1 FROM avalon_file_copies c WHERE c.org_id = avalon_blob_refs.org_id
        AND c.sha256 = avalon_blob_refs.sha256)`;
  }

  const rows = yield* NodeSqliteClient.readOnly(
    sql<{ sha256: string }>`SELECT DISTINCT sha256 FROM avalon_blob_refs
      UNION SELECT sha256 FROM avalon_memory_slots
      UNION SELECT sha256 FROM avalon_memory_slot_versions`,
  );

  const withUnlinkBatch = <A, E>(
    candidateHashes: ReadonlyArray<string>,
    unlink: (keepHashes: ReadonlySet<string>) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    gcBatchMutex.withPermits(1)(
      Effect.gen(function* () {
        // A print can already hold the writer when it asks for a guard. Never close the gate
        // until we own the writer, and never wait for a guard to drain inside the transaction.
        if (activeGuards > 0) return new Set(candidateHashes);
        unlinkDone = Deferred.makeUnsafe<void>();
        const found = yield* sql<{ sha256: string }>`SELECT sha256 FROM avalon_blob_refs
          WHERE sha256 IN ${sql.in(candidateHashes)}
          UNION SELECT sha256 FROM avalon_memory_slots
          WHERE sha256 IN ${sql.in(candidateHashes)}
          UNION SELECT sha256 FROM avalon_memory_slot_versions
          WHERE sha256 IN ${sql.in(candidateHashes)}`;
        return new Set(found.map((row) => row.sha256));
      }).pipe(
        sql.withTransaction,
        Effect.orElseSucceed(() => new Set(candidateHashes)),
        Effect.flatMap(unlink),
        Effect.ensuring(Effect.sync(releaseUnlinkGate)),
      ),
    );

  return yield* blobs.deleteUnreferenced(new Set(rows.map((row) => row.sha256)), {
    ...options,
    withUnlinkBatch,
  });
});
