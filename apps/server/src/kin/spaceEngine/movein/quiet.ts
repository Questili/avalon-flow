import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { markTold } from "../../pulse/told.ts";
import { validZone } from "../../triggers/quietHold.ts";
import { timeIn } from "../../work/money.ts";
import { waitFact } from "../waits/facts.ts";
import { EVERYTHING, readSpaceWaits } from "../waits/query.ts";

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late: the old app did. What becomes due from now on reminds as usual.
 */
export const startQuietly = Effect.fn("SpaceMovein.startQuietly")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly zone: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, now } = input;
  yield* sql`INSERT INTO kin_engine_wait_cursor (org_id, last_seq)
    SELECT ${orgId}, COALESCE(MAX(seq), 0) FROM kin_engine_changes WHERE org_id = ${orgId}
    ON CONFLICT (org_id) DO UPDATE SET last_seq = excluded.last_seq`;
  const people = yield* sql<{ id: string; zone: string | null }>`SELECT person_id AS id,
      time_zone AS zone FROM kin_people WHERE org_id = ${orgId} AND removed_at IS NULL`;
  let late = 0;
  // A thing is late on its holder's own clock.
  for (const [zone, some] of Map.groupBy(
    people,
    (one) => validZone(one.zone ?? undefined) ?? input.zone,
  )) {
    const here = new Set(some.map((one) => one.id));
    const moment = timeIn(now, zone).slice(0, 16);
    const waits = yield* readSpaceWaits({
      orgId,
      who: EVERYTHING,
      moment,
      dueBy: moment.slice(0, 10),
    });
    const mine = waits.filter((one) => one.state === "late" && here.has(one.holder));
    for (const [personId, items] of Map.groupBy(mine, (one) => one.holder)) {
      late += items.length;
      yield* markTold({
        orgId,
        personId,
        eventId: "movein",
        facts: items.map((one) => ({ ...waitFact(one, now, zone, ""), handled: null })),
        at: now,
        zone,
      });
    }
  }
  return late;
});
