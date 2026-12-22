import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { markOutside, outsideStamp, stampEvent } from "../../lead/OutsideContent.ts";
import type { Outcome, SpaceStore, Who } from "../types.ts";

const idsJson = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

/**
 * Where a record keeps the stamp of the turn that wrote it. An act writes a record once, so the
 * record's newest change up to `seq` is the one that turn made.
 */
export const changeKey = (id: string, seq: number) => `space-change:${id}:${seq}`;

/** Keeps with every record an act wrote what its turn had read from outside. In the act's transaction. */
export const stampWritten = Effect.fn("SpaceOutside.stampWritten")(function* (
  orgId: KinOrgId,
  wakeupId: string,
  done: Extract<Outcome, { readonly ok: true }>,
) {
  const stamp = yield* outsideStamp({ orgId, wakeupId });
  for (const { id } of done.wrote) yield* stampEvent(orgId, changeKey(id, done.seq), stamp);
});

/**
 * The stamps behind what these records say now, as this person reads them: a value written over
 * since no longer counts. With `past`, also behind what they said before.
 */
export const outsideIn = Effect.fn("SpaceOutside.in")(function* (
  store: SpaceStore,
  orgId: KinOrgId,
  who: Who,
  ids: ReadonlyArray<string>,
  past = false,
) {
  const sql = yield* SqlClient.SqlClient;
  const found = yield* sql<{ id: string; key: string; stamp: string }>`
    SELECT one.value AS id, o.event_id AS "key", o.outside_from AS stamp
    FROM json_each(${idsJson([...new Set(ids)])}) one
    JOIN kin_event_outside o ON o.org_id = ${orgId}
      AND o.event_id >= 'space-change:' || one.value || ':'
      AND o.event_id < 'space-change:' || one.value || ';'
    ORDER BY one.key, o.event_id`;
  const stamps = new Set<string>();
  for (const [id, marks] of Map.groupBy(found, (one) => one.id)) {
    const changes = (yield* store.history(orgId, who, id)) ?? [];
    for (const { key, stamp } of marks) {
      const seq = Number(key.slice(key.lastIndexOf(":") + 1));
      const at = changes.findLastIndex((change) => change.seq <= seq);
      const wrote = Object.entries(changes[at]?.became ?? {}).filter(
        ([name, value]) => name !== "stage" && value !== null && value !== "",
      );
      const later = changes.slice(at + 1);
      if (wrote.some(([name]) => past || !later.some((change) => name in change.became)))
        stamps.add(stamp);
    }
  }
  return [...stamps];
});

/** Marks the turn for outside words these records show it. Before they reach it. */
export const markShown = Effect.fn("SpaceOutside.markShown")(function* (
  turn: { readonly orgId: KinOrgId; readonly wakeupId: string },
  store: SpaceStore,
  who: Who,
  ids: ReadonlyArray<string>,
  past = false,
) {
  for (const stamp of yield* outsideIn(store, turn.orgId, who, ids, past))
    yield* markOutside(turn, stamp, undefined, "wakeup");
});
