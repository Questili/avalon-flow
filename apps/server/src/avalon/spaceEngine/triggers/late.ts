import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { inside, type CKind, type Node } from "../lang.ts";
import { addDate } from "../reader.ts";
import type { Who } from "../types.ts";
import { readSpaceWaits } from "../waits/query.ts";

export type LateHit = {
  readonly recordId: string;
  readonly due: string;
  /** Whom it waits on, and by which of the kind's waits. */
  readonly holders: ReadonlyArray<string>;
  readonly wait: string;
  /** Names this record's lateness for one due date, so it is told once. */
  readonly fireKey: string;
};
const encodeKeys = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/** The last day a date may fall on to count now: late means past it, `days` further on or before it. */
export const lastDueDay = (today: string, days: number | undefined) =>
  addDate(today, -(days ?? 1), "days") ?? today;

// Only a change to the record can open or close these waits. Formulas, roles and
// clock-dependent conditions keep the ordinary minute-by-minute evaluation.
const recordOnly = (node: Node | undefined): boolean =>
  node === undefined ||
  (["stage", "field", "lit", "cmp", "in", "and", "or", "not", "blank"].includes(node.op) &&
    inside(node).every(recordOnly));

export const fixedWaits = (kind: CKind, wait: string | undefined) =>
  recordOnly(kind.done) &&
  kind.waits.every(
    (one) =>
      one.until === undefined ||
      (wait !== undefined && one.name !== wait) ||
      (one.until.op === "field" && one.who?.op === "field" && recordOnly(one.while)),
  );

/**
 * Records of a kind that are late now, or due soon, as "Waiting on you" reads them and only as far
 * as `who` sees. With `unfired`, those this trigger has not dealt with yet.
 */
export const lateWindow = Effect.fn("SpaceTriggers.readLate")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly kind: string;
  readonly wait?: string | undefined;
  readonly days?: number | undefined;
  readonly now: string;
  readonly recordId?: string;
  readonly unfired?: string;
}) {
  const { orgId, who, kind, wait, days, now } = input;
  const today = now.slice(0, 10);
  const items = yield* readSpaceWaits({
    orgId,
    who,
    moment: now,
    kinds: new Set([kind]),
    // Without `days`, a time earlier today is late already.
    dueBy: days === undefined ? today : lastDueDay(today, days),
    ...(input.recordId === undefined ? {} : { ids: [input.recordId] }),
  });
  // A timed wait becomes late the minute after its due time. Dates and day offsets
  // can only cross at the next change of the company's day.
  let through = `${today}T23:59`;
  const hits = new Map<string, LateHit>();
  for (const item of items) {
    if (item.by === null || (wait !== undefined && item.wait !== wait)) continue;
    if (days === undefined && item.state !== "late") {
      if (item.by.length > 10 && item.by < through) through = item.by;
      continue;
    }
    const fireKey = [
      "late",
      item.id,
      ...(days === undefined ? [] : [`${days}d`]),
      ...(wait === undefined ? [] : [wait]),
      item.by,
    ].join(":");
    if (!hits.has(fireKey))
      hits.set(fireKey, {
        recordId: item.id,
        due: item.by,
        holders: item.holders,
        wait: item.wait,
        fireKey,
      });
  }
  if (input.unfired !== undefined && hits.size > 0) {
    const sql = yield* SqlClient.SqlClient;
    const fired = yield* sql<{ key: string }>`SELECT fire_key AS "key"
      FROM avalon_engine_trigger_fires WHERE org_id = ${orgId} AND trigger_id = ${input.unfired}
        AND fire_key IN (SELECT value FROM json_each(${encodeKeys([...hits.keys()])}))`;
    for (const { key } of fired) hits.delete(key);
  }
  const sorted = [...hits.values()].toSorted(
    (a, b) => a.due.localeCompare(b.due) || a.recordId.localeCompare(b.recordId),
  );
  return { hits: sorted, through };
});

export const readLate = (input: Parameters<typeof lateWindow>[0]) =>
  Effect.map(lateWindow(input), ({ hits }) => hits);
