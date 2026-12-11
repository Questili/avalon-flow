import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as BlobStore from "./BlobStore.ts";

export type BlobRefKind = "file" | "doc" | "attachment";

/** Records that `refKey` keeps the blob `sha256`, so garbage collection leaves it. */
export const recordBlobRef = Effect.fn("BlobRefs.record")(function* (ref: {
  readonly orgId: KinOrgId;
  readonly kind: BlobRefKind;
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly scopeId: string | null;
}) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`INSERT INTO kin_blob_refs (org_id, ref_kind, ref_key, sha256, scope_id, bytes, made_at)
    VALUES (${ref.orgId}, ${ref.kind}, ${ref.key}, ${ref.sha256}, ${ref.scopeId}, ${ref.bytes},
      ${now})
    ON CONFLICT (org_id, ref_kind, ref_key, sha256) DO UPDATE SET scope_id = excluded.scope_id`;
});

/**
 * Deletes blobs no row names. A file's reference lapses once neither the file nor a restore copy
 * holds those bytes. The store is the host's, so every company's references count; a blob put
 * moments ago and not yet referenced is kept by the store's grace window.
 */
export const collectBlobGarbage = Effect.fn("BlobRefs.collectGarbage")(function* (options?: {
  readonly minAgeMs?: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const blobs = yield* BlobStore.BlobStore;
  // oxlint-disable-next-line t3code/kin-file-reads -- only whether a row still holds these bytes; shown to no one.
  yield* sql`DELETE FROM kin_blob_refs WHERE ref_kind = 'file'
    AND NOT EXISTS (SELECT 1 FROM kin_files f WHERE f.org_id = kin_blob_refs.org_id
      AND f.file_id = kin_blob_refs.ref_key AND f.sha256 = kin_blob_refs.sha256)
    AND NOT EXISTS (SELECT 1 FROM kin_file_copies c WHERE c.org_id = kin_blob_refs.org_id
      AND c.sha256 = kin_blob_refs.sha256)`;
  const rows = yield* sql<{ sha256: string }>`SELECT DISTINCT sha256 FROM kin_blob_refs
    UNION SELECT sha256 FROM kin_memory_slots
    UNION SELECT sha256 FROM kin_memory_slot_versions`;
  return yield* blobs.deleteUnreferenced(new Set(rows.map((row) => row.sha256)), options);
});
