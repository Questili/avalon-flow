import type { AvalonOrgId, AvalonPersonId, AvalonRecordId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { docLook, docLookedAt } from "../docs/looks.ts";
import { notFound, workFailure } from "./recordRows.ts";
import { type AvalonViewer, projectOpensFor, seenBy } from "./teamView.ts";

export const lookedAt = Effect.fn("AvalonLooks.lookedAt")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ lookedAt: number }>`SELECT looked_at AS "lookedAt" FROM avalon_looks
    WHERE org_id = ${orgId} AND person_id = ${personId} AND record_id = ${recordId}`;
  if (row !== undefined) return row.lookedAt;
  return yield* docLookedAt(orgId, personId, recordId);
});

// Only the explicit screen RPC advances the mark. Preview and background reads share the same entry reads.
export const look = Effect.fn("AvalonLooks.look")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: AvalonRecordId,
  upTo: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const [isDoc] = yield* sql`SELECT 1 FROM avalon_docs
    WHERE org_id = ${orgId} AND record_id = ${recordId} LIMIT 1`.pipe(workFailure);
  if (isDoc !== undefined) return yield* docLook(orgId, personId, recordId, upTo, viewer);
  const now = yield* Clock.currentTimeMillis;
  const seen = seenBy(sql, viewer);
  const visible =
    viewer._tag === "people" ? sql`(${seen} OR ${projectOpensFor(sql, personId)})` : seen;
  const rows = yield* sql`INSERT INTO avalon_looks (org_id, person_id, record_id, looked_at)
    SELECT r.org_id, ${personId}, r.record_id, ${Math.min(upTo, now)}
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${visible}
    ON CONFLICT (org_id, person_id, record_id)
    DO UPDATE SET looked_at = MAX(avalon_looks.looked_at, excluded.looked_at)
    RETURNING looked_at`.pipe(workFailure);
  if (rows.length === 0) return yield* notFound("with that id");
});
