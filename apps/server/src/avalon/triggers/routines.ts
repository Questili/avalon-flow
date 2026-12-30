import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonLeadRoutine } from "@t3tools/contracts/avalonLead";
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
import { reholdEveryoneAfter } from "./quietHold.ts";
import { AVALON_NO_QUIET_HOURS } from "./quietHours.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { releaseCapRetries } from "../scheduled/wait.ts";
import { ownerZone } from "../work/recordRows.ts";

/**
 * The company's clock and the retired routines' Stop hooks. The morning brief, evening summary
 * and owner check retired (K145): the check-ins (`pulse/checkInSeeds.ts`) carry the briefs.
 */
const decodeSettings = Schema.decodeUnknownEffect(AvalonTriggerSettings);
const decodeQuietHours = Schema.decodeUnknownEffect(
  Schema.fromJsonString(AvalonTriggerSettings.fields.quietHours),
);
const encodeQuietHours = Schema.encodeEffect(
  Schema.fromJsonString(AvalonTriggerSettings.fields.quietHours),
);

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
    readonly isEnabled: (
      orgId: AvalonOrgId,
      routine: AvalonLeadRoutine,
    ) => Effect.Effect<boolean, AvalonRoutinesError>;
    readonly configure: (
      settings: AvalonTriggerSettings,
    ) => Effect.Effect<void, AvalonRoutinesError>;
    /** Keeps the other settings, so an unconfigured org gets the defaults in the new zone. */
    readonly setTimeZone: (
      orgId: AvalonOrgId,
      timeZone: string,
    ) => Effect.Effect<void, AvalonRoutinesError>;
    readonly pauseAll: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonRoutinesError>;
    readonly resumeAll: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonRoutinesError>;
  }
>()("t3/avalon/triggers/routines/AvalonRoutines") {}

const wrap = <A, E, R>(orgId: AvalonOrgId, effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.mapError((cause) => new AvalonRoutinesError({ orgId, cause })));
const isRoutinesError = Schema.is(AvalonRoutinesError);

