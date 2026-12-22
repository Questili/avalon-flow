import * as Effect from "effect/Effect";

import type { Who } from "../types.ts";
import { readLateWaits } from "../waits/query.ts";

export type LateHit = {
  readonly recordId: string;
  readonly due: string;
  /** Names this record's lateness for one due date, so it is told once. */
  readonly fireKey: string;
};

/**
 * Records of a kind that are late now, by the same SQL "Waiting on you" reads and only as far as
 * `who` sees. With `unfired`, those this trigger has not dealt with yet, so a tick reads no others.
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
  const { orgId, unfired } = input;
  const between = (wait: string) => (input.wait === undefined ? ":" : `:${wait}:`);
  const hits = yield* readLateWaits({
    orgId,
    who: input.who,
    moment: input.now,
    kind: input.kind,
    wait: input.wait,
    ids: input.recordId === undefined ? undefined : [input.recordId],
    also: ({ id, by, wait }, bind) =>
      unfired !== undefined &&
      `NOT EXISTS (SELECT 1 FROM kin_engine_trigger_fires f
        WHERE f.org_id = ${bind(orgId)} AND f.trigger_id = ${bind(unfired)}
          AND f.fire_key = 'late:' || ${id} || ${bind(between(wait))} || ${by})`,
  });
  return hits.map(({ id, by, wait }): LateHit => ({
    recordId: id,
    due: by,
    fireKey: `late:${id}${between(wait)}${by}`,
  }));
});
