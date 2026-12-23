import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { DAY_MS } from "../../durations.ts";

const HELD_ALERT_WINDOW = 30 * DAY_MS;

/** Bank mails set aside before feeds took them over still go once they are a month old. */
export const pruneHeldAlerts = Effect.fn("AvalonBankSenders.pruneHeld")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM avalon_bank_alerts WHERE outcome = 'held'
    AND sent_at < ${now - HELD_ALERT_WINDOW}`;
});
