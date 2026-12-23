import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { EVERYTHING, readSpaceWaits } from "./query.ts";
import { waitAboutKey } from "./tell.ts";

type Reminder = { readonly personId: string; readonly key: string };

const recordOf = (key: string) => key.split(":").slice(1, 3).join(":");

/** Of these reminders, those that no longer wait on whoever was reminded. */
const over = Effect.fn("SpaceWaits.over")(function* (
  orgId: AvalonOrgId,
  moment: string,
  sent: ReadonlyArray<Reminder>,
) {
  if (sent.length === 0) return [];
  const waiting = new Map(
    (yield* readSpaceWaits({
      orgId,
      who: EVERYTHING,
      moment,
      ids: [...new Set(sent.map((one) => recordOf(one.key)))],
    })).map((item) => [waitAboutKey(item.id, item.wait), item.holders]),
  );
  return sent.filter(({ key, personId }) => !waiting.get(key)?.includes(personId));
});

/** The reminders phones still show that nothing stands behind any more, by what they were about. */
export const overReminders = Effect.fn("SpaceWaits.overReminders")(function* (
  orgId: AvalonOrgId,
  moment: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const shown = yield* sql<Reminder>`SELECT DISTINCT s.person_id AS "personId", a.key
    FROM avalon_push_about a JOIN avalon_push_sent s ON s.org_id = a.org_id AND s.message_id = a.ref
    WHERE a.org_id = ${orgId} AND substr(a.key, 1, 12) = 'engine-wait:' AND s.withdrawn_at IS NULL`;
  return [...new Set((yield* over(orgId, moment, shown)).map((one) => one.key))];
});

/** Whether anything a reminder named still waits on them. */
export const stillWaits = Effect.fn("SpaceWaits.stillWaits")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  keys: ReadonlyArray<string>,
) {
  const moment = timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
  const sent = keys.map((key) => ({ personId, key }));
  return (yield* over(orgId, moment, sent)).length < sent.length;
});
