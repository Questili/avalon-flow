import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { validZone } from "../../triggers/quietHold.ts";
import { readVisibleWaits } from "../waits/query.ts";
import { ensureWaitTables, waitPhase } from "../waits/remind.ts";

/**
 * The first look for what is due must not tell people about years of finished work, nor remind them
 * of what was already late: the old app did. What becomes due from now on reminds as usual.
 */
export const startQuietly = Effect.fn("SpaceMovein.startQuietly")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly zone: string;
  readonly moment: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, now } = input;
  yield* ensureWaitTables();
  yield* sql`INSERT INTO kin_engine_wait_cursor (org_id, last_seq)
    SELECT ${orgId}, COALESCE(MAX(seq), 0) FROM kin_engine_changes WHERE org_id = ${orgId}
    ON CONFLICT (org_id) DO UPDATE SET last_seq = excluded.last_seq`;
  const waits = yield* readVisibleWaits({
    orgId,
    who: { id: "", owner: true, roles: [] },
    moment: input.moment,
  });
  let late = 0;
  for (const wait of waits) {
    if (wait.who === null || wait.by === undefined) continue;
    const [person] = yield* sql<{ zone: string | null }>`SELECT time_zone AS zone FROM kin_people
      WHERE org_id = ${orgId} AND person_id = ${wait.who} AND removed_at IS NULL`;
    if (person === undefined) continue;
    if (waitPhase(wait.by, now, validZone(person.zone) ?? input.zone) !== "late") continue;
    late += 1;
    yield* sql`INSERT INTO kin_engine_wait_reminders
        (org_id, record_id, wait_name, person_id, due_key, phase, phase_rank, sent_at)
      VALUES (${orgId}, ${wait.recordId}, ${wait.wait}, ${wait.who}, ${wait.by}, 'late', 3, ${now})
      ON CONFLICT DO NOTHING`;
  }
  return late;
});
