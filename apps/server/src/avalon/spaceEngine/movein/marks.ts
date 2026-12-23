import type { AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { stampEvent } from "../../lead/OutsideContent.ts";
import type { BroughtOver } from "../compare/bringOver.ts";
import { changeKey } from "../build/outside.ts";

/**
 * For each old entry an agent wrote after reading something from outside, where it came from.
 * One a person has since rewritten is trusted again, and isn't here.
 */
export const outsideMarks = Effect.fn("SpaceMovein.outsideMarks")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; stamp: string }>`SELECT DISTINCT
      c.record_id AS "recordId", o.outside_from AS stamp
    FROM avalon_record_changes c
    JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
    JOIN avalon_event_outside o ON o.org_id = c.org_id
      AND o.event_id = 'record-change:' || c.record_id || ':' || c.seq
    WHERE c.org_id = ${orgId} AND c.actor_kind = 'agent'
      AND c.seq > COALESCE(r.outside_cleared_seq, 0)
    ORDER BY c.record_id, c.seq`;
  return new Map(
    [...Map.groupBy(rows, (row) => row.recordId)].map(([id, all]) => [id, all[0]!.stamp]),
  );
});

/**
 * Marks every change of the records made from those entries, so agents go on not trusting them. The
 * old log can't say which words of a record came from outside, so all of them count until rewritten.
 */
export const carryMarks = Effect.fn("SpaceMovein.carryMarks")(function* (
  orgId: AvalonOrgId,
  brought: BroughtOver,
  marks: ReadonlyMap<string, string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const marked: Array<string> = [];
  for (const rec of brought.records) {
    const stamp = marks.get(rec.from.recordId);
    if (stamp === undefined) continue;
    marked.push(rec.id);
    for (const { seq } of yield* sql<{ seq: number }>`SELECT c.seq FROM avalon_engine_changes c
        JOIN avalon_engine_ids i ON i.rid = c.rid WHERE i.org_id = ${orgId} AND i.id = ${rec.id}`)
      yield* stampEvent(orgId, changeKey(rec.id, seq), stamp);
  }
  return marked;
});
