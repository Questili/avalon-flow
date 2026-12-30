import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

import { backgroundLoopsEnabled } from "../backgroundLoops.ts";
import { DAY_MS, WEEK_MS } from "../durations.ts";

/** How long history stays after its wake-up ended, and how much one pass deletes. */
const KEEP = Duration.days(90);
const BATCH = 5_000;
const BATCHES = 20;

/**
 * A wake-up's tool-call receipts are only read while it runs (`resolveLead` and recovery gate on
 * `status = 'running'`); only live personal schedules and reminders still need their binding.
 */
export const prune = Effect.fn("AvalonRetention.prune")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const before = now - Duration.toMillis(KEEP);
  for (let batch = 0; batch < BATCHES; batch++) {
    // A scheduler scan over every org, bounded by the batch size.
    const gone = yield* sql`DELETE FROM avalon_lead_tool_calls WHERE rowid IN (
        SELECT c.rowid FROM avalon_lead_tool_calls c JOIN avalon_wakeups w
          ON w.org_id = c.org_id AND w.wakeup_id = c.wakeup_id
        WHERE w.status <> 'running' AND w.ended_at < ${before}
          AND NOT (c.call_key LIKE 'personal-schedule:%' AND EXISTS (
            SELECT 1 FROM avalon_schedules s
            WHERE s.org_id = c.org_id AND s.said_by = c.request_hash AND s.deleted_at IS NULL
              AND c.call_key = 'personal-schedule:' || s.schedule_id || ':' || s.source_event))
          AND NOT (c.call_key LIKE 'personal-deferral:%' AND EXISTS (
            SELECT 1 FROM avalon_deferral_runs d
            WHERE d.org_id = c.org_id AND d.state IN ('armed', 'snoozed')
              AND substr(c.call_key, 1, length('personal-deferral:') + length(d.item_id) + 1)
                = 'personal-deferral:' || d.item_id || ':'))
        ORDER BY c.rowid LIMIT ${BATCH})
      RETURNING 1`;
    if (gone.length < BATCH) break;
  }
  // Daily upkeep for every org, oldest blocks first.
  for (let batch = 0; batch < BATCHES; batch++) {
    const gone = yield* sql`DELETE FROM avalon_gate_hits WHERE rowid IN (
      SELECT rowid FROM avalon_gate_hits WHERE at < ${now - WEEK_MS}
      ORDER BY at, rowid LIMIT ${BATCH}) RETURNING 1`;
    if (gone.length < BATCH) break;
  }
  for (let batch = 0; batch < BATCHES; batch++) {
    const gone = yield* sql`DELETE FROM avalon_quality_events WHERE id IN (
      SELECT id FROM avalon_quality_events WHERE at < ${now - 30 * DAY_MS}
      ORDER BY id LIMIT ${BATCH}) RETURNING 1`;
    if (gone.length < BATCH) break;
  }
  // What a tap, an agent's turn, a key or an undo was answered. The rest are kept: an import is read
  // again to be undone, and what came from mail, a bill or a feed may come again at any time.
  for (let batch = 0; batch < BATCHES; batch++) {
    const gone = yield* sql`DELETE FROM avalon_engine_requests WHERE (org_id, request_id) IN (
      SELECT org_id, request_id FROM avalon_engine_requests WHERE at < ${before}
        AND substr(request_id, 1, instr(request_id, ',')) IN ('["rpc",', '["turn",', '["key",', '["undo",')
      ORDER BY at LIMIT ${BATCH}) RETURNING 1`;
    if (gone.length < BATCH) break;
  }
  // Loaded here: the command line opens this database too, and must not load the whole app for it.
  const [{ pruneBell }, { prunePushSent }] = yield* Effect.promise(() =>
    Promise.all([import("../bell/bell.ts"), import("../push/AvalonPushTopics.ts")]),
  );
  yield* pruneBell(before);
  // What pushes told each person of keeps 7 days (`push/AvalonPushTopics.ts`).
  yield* prunePushSent(yield* Clock.currentTimeMillis);
  // The scheduled prune spans every org; the age index keeps each write batch small.
  for (let batch = 0; batch < BATCHES; batch++) {
    const gone = yield* sql`DELETE FROM avalon_push_outcomes WHERE seq IN (
      SELECT seq FROM avalon_push_outcomes WHERE at < ${now - WEEK_MS}
      ORDER BY at, seq LIMIT ${BATCH}) RETURNING 1`;
    if (gone.length < BATCH) break;
  }
});

/** Pruned at start and daily. */
export const schedule = Effect.flatMap(backgroundLoopsEnabled, (enabled) =>
  enabled
    ? prune().pipe(
        Effect.catchCause((cause) => Effect.logWarning("Avalon retention prune failed", { cause })),
        Effect.repeat(Schedule.spaced(Duration.days(1))),
        Effect.forkScoped,
        Effect.asVoid,
      )
    : Effect.void,
);
