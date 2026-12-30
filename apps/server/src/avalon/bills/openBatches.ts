import type { AvalonBillBatchId } from "@t3tools/contracts/avalonBills";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevelSql } from "../people/AvalonAccess.ts";

/** A bill a person still has to look at: read and not kept, a duplicate, or unreadable. */
export const needsPersonSql = `(b.dismissed_at IS NULL
  AND json_type(b.read_json) IS NOT 'array' AND b.record_id IS NULL
  AND b.state IN ('read', 'duplicate', 'unreadable'))`;

/**
 * The batches still holding a bill for this owner-level person to decide on, oldest first: those
 * they added, and those whose adder may no longer decide, which would otherwise wait on nobody.
 */
export const openBatchesFor = Effect.fn("AvalonBills.openBatchesFor")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ batchId: AvalonBillBatchId; addedAt: number; bills: number }>`
    SELECT b.batch_id AS "batchId", MIN(b.added_at) AS "addedAt", COUNT(*) AS bills
    FROM avalon_bill_reads b
    WHERE b.org_id = ${orgId} AND ${sql.literal(needsPersonSql)}
      AND (b.added_by_person_id = ${personId}
        OR NOT ${sql.literal(ownerLevelSql("b.org_id", "b.added_by_person_id"))})
    GROUP BY b.batch_id ORDER BY MIN(b.added_at), b.batch_id`;
});
