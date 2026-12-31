import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonTriggerSettings } from "@t3tools/contracts/avalonTriggers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as AvalonTriggerScheduler from "./AvalonTriggerScheduler.ts";
import * as AvalonTriggerStore from "./AvalonTriggerStore.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { releaseCapRetries } from "../scheduled/wait.ts";
import { ownerZone } from "../work/recordRows.ts";
import { changingCompany } from "../work/companyHistory.ts";

/**
 * The company's clock. The morning brief, evening summary and owner check retired (K145): the
 * check-ins (`pulse/checkInSeeds.ts`) carry the briefs.
 */
const decodeSettings = Schema.decodeUnknownEffect(AvalonTriggerSettings);
/** The nightly memory pass until a company's row says otherwise: 3:00, all of it on Sunday. */
const NIGHTLY = { dream: "03:00", fullRebuildWeekday: 0 };

export class AvalonRoutinesError extends Schema.TaggedError<AvalonRoutinesError>()(
  "AvalonRoutinesError",
  {
    orgId: AvalonOrgId,
    cause: Schema.Defect(),
  },
) {}
export class AvalonRoutines extends Context.Service<
  AvalonRoutines,
  {
    readonly setTimeZone: (
      orgId: AvalonOrgId,
      timeZone: string,
    ) => Effect.Effect<void, AvalonRoutinesError>;
  }
>()("t3/avalon/triggers/routines/AvalonRoutines") {}

/** Saves the company's clock and moves its triggers with it, in one transaction. */
const clockWriter = (
  sql: SqlClient.SqlClient,
  refresh: Effect.Success<typeof AvalonRefreshObserver>,
  recompute: AvalonTriggerScheduler.AvalonTriggerScheduler["Service"]["recompute"],
) => ({
  setTimeZone: Effect.fn("AvalonRoutines.setTimeZone")((orgId: AvalonOrgId, zone: string) =>
    changingCompany(
      { orgId, by: null },
      Effect.gen(function* () {
        const before = yield* ownerZone(orgId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const { timeZone } = yield* decodeSettings({ ...NIGHTLY, orgId, timeZone: zone });
        // The retired columns take no default, so a first save fills them; nothing reads them.
        const [saved] = yield* sql<{ dream: string; fullRebuildWeekday: number }>`
            INSERT INTO avalon_trigger_settings (org_id, time_zone, dream, full_rebuild_weekday,
              morning_brief, evening_summary, owner_check_weekday, owner_check, quiet_hours_json)
            VALUES (${orgId}, ${timeZone}, ${NIGHTLY.dream}, ${NIGHTLY.fullRebuildWeekday},
              '08:30', '18:30', 1, '09:00', '{"from":"00:00","to":"00:00"}')
            ON CONFLICT (org_id) DO UPDATE SET time_zone = excluded.time_zone
            RETURNING dream, full_rebuild_weekday AS "fullRebuildWeekday"`;
        yield* refresh.touch(orgId, "timeZone");
        if (before !== timeZone) {
          yield* refresh.touch(orgId, "pulse");
          yield* refresh.touch(orgId, "moneyStatements");
          const queue = yield* Effect.serviceOption(AvalonEventQueue);
          if (Option.isSome(queue)) yield* queue.value.reconsiderBudget(orgId);
          else
            yield* sql`UPDATE avalon_events SET not_before = NULL, budget_deferred = 0
                WHERE org_id = ${orgId} AND state = 'queued' AND budget_deferred = 1`;
          yield* releaseCapRetries(sql, orgId);
        }
        yield* recompute(yield* decodeSettings({ ...saved, orgId, timeZone }));
      }),
    ).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.mapError(
        (cause) =>
          new AvalonRoutinesError({
            orgId,
            cause: SqlError.isSqlError(cause)
              ? toPersistenceSqlError("AvalonRoutines.setTimeZone")(cause)
              : cause,
          }),
      ),
    ),
  ),
});

/** The company's zone, as a person asked for it on a card or in words: needs no running lead. */
export const setCompanyZone = Effect.fn("AvalonRoutines.setCompanyZone")(function* (
  orgId: AvalonOrgId,
  timeZone: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* AvalonTriggerStore.make;
  yield* clockWriter(sql, yield* AvalonRefreshObserver, (settings) =>
    AvalonTriggerScheduler.recompute(settings).pipe(
      Effect.provideService(AvalonTriggerStore.AvalonTriggerStore, store),
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
  ).setTimeZone(orgId, timeZone);
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scheduler = yield* AvalonTriggerScheduler.AvalonTriggerScheduler;
  return AvalonRoutines.of(clockWriter(sql, yield* AvalonRefreshObserver, scheduler.recompute));
});
export const layer = Layer.effect(AvalonRoutines, make);
