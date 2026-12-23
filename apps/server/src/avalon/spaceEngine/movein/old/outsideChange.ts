import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { renderSource } from "../../../lead/OutsideContent.ts";

/** The first agent change that wrote or edited `recordId` after reading outside text, if still active. */
export const firstOutsideChange = Effect.fn("AvalonOutsideContent.firstOutsideChange")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [first] = yield* sql<{
    kind: string;
    source: string;
  }>`SELECT c.kind, o.outside_from AS source
    FROM avalon_record_changes c
    JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    JOIN avalon_event_outside o ON o.org_id = c.org_id
      AND o.event_id = 'record-change:' || c.record_id || ':' || c.seq
    WHERE c.org_id = ${orgId} AND c.record_id = ${recordId} AND c.actor_kind = 'agent'
      AND c.seq > COALESCE(r.outside_cleared_seq, 0)
    ORDER BY c.seq LIMIT 1`;
  return first;
});

/** The first change an agent made after an outside read, as a person reads it. */
export const entryAfterReading = Effect.fn("AvalonOutsideContent.entryAfterReading")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  detailed = false,
  reader?: string,
) {
  const first = yield* firstOutsideChange(orgId, recordId);
  return first === undefined
    ? undefined
    : { made: first.kind === "created", source: renderSource(first.source, detailed, reader) };
});