/** Saves the company's clock and moves its triggers with it, in one transaction. */
const clockWriter = (
  sql: SqlClient.SqlClient,
  refresh: Effect.Success<typeof AvalonRefreshObserver>,
  recompute: AvalonTriggerScheduler.AvalonTriggerScheduler["Service"]["recompute"],
) => {
  const settingsFor = Effect.fn("AvalonRoutines.settingsFor")(function* (
    orgId: AvalonOrgId,
    timeZone: string,
  ) {
    const [row] = yield* sql<{
      morning_brief: string;
      evening_summary: string;
      dream: string;
      full_rebuild_weekday: number;
      owner_check_weekday: number;
      owner_check: string;
      quiet_hours_json: string;
    }>`SELECT * FROM avalon_trigger_settings WHERE org_id = ${orgId} ORDER BY org_id`;
    return yield* decodeSettings(
      row === undefined
        ? {
            orgId,
            timeZone,
            morningBrief: "08:30",
            eveningSummary: "18:30",
            dream: "03:00",
            fullRebuildWeekday: 0,
            ownerCheckWeekday: 1,
            ownerCheck: "09:00",
            quietHours: AVALON_NO_QUIET_HOURS,
          }
        : {
            orgId,
            timeZone,
            morningBrief: row.morning_brief,
            eveningSummary: row.evening_summary,
            dream: row.dream,
            fullRebuildWeekday: row.full_rebuild_weekday,
            ownerCheckWeekday: row.owner_check_weekday,
            ownerCheck: row.owner_check,
            quietHours: yield* decodeQuietHours(row.quiet_hours_json),
          },
    );
  });
  const configure = Effect.fn("AvalonRoutines.configure")((input: AvalonTriggerSettings) =>
    wrap(
      input.orgId,
      sql
        .withTransaction(
          Effect.gen(function* () {
            const settings = yield* decodeSettings(input);
            const before = yield* ownerZone(settings.orgId).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            // Lines already held move with the company's clock, earlier when the new hours allow.
            yield* reholdEveryoneAfter(
              settings.orgId,
              sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary, dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES (${settings.orgId}, ${settings.timeZone}, ${settings.morningBrief}, ${settings.eveningSummary}, ${settings.dream}, ${settings.fullRebuildWeekday}, ${settings.ownerCheckWeekday}, ${settings.ownerCheck}, ${yield* encodeQuietHours(settings.quietHours)})
      ON CONFLICT (org_id) DO UPDATE SET time_zone = excluded.time_zone, morning_brief = excluded.morning_brief, evening_summary = excluded.evening_summary, dream = excluded.dream, full_rebuild_weekday = excluded.full_rebuild_weekday, owner_check_weekday = excluded.owner_check_weekday, owner_check = excluded.owner_check, quiet_hours_json = excluded.quiet_hours_json RETURNING org_id`,
            ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            yield* refresh.touch(settings.orgId, "timeZone");
            if (before !== settings.timeZone) {
              yield* refresh.touch(settings.orgId, "pulse");
              yield* refresh.touch(settings.orgId, "moneyStatements");
              const queue = yield* Effect.serviceOption(AvalonEventQueue);
              if (Option.isSome(queue)) yield* queue.value.reconsiderBudget(settings.orgId);
              else
                yield* sql`UPDATE avalon_events SET not_before = NULL, budget_deferred = 0
                  WHERE org_id = ${settings.orgId} AND state = 'queued' AND budget_deferred = 1`;
              yield* releaseCapRetries(sql, settings.orgId);
            }
            yield* recompute(settings);
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause)
              ? toPersistenceSqlError("AvalonRoutines.configure")(cause)
              : cause,
          ),
        ),
    ),
  );
  const setTimeZone = Effect.fn("AvalonRoutines.setTimeZone")(
    (orgId: AvalonOrgId, timeZone: string) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const settings = yield* settingsFor(orgId, timeZone);
            yield* configure(settings);
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            isRoutinesError(cause) ? cause : new AvalonRoutinesError({ orgId, cause }),
          ),
        ),
  );
  return { configure, setTimeZone };
};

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
  const { configure, setTimeZone } = clockWriter(
    sql,
    yield* AvalonRefreshObserver,
    scheduler.recompute,
  );
  const pause = Effect.fn("AvalonRoutines.pause")((orgId: AvalonOrgId, paused: boolean) =>
    wrap(
      orgId,
      sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`UPDATE avalon_routine_preferences SET paused = ${paused ? 1 : 0} WHERE org_id = ${orgId}`;
            if (paused)
              yield* sql`UPDATE avalon_events SET state = 'expired' WHERE org_id = ${orgId} AND tag = 'routine' AND state = 'queued'`;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            SqlError.isSqlError(cause)
              ? toPersistenceSqlError("AvalonRoutines.pause")(cause)
              : cause,
          ),
        ),
    ),
  );
  return AvalonRoutines.of({
    isEnabled: Effect.fn("AvalonRoutines.isEnabled")((orgId, routine) =>
      wrap(
        orgId,
        Effect.gen(function* () {
          const [row] = yield* sql<{
            enabled: number;
            paused: number;
          }>`SELECT enabled, paused FROM avalon_routine_preferences WHERE org_id = ${orgId} AND routine = ${routine} ORDER BY routine`.pipe(
            Effect.mapError(toPersistenceSqlError("AvalonRoutines.isEnabled")),
          );
          return row !== undefined && row.enabled === 1 && row.paused === 0;
        }),
      ),
    ),
    configure,
    setTimeZone,
    pauseAll: Effect.fn("AvalonRoutines.pauseAll")((orgId) => pause(orgId, true)),
    resumeAll: Effect.fn("AvalonRoutines.resumeAll")((orgId) => pause(orgId, false)),
  });
});
export const layer = Layer.effect(AvalonRoutines, make);
