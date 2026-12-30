import type { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonQualityDailyInput,
  AvalonQualityDailyResult,
} from "@t3tools/contracts/avalonHostCare";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { dailyWindow } from "./dailyWindow.ts";

type QualityEvent =
  | [kind: "checkin_duplicate" | "unread_checkin_backoff", ok: boolean]
  | [kind: "dream_settled", ok: boolean, detail: { landed: number; dropped: number }]
  | [
      kind: "coding_key_tool",
      ok: boolean,
      detail: { tool: string; ok: boolean; errorReason?: AvalonChatError["reason"] },
    ];

const encodeDetail = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const recordQualityEvent = Effect.fn("AvalonQualityDaily.record")(function* (
  orgId: AvalonOrgId,
  ...[kind, ok, detail]: QualityEvent
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* Clock.currentTimeMillis;
  // A check-in can still own the writer. Don't wait for it or let a detached write
  // inherit a transaction whose lifetime ends with the caller.
  yield* Effect.gen(function* () {
    const json = detail === undefined ? null : yield* encodeDetail(detail);
    yield* sql`INSERT INTO avalon_quality_events (org_id, at, kind, ok, detail_json)
      VALUES (${orgId}, ${at}, ${kind}, ${ok ? 1 : 0}, ${json})`;
  }).pipe(
    Effect.updateContext((context: Context.Context<never>) =>
      Context.omit(sql.transactionService)(context),
    ),
    Effect.provideService(NodeSqliteClient.ReadOnly, undefined),
    Effect.catchCause(() =>
      Effect.logWarning("Avalon Flow couldn't record a quality event", { kind }),
    ),
    Effect.forkDetach({ startImmediately: true }),
  );
});

export class AvalonQualityDaily extends Context.Service<
  AvalonQualityDaily,
  {
    readonly day: (
      input: AvalonQualityDailyInput & { readonly orgId: AvalonOrgId },
    ) => Effect.Effect<AvalonQualityDailyResult, SqlError.SqlError>;
  }
>()("t3/avalon/host/qualityDaily/AvalonQualityDaily") {}

const rate = (count: number, total: number) => (total === 0 ? null : count / total);

const readDay = Effect.fn("AvalonQualityDaily.readDay")(function* (
  orgId: AvalonOrgId,
  requested: string | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const { localDate, from, until } = yield* dailyWindow(
    orgId,
    requested,
    yield* Clock.currentTimeMillis,
  );
  const rows = yield* sql<{
    totalWakeups: number;
    skippedWakeups: number;
    outsideTaintBlocks: number;
    totalTells: number;
    repeatTells: number;
    totalRuns: number;
    succeeded: number;
    checkinDuplicates: number;
    unreadCheckinBackoffs: number;
    landedItems: number;
    droppedItems: number;
    totalCalls: number;
    erroredCalls: number;
  }>`
    WITH wakes AS (
      SELECT COUNT(*) AS totalWakeups, COUNT(*) FILTER (WHERE ending = 'skipped') AS skippedWakeups
      FROM avalon_wakeups WHERE org_id = ${orgId} AND started_at >= ${from} AND started_at < ${until}
    ), blocks AS (
      SELECT COUNT(*) AS outsideTaintBlocks FROM avalon_gate_hits
      WHERE org_id = ${orgId} AND at >= ${from} AND at < ${until}
        AND rule IN ('session.outside', 'tool.outside', 'tool.outside_work', 'level.outside_ask')
    ), tells AS (
      SELECT COALESCE(SUM(n), 0) AS totalTells, COALESCE(SUM(n - 1), 0) AS repeatTells
      FROM (SELECT COUNT(*) AS n FROM avalon_pulse_told
        WHERE org_id = ${orgId} AND told_at >= ${from} AND told_at < ${until}
        GROUP BY person_id, fact_key)
    ), dreams AS (
      SELECT COUNT(*) AS totalRuns, COUNT(*) FILTER (WHERE status = 'succeeded') AS succeeded
      FROM avalon_dream_runs WHERE org_id = ${orgId} AND ended_at >= ${from} AND ended_at < ${until}
    ), events AS (
      SELECT COUNT(*) FILTER (WHERE kind = 'checkin_duplicate') AS checkinDuplicates,
        COUNT(*) FILTER (WHERE kind = 'unread_checkin_backoff') AS unreadCheckinBackoffs,
        COALESCE(SUM(json_extract(detail_json, '$.landed')) FILTER (WHERE kind = 'dream_settled'), 0) AS landedItems,
        COALESCE(SUM(json_extract(detail_json, '$.dropped')) FILTER (WHERE kind = 'dream_settled'), 0) AS droppedItems,
        COUNT(*) FILTER (WHERE kind = 'coding_key_tool') AS totalCalls,
        COUNT(*) FILTER (WHERE kind = 'coding_key_tool' AND ok = 0) AS erroredCalls
      FROM avalon_quality_events WHERE org_id = ${orgId} AND at >= ${from} AND at < ${until}
    )
    SELECT * FROM wakes CROSS JOIN blocks CROSS JOIN tells CROSS JOIN dreams CROSS JOIN events`;
  const counts = rows[0]!;
  // A suppressed check-in is one duplicate attempt with no corresponding told row.
  return {
    localDate,
    ...counts,
    skippedWakeupRate: rate(counts.skippedWakeups, counts.totalWakeups),
    outsideTaintBlockRate: rate(counts.outsideTaintBlocks, counts.totalWakeups),
    duplicateBriefRate: rate(
      counts.checkinDuplicates + counts.repeatTells,
      counts.checkinDuplicates + counts.totalTells,
    ),
    dreamSuccessRate: rate(counts.succeeded, counts.totalRuns),
    dreamItemDropRate: rate(counts.droppedItems, counts.landedItems + counts.droppedItems),
    codingKeyToolErrorRate: rate(counts.erroredCalls, counts.totalCalls),
  };
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const day: AvalonQualityDaily["Service"]["day"] = Effect.fn("AvalonQualityDaily.day")(
    ({ orgId, localDate }) =>
      NodeSqliteClient.readOnly(
        sql.withTransaction(
          readDay(orgId, localDate).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        ),
      ),
  );
  return AvalonQualityDaily.of({ day });
});

export const layer = Layer.effect(AvalonQualityDaily, make);
