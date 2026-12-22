import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { Who } from "../types.ts";
import { buildWaitStatement, loadLiveSpaces } from "../waits/query.ts";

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
  const live = yield* loadLiveSpaces(input.orgId);
  const kind = live?.c.kinds[input.kind];
  if (live === undefined || kind === undefined || !live.catalog.has(kind.name)) return [];
  const sql = yield* SqlClient.SqlClient;
  const hits: Array<LateHit> = [];
  for (const wait of kind.waits) {
    if (wait.until === undefined || (input.wait !== undefined && wait.name !== input.wait))
      continue;
    const open = buildWaitStatement(
      live.c,
      live.names,
      input.who,
      input.now,
      live.currencies,
      live.facts,
      kind,
      wait,
      input.recordId === undefined ? undefined : { recordId: input.recordId },
    );
    if (open === undefined) continue;
    const values: Array<unknown> = [...open.values];
    const bind = (value: string) => `?${values.push(value)}`;
    const key = `'late:' || w.id || ${bind(input.wait === undefined ? ":" : `:${wait.name}:`)} || w.by_val`;
    const late = `typeof(w.by_val) = 'text' AND w.by_val <> ''
      AND w.by_val < substr(${bind(input.now)}, 1, length(w.by_val))`;
    const fresh =
      input.unfired === undefined
        ? ""
        : `AND NOT EXISTS (SELECT 1 FROM kin_engine_trigger_fires f
            WHERE f.org_id = ${bind(input.orgId)} AND f.trigger_id = ${bind(input.unfired)}
              AND f.fire_key = ${key})`;
    hits.push(
      ...(yield* sql.unsafe<LateHit>(
        `SELECT w.id AS "recordId", w.by_val AS due, ${key} AS "fireKey"
          FROM (${open.text}) w WHERE ${late} ${fresh} ORDER BY w.by_val, w.id`,
        values,
      )),
    );
  }
  return hits;
});
