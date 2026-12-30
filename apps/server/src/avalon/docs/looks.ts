import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { notFound, workFailure } from "../work/recordRows.ts";
import { type AvalonViewer } from "../work/teamView.ts";
import { docSeenBy } from "./access.ts";

/** When this person last looked at doc `recordId`, or null if never. */
export const docLookedAt = Effect.fn("AvalonDocLooks.lookedAt")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    lookedAt: number;
  }>`SELECT looked_at AS "lookedAt" FROM avalon_doc_looks
    WHERE org_id = ${orgId} AND person_id = ${personId} AND record_id = ${recordId}`;
  return row?.lookedAt ?? null;
});

/** Advances this person's looked-at mark on a doc they can see; returns true if the id is a doc. */
export const docLook = Effect.fn("AvalonDocLooks.look")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  recordId: AvalonRecordId,
  upTo: number,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const rows = yield* sql`INSERT INTO avalon_doc_looks (org_id, person_id, record_id, looked_at)
    SELECT r.org_id, ${personId}, r.record_id, ${Math.min(upTo, now)}
    FROM avalon_docs r WHERE r.org_id = ${orgId} AND r.record_id = ${recordId}
      AND ${docSeenBy(sql, viewer)}
    ON CONFLICT (org_id, person_id, record_id)
    DO UPDATE SET looked_at = MAX(avalon_doc_looks.looked_at, excluded.looked_at)
    RETURNING looked_at`.pipe(workFailure);
  if (rows.length === 0) return yield* notFound("with that id");
});
