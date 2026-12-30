import { canonicalTimeZone } from "@t3tools/contracts/avalonTime";
import {
  AvalonTrigger,
  AvalonTriggerFired,
  AvalonTriggerSettings,
} from "@t3tools/contracts/avalonTriggers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import {
  PersistenceDecodeError,
  PersistenceSqlError,
  toPersistenceSqlError,
} from "../../persistence/Errors.ts";
import { isSameSchedule, nextScheduledRunAt } from "../../scheduledTasks/Schedule.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import { iso } from "../dayText.ts";
import { HOUR_MS } from "../durations.ts";
import { recordSkips, SKIP_KEEP_MS, slotsBetween } from "../host/offlineSkips.ts";
import * as AvalonTriggerStore from "./AvalonTriggerStore.ts";
import { nextRun } from "./ownClock.ts";

export class AvalonTriggerScheduler extends Context.Service<
  AvalonTriggerScheduler,
  {
    readonly runDue: () => Effect.Effect<void>;
    readonly recompute: (
      settings: AvalonTriggerSettings,
    ) => Effect.Effect<void, PersistenceSqlError | PersistenceDecodeError>;
  }
>()("t3/avalon/triggers/AvalonTriggerScheduler") {}

function nextRunAt(trigger: AvalonTrigger, now: number) {
  const { schedule } = trigger;
  if (schedule.type === "fixed_time") {
    const run = nextRun(
      { at: schedule.timeOfDay, days: schedule.weekdays ?? [] },
      trigger.timeZone,
      now,
    );
    return run === undefined ? null : iso(run.at);
  }
  const next = nextScheduledRunAt(
    trigger.schedule,
    DateTime.makeZonedUnsafe(now, { timeZone: trigger.timeZone }),
  );
  return next === null ? null : DateTime.formatIso(next);
}

function routineSchedule(
  trigger: AvalonTrigger,
  settings: AvalonTriggerSettings,
): AvalonTrigger["schedule"] {
  if (trigger.subject.type !== "routine" || trigger.schedule.type !== "fixed_time")
    return trigger.schedule;
  switch (trigger.subject.routine) {
    case "morning_brief":
      return { type: "fixed_time", timeOfDay: settings.morningBrief };
    case "evening_summary":
      return { type: "fixed_time", timeOfDay: settings.eveningSummary, weekdays: [1, 2, 3, 4, 5] };
    case "dream":
      return { type: "fixed_time", timeOfDay: settings.dream };
    case "dream_full":
      return {
        type: "fixed_time",
        timeOfDay: settings.dream,
        weekdays: [settings.fullRebuildWeekday],
      };
    case "owner_check":
      return {
        type: "fixed_time",
        timeOfDay: settings.ownerCheck,
        weekdays: [settings.ownerCheckWeekday],
      };
  }
}

// A missed nightly pass is still useful in the morning, before the day's work is underway.
const MAINTENANCE_CATCH_UP_MS = 6 * HOUR_MS;

const isNightlyMaintenance = (trigger: AvalonTrigger) =>
  trigger.subject.type === "routine" &&
  (trigger.subject.routine === "dream" || trigger.subject.routine === "dream_full") &&
  trigger.schedule.type === "fixed_time";

const decodeFire = Schema.decodeEffect(AvalonTriggerFired);
const decodeSettings = Schema.decodeEffect(AvalonTriggerSettings);
const isDecodeError = Schema.is(PersistenceDecodeError);
const isSqlError = Schema.is(PersistenceSqlError);

/** Moves the company's triggers to its settings' zone and times. Only the database is needed. */
export const recompute = Effect.fn("AvalonTriggerScheduler.recomputeFrom")(function* (
  input: AvalonTriggerSettings,
) {
  const store = yield* AvalonTriggerStore.AvalonTriggerStore;
  const sql = yield* SqlClient.SqlClient;
  const settings = yield* decodeSettings(input).pipe(
    Effect.mapError((cause) =>
      PersistenceDecodeError.fromSchemaError("AvalonTriggerScheduler.recompute", cause),
    ),
  );
  const timeZone = canonicalTimeZone(settings.timeZone);
  const now = yield* Clock.currentTimeMillis;
  yield* sql
    .withTransaction(
      Effect.gen(function* () {
        for (const trigger of yield* store.list(settings.orgId)) {
          const updated = {
            ...trigger,
            timeZone,
            schedule: routineSchedule(trigger, settings),
          };
          const next = !updated.enabled
            ? null
            : updated.schedule.type === "interval"
              ? (trigger.nextRunAt ?? nextRunAt(updated, now))
              : updated.schedule.type === "once" ||
                  (trigger.nextRunAt !== null &&
                    DateTime.toEpochMillis(DateTime.makeUnsafe(trigger.nextRunAt)) <= now)
                ? trigger.nextRunAt
                : nextRunAt(updated, now);
          if (
            updated.timeZone === trigger.timeZone &&
            isSameSchedule(updated.schedule, trigger.schedule) &&
            next === trigger.nextRunAt
          )
            continue;
          yield* store.put({
            ...updated,
            nextRunAt: next,
            updatedAt: DateTime.formatIso(
              DateTime.makeUnsafe(
                Math.max(now, DateTime.toEpochMillis(DateTime.makeUnsafe(trigger.updatedAt))),
              ),
            ),
          });
        }
      }),
    )
    .pipe(
      Effect.mapError((cause) =>
        isDecodeError(cause) || isSqlError(cause)
          ? cause
          : toPersistenceSqlError("AvalonTriggerScheduler.recompute")(cause),
      ),
    );
});

