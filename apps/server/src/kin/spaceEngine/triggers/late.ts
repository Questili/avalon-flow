import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { Who } from "../types.ts";
import { readSpaceWaits } from "../waits/query.ts";

const encodeKeys = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

export type LateHit = {
  readonly recordId: string;
  readonly due: string;
  /** Names this record's lateness for one due date, so it is told once. */
  readonly fireKey: string;
};

/**
 * Records of a kind that are late now, by the same read "Waiting on you" uses and only as far as
 * `who` sees. With `unfired`, those this trigger has not dealt with yet.
 */
export const readLate = Effect.fn("SpaceTriggers.readLate")(function* (input: {
  readonly orgId: string;
  readonly who: Who;
  readonly kind: string;
  readonly wait?: string | undefined;
  readonly now: string;
  readonly recordId?: string;
  readonly unfired?: string;
}) {
  const { orgId, unfired, wait } = input;
  const hits = (yield* readSpaceWaits({
    orgId,
    who: input.who,
    moment: input.now,
    dueBy: input.now.slice(0, 10),
    kinds: new Set([input.kind]),
    ids: input.recordId === undefined ? undefined : [input.recordId],
  })).flatMap((item): ReadonlyArray<LateHit> => {
    if (item.by === null || item.state !== "late") return [];
    if (wait !== undefined && item.wait !== wait) return [];
    const between = wait === undefined ? ":" : `:${wait}:`;
    return [{ recordId: item.id, due: item.by, fireKey: `late:${item.id}${between}${item.by}` }];
  });
  if (unfired === undefined || hits.length === 0) return hits;
  const sql = yield* SqlClient.SqlClient;
  const fired = new Set(
    (yield* sql<{ key: string }>`SELECT fire_key AS key FROM kin_engine_trigger_fires
      WHERE org_id = ${orgId} AND trigger_id = ${unfired}
        AND fire_key IN (SELECT value FROM json_each(${encodeKeys(hits.map((hit) => hit.fireKey))}))`).map(
      ({ key }) => key,
    ),
  );
  return hits.filter((hit) => !fired.has(hit.fireKey));
});
