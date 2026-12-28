import type { AvalonOrgId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

import * as BlobStore from "./BlobStore.ts";

export type BlobRefKind = "file" | "doc" | "attachment";

const DEFAULT_MIN_AGE_MS = 5 * 60_000;
const MAX_QUIET_RETRIES = 8;

// Writer-preferring micro-batch barrier: uploads and reference writes run concurrently without
// blocking behind a 64-permit stop-the-world GC lock. Collection scans disk completely unlocked
// and only briefly coordinates per <=32-blob unlink batch.
let activeGuards = 0;
let drainWaiters: Array<Deferred.Deferred<void>> = [];
let unlinkingNow = false;
let unlinkDone: Deferred.Deferred<void> | undefined;
const gcBatchMutex = Semaphore.makeUnsafe(1);

const awaitGuardDrain = Effect.suspend(() => {
  if (activeGuards === 0) return Effect.void;
  const waiter = Deferred.makeUnsafe<void>();
  drainWaiters.push(waiter);
  return Deferred.await(waiter).pipe(
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        const index = drainWaiters.indexOf(waiter);
        if (index >= 0) drainWaiters.splice(index, 1);
      }),
    ),
  );
});

const releaseUnlinkGate = () => {
  unlinkingNow = false;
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
      while (unlinkingNow && unlinkDone !== undefined) {
        yield* Deferred.await(unlinkDone);
      }
      activeGuards += 1;
    }),
    () => effect,
    () =>
      Effect.sync(() => {
        activeGuards -= 1;
        if (activeGuards === 0 && drainWaiters.length > 0) {
          const waiters = drainWaiters;
          drainWaiters = [];
          for (const waiter of waiters) Deferred.doneUnsafe(waiter, Exit.void);
        }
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
 * unlink candidates is rechecked against SQLite only after active `withBlobRefGuard` writes drain.
 */
export const collectBlobGarbage = Effect.fn("BlobRefs.collectGarbage")(function* (options?: {
  readonly minAgeMs?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  const minAgeMs = Math.max(0, options?.minAgeMs ?? DEFAULT_MIN_AGE_MS);
  const deferIfBusy = minAgeMs > 0;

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

  const recheckReferenced = (candidateHashes: ReadonlyArray<string>) =>
    candidateHashes.length === 0
      ? Effect.succeed<ReadonlySet<string>>(new Set())
      : NodeSqliteClient.readOnly(
          sql<{ sha256: string }>`SELECT sha256 FROM avalon_blob_refs
            WHERE sha256 IN ${sql.in(candidateHashes)}
            UNION SELECT sha256 FROM avalon_memory_slots
            WHERE sha256 IN ${sql.in(candidateHashes)}
            UNION SELECT sha256 FROM avalon_memory_slot_versions
            WHERE sha256 IN ${sql.in(candidateHashes)}`,
        ).pipe(Effect.map((found): ReadonlySet<string> => new Set(found.map((row) => row.sha256))));

  const tryCloseGate = Effect.sync(() => {
    if (activeGuards > 0) return false;
    unlinkingNow = true;
    unlinkDone = Deferred.makeUnsafe<void>();
    return true;
  });

  const withUnlinkBatch = <A, E>(
    candidateHashes: ReadonlyArray<string>,
    unlink: (keepHashes: ReadonlySet<string>) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    gcBatchMutex.withPermits(1)(
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          let acquired = false;
          if (deferIfBusy) {
            // Check `activeGuards === 0` and close the gate in one synchronous step (zero yield
            // window for a guarded writer to slip in after the check).
            acquired = yield* tryCloseGate;
            if (!acquired) {
              yield* restore(Effect.yieldNow);
              acquired = yield* tryCloseGate;
            }
          } else {
            for (let attempts = 0; attempts <= MAX_QUIET_RETRIES; attempts += 1) {
              if (yield* tryCloseGate) {
                acquired = true;
                break;
              }
              if (attempts === MAX_QUIET_RETRIES) {
                unlinkingNow = true;
                unlinkDone = Deferred.makeUnsafe<void>();
                yield* restore(awaitGuardDrain).pipe(
                  Effect.onInterrupt(() => Effect.sync(releaseUnlinkGate)),
                );
                if (activeGuards === 0) {
                  acquired = true;
                } else {
                  releaseUnlinkGate();
                }
                break;
              }
              yield* restore(awaitGuardDrain);
            }
          }

          if (!acquired) {
            // Active uploads are running during a periodic sweep: defer this batch.
            return yield* restore(unlink(new Set(candidateHashes)));
          }

          return yield* Effect.ensuring(
            restore(
              Effect.gen(function* () {
                const stillReferenced = yield* recheckReferenced(candidateHashes).pipe(
                  // Fail closed on any read error: keep all candidates in this batch rather than
                  // risking deleting a referenced blob.
                  Effect.orElseSucceed((): ReadonlySet<string> => new Set(candidateHashes)),
                );
                return yield* unlink(stillReferenced);
              }),
            ),
            Effect.sync(releaseUnlinkGate),
          );
        }),
      ),
    );

  return yield* blobs.deleteUnreferenced(new Set(rows.map((row) => row.sha256)), {
    ...options,
    withUnlinkBatch,
  });
});