const make = Effect.gen(function* () {
  const store = yield* AvalonTriggerStore.AvalonTriggerStore;
  const scheduler = yield* Scheduler.Scheduler;
  const sql = yield* SqlClient.SqlClient;
  const fire = Effect.fn("AvalonTriggerScheduler.fire")(function* (
    trigger: AvalonTrigger,
    now: number,
  ) {
    if (trigger.nextRunAt === null) return;
    const dueAt = DateTime.toEpochMillis(DateTime.makeUnsafe(trigger.nextRunAt));
    const event = yield* decodeFire({
      fireId: `${trigger.id}:${dueAt}`,
      orgId: trigger.orgId,
      dueAt: trigger.nextRunAt,
      firedAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
      lateByMs: now - dueAt,
      payload: { kind: "time", triggerId: trigger.id, subject: trigger.subject },
    });
    yield* store.fire(event, (current) =>
      current.schedule.type === "once" ? null : nextRunAt(current, now),
    );
  });
  const catchUpMaintenance = Effect.fn("AvalonTriggerScheduler.catchUpMaintenance")(
    function* (seen: AvalonTrigger, now: number) {
      const current = yield* store.get(seen.orgId, seen.id);
      if (
        current === undefined ||
        !current.enabled ||
        current.nextRunAt === null ||
        current.nextRunAt !== seen.nextRunAt ||
        !isNightlyMaintenance(current)
      )
        return;
      const dueAt = Date.parse(current.nextRunAt);
      const missed = slotsBetween(current.schedule, current.timeZone, dueAt, now + 1);
      if (now - dueAt < SKIP_KEEP_MS) missed.unshift(dueAt);
      const latest = missed.at(-1);
      const catchUp = latest !== undefined && now - latest < MAINTENANCE_CATCH_UP_MS;
      if (catchUp) missed.pop();
      const next = catchUp ? iso(latest) : nextRunAt(current, now);
      if (next !== current.nextRunAt) yield* store.put({ ...current, nextRunAt: next });
      yield* recordSkips(
        current.orgId,
        "scheduled",
        missed.map((at) => ({ ref: `${current.id}:${at}`, reason: "time_passed", at })),
      );
      if (catchUp) yield* fire({ ...current, nextRunAt: next }, now);
    },
    (effect) => sql.withTransaction(effect).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  );
  const runDue = Effect.fn("AvalonTriggerScheduler.runDue")(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      const limit = 100;
      let after: AvalonTriggerStore.DueCursor | undefined;
      while (true) {
        const triggers = yield* store.listDue(now, limit, after);
        for (const trigger of triggers) {
          yield* (
            isNightlyMaintenance(trigger) ? catchUpMaintenance(trigger, now) : fire(trigger, now)
          ).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.logWarning("Avalon trigger fire failed", {
                    orgId: trigger.orgId,
                    triggerId: trigger.id,
                    cause,
                  }),
            ),
          );
        }
        const last = triggers[triggers.length - 1];
        if (triggers.length < limit || last === undefined || last.nextRunAt === null) break;
        after = {
          nextRunAt: DateTime.toEpochMillis(DateTime.makeUnsafe(last.nextRunAt)),
          orgId: last.orgId,
          id: last.id,
        };
      }
    },
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.logWarning("Avalon trigger tick failed", { cause }),
    ),
  );
  yield* scheduler.register("avalon-triggers", runDue());
  return AvalonTriggerScheduler.of({
    runDue,
    recompute: Effect.fn("AvalonTriggerScheduler.recompute")((settings) =>
      recompute(settings).pipe(
        Effect.provideService(AvalonTriggerStore.AvalonTriggerStore, store),
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    ),
  });
});

export const layer = Layer.effect(AvalonTriggerScheduler, make);
