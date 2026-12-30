import { nativeLane } from "../scheduled/personal.ts";
import * as DevClock from "../DevClock.ts";
import * as AvalonEnabled from "../AvalonEnabled.ts";
import type { CommandId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { OrchestratorCommandRejectedError } from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { currentFixedTimeSlot, isMissedFixedTimeRun } from "../../scheduledTasks/Schedule.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonTriggerInbox from "./AvalonTriggerInbox.ts";
import * as AvalonSchedules from "./avalonSchedules.ts";
import * as Operations from "../operations/Operations.ts";
import {
  lastNativeTapAt,
  matchesNativeInbox,
  matchesNativeTask,
  nativeFire,
} from "./nativeFire.ts";
import { heldUntil } from "./ownClock.ts";
import { AVALON_SCHEDULE_TASK_PREFIX, AVALON_TASK_PREFIX } from "./taskIds.ts";

export class AvalonTriggerSinkRefused extends Schema.TaggedError<AvalonTriggerSinkRefused>()(
  "AvalonTriggerSinkRefused",
  { scheduledTaskId: Schema.String, reason: Schema.Literals(["no_source", "not_avalon_shape"]) },
) {}

/**
 * A native task is Avalon's when its stored id carries Avalon's command prefix or an `avalon_schedules` row
 * names it, never by its prompt. Avalon only writes prefixed ids, so a failed row lookup falls back
 * to the prefix and the developer's own tasks keep running.
 */
const isAvalonTask = (sql: SqlClient.SqlClient, taskId: string) =>
  taskId.startsWith(AVALON_TASK_PREFIX)
    ? Effect.succeed(true)
    : Effect.suspend(
        () => sql<{ present: number }>`SELECT EXISTS (SELECT 1 FROM sqlite_master
          WHERE type = 'table' AND name = 'avalon_schedules') AS present`,
      ).pipe(
        Effect.flatMap(([row]) =>
          row?.present === 1
            ? sql`SELECT 1 FROM avalon_schedules WHERE task_id = ${taskId}`.pipe(
                Effect.map((rows) => rows.length > 0),
              )
            : Effect.succeed(false),
        ),
        Effect.catchCause(() => Effect.succeed(false)),
      );

const refusedLaunch = (input: ThreadLaunchService.ThreadLaunchInput, why: string) =>
  Effect.logWarning(`Avalon scheduled task refused: ${why}`).pipe(
    Effect.annotateLogs({ scheduledTaskId: input.initialMessage?.scheduledTaskId }),
    Effect.andThen(
      Effect.fail(
        new ThreadLaunchService.ThreadLaunchError({
          operation: "dispatch-message",
          commandId: input.commandId,
          projectId: input.projectId,
          cause: new Error(`Avalon Flow scheduled task refused: ${why}`),
        }),
      ),
    ),
  );

const refusedSend = (
  input: { readonly commandId: CommandId; readonly scheduledTaskId?: string | undefined },
  commandType: string,
  why: string,
) =>
  Effect.logWarning(`Avalon scheduled task refused: ${why}`).pipe(
    Effect.annotateLogs({ scheduledTaskId: input.scheduledTaskId }),
    Effect.andThen(
      Effect.fail(
        new OrchestratorCommandRejectedError({
          commandId: input.commandId,
          commandType,
          cause: new Error(`Avalon Flow scheduled task refused: ${why}`),
        }),
      ),
    ),
  );

/** Avalon off or failed: ordinary tasks run as always; Avalon's own refuse instead of a bare thread. */
const refusingAvalonTasks = (why: string) =>
  Layer.mergeAll(
    Layer.effect(
      ThreadLaunchService.ThreadLaunchService,
      Effect.gen(function* () {
        const service = yield* ThreadLaunchService.ThreadLaunchService;
        const sql = yield* SqlClient.SqlClient;
        return ThreadLaunchService.ThreadLaunchService.of({
          ...service,
          launch: Effect.fn("AvalonTriggerSink.offLaunch")(function* (input) {
            const taskId = input.initialMessage?.scheduledTaskId;
            if (taskId !== undefined && (yield* isAvalonTask(sql, taskId)))
              return yield* refusedLaunch(input, why);
            return yield* service.launch(input);
          }),
        });
      }),
    ),
    Layer.effect(
      ThreadManagementService.ThreadManagementService,
      Effect.gen(function* () {
        const service = yield* ThreadManagementService.ThreadManagementService;
        const sql = yield* SqlClient.SqlClient;
        return ThreadManagementService.ThreadManagementService.of({
          ...service,
          sendToThread: Effect.fn("AvalonTriggerSink.offSend")(function* (input) {
            if (
              input.scheduledTaskId !== undefined &&
              (yield* isAvalonTask(sql, input.scheduledTaskId))
            )
              return yield* refusedSend(input, "avalon.trigger.disabled", why);
            return yield* service.sendToThread(input);
          }),
        });
      }),
    ),
  );

class AvalonTriggerSink extends Context.Service<
  AvalonTriggerSink,
  {
    readonly receive: (
      input: ThreadLaunchService.ThreadLaunchInput,
    ) => Effect.Effect<
      ThreadLaunchService.ThreadLaunchResult | undefined,
      ThreadLaunchService.ThreadLaunchError
    >;
  }
>()("t3/avalon/triggers/AvalonTriggerSink") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const ops = yield* Operations.resolve();

  const refuse = (taskId: string, reason: "no_source" | "not_avalon_shape") =>
    Effect.logWarning(`Avalon scheduled task refused: ${reason}`).pipe(
      Effect.annotateLogs({ scheduledTaskId: taskId }),
      Effect.andThen(
        Effect.fail(new AvalonTriggerSinkRefused({ scheduledTaskId: taskId, reason })),
      ),
    );
  /** A time run of an Avalon schedule: one inbox row, authorised by its avalon_schedules row. */
  const receiveSchedule = Effect.fn("AvalonTriggerSink.receiveSchedule")(function* (
    input: ThreadLaunchService.ThreadLaunchInput,
    taskId: string,
  ) {
    const schedule = yield* AvalonSchedules.readScheduleByTask(sql, taskId).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonTriggerSink.receiveSchedule")),
    );
    if (schedule === undefined || schedule.deletedAt !== null)
      return yield* refuse(taskId, "no_source");
    const task = yield* AvalonSchedules.readNativeTask(sql, taskId).pipe(
      Effect.mapError(toPersistenceSqlError("AvalonTriggerSink.receiveSchedule")),
    );
    const run = /^(\d+):(scheduled|manual)$/.exec(
      input.commandId.slice(`scheduled-task:${taskId}:`.length),
    );
    // Anyone with the Scheduled tasks screen can re-save it, so its shape is checked per run.
    if (
      task === undefined ||
      run === null ||
      !input.commandId.startsWith(`scheduled-task:${taskId}:`) ||
      task.projectId !== input.projectId ||
      !matchesNativeTask(schedule, task)
    )
      return yield* refuse(taskId, "not_avalon_shape");
    const projection = yield* threads.getThreadProjection(schedule.inboxThreadId);
    if (!matchesNativeInbox(task, projection.thread))
      return yield* refuse(taskId, "not_avalon_shape");
    const now = yield* Clock.currentTimeMillis;
    const startedAt = Number(run[1]);
    const storedSlot = task.nextRunAt === null ? NaN : Date.parse(task.nextRunAt);
    const hostEvery = AvalonSchedules.everyOf(task);
    const fixed =
      hostEvery === undefined
        ? undefined
        : { type: "fixed_time" as const, timeOfDay: hostEvery.at, weekdays: [...hostEvery.days] };
    const started = DateTime.setZone(DateTime.makeUnsafe(startedAt), DateTime.zoneMakeLocal());
    const resolved =
      run[2] === "scheduled" &&
      fixed !== undefined &&
      (Number.isNaN(storedSlot) ||
        storedSlot > startedAt ||
        isMissedFixedTimeRun(fixed, DateTime.makeUnsafe(storedSlot), started))
        ? currentFixedTimeSlot(fixed, started)
        : null;
    const slot = resolved !== null ? DateTime.toEpochMillis(resolved) : storedSlot;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        // Main's manual dispatch moved past due slots, but left a future fixed-time slot alone.
        if (
          run[2] === "scheduled" &&
          slot <= startedAt &&
          (yield* lastNativeTapAt(sql, schedule, slot, startedAt)) !== null
        )
          return;
        const current = yield* AvalonSchedules.readSchedule(
          sql,
          schedule.orgId,
          schedule.scheduleId,
        );
        if (current === undefined || current.deletedAt !== null)
          return yield* refuse(taskId, "no_source");
        const lane = yield* nativeLane(sql, current);
        if (lane === "missing" || lane === "closed") return yield* refuse(taskId, "no_source");
        const kept = AvalonSchedules.ownClockOf(current, task);
        const automaticFixed = run[2] === "scheduled" && fixed !== undefined && slot <= startedAt;
        const held = automaticFixed && kept !== undefined ? heldUntil(kept, slot) : undefined;
        const due = automaticFixed ? (held ?? slot) : startedAt;
        const fireRun = automaticFixed ? `${due}:scheduled` : `${run[1]}:${run[2]}`;
        const fire = yield* nativeFire(schedule, fireRun, due, now);
        yield* ops.run(
          "schedule.fire",
          {
            orgId: schedule.orgId,
            actor: { kind: "system", actorId: "scheduler" },
            via: `schedule:${schedule.scheduleId}`,
          },
          {
            target: schedule.scheduleId,
            args: { taskId, run: fireRun },
            execute: () => inbox.put(fire, now),
          },
        );
      }),
    );
    return { threadId: schedule.inboxThreadId, projection, resumed: false };
  });

  return AvalonTriggerSink.of({
    receive: Effect.fn("AvalonTriggerSink.receive")(
      function* (input) {
        const taskId = input.initialMessage?.scheduledTaskId;
        if (taskId === undefined) return;
        if (taskId.startsWith(AVALON_SCHEDULE_TASK_PREFIX))
          return yield* receiveSchedule(input, taskId);
        // Avalon's task ids are deterministic, so a fire racing a remove still refuses to launch, and
        // a delivery to Avalon's retired GitHub webhook task starts nothing.
        if (yield* isAvalonTask(sql, taskId)) {
          yield* Effect.logWarning("Avalon scheduled task refused: no Avalon source for it").pipe(
            Effect.annotateLogs({ scheduledTaskId: taskId }),
          );
          return yield* new AvalonTriggerSinkRefused({
            scheduledTaskId: taskId,
            reason: "no_source",
          });
        }
        return;
      },
      (effect, input) =>
        effect.pipe(
          Effect.mapError(
            (cause) =>
              new ThreadLaunchService.ThreadLaunchError({
                operation: "dispatch-message",
                commandId: input.commandId,
                projectId: input.projectId,
                cause,
              }),
          ),
        ),
    ),
  });
});

const layer = Layer.effect(AvalonTriggerSink, make).pipe(
  Layer.provide(AvalonTriggerInbox.layer),
  Layer.provide(AvalonPersistence.layer),
);

export function wrapTaskDispatch<E, R, E2, R2>(
  inner: Layer.Layer<ThreadLaunchService.ThreadLaunchService, E, R>,
  threads: Layer.Layer<ThreadManagementService.ThreadManagementService, E2, R2>,
) {
  const wrapped = Layer.mergeAll(
    Layer.effect(
      ThreadLaunchService.ThreadLaunchService,
      Effect.gen(function* () {
        // T3's own launches keep the real clock; Avalon's tasks go to the sink on the moved one.
        const service = (yield* DevClock.AvalonDevClock).onRealClock(
          yield* ThreadLaunchService.ThreadLaunchService,
        );
        const sink = yield* AvalonTriggerSink;
        return ThreadLaunchService.ThreadLaunchService.of({
          ...service,
          launch: Effect.fn("AvalonTriggerSink.launch")(function* (input) {
            return (yield* sink.receive(input)) ?? (yield* service.launch(input));
          }),
        });
      }),
    ),
    Layer.effect(
      ThreadManagementService.ThreadManagementService,
      Effect.gen(function* () {
        const service = (yield* DevClock.AvalonDevClock).onRealClock(
          yield* ThreadManagementService.ThreadManagementService,
        );
        const sql = yield* SqlClient.SqlClient;
        return ThreadManagementService.ThreadManagementService.of({
          ...service,
          sendToThread: Effect.fn("AvalonTriggerSink.sendToThread")(function* (input) {
            if (input.scheduledTaskId === undefined) return yield* service.sendToThread(input);
            if (!(yield* isAvalonTask(sql, input.scheduledTaskId)))
              return yield* service.sendToThread(input);
            yield* Effect.logWarning(
              "Avalon trigger sources must stay unbound new_thread tasks",
            ).pipe(Effect.annotateLogs({ scheduledTaskId: input.scheduledTaskId }));
            return yield* new OrchestratorCommandRejectedError({
              commandId: input.commandId,
              commandType: "avalon.trigger.bound_source",
              cause: new Error("Avalon Flow trigger sources must stay unbound new_thread tasks"),
            });
          }),
        });
      }),
    ),
  ).pipe(
    Layer.provide(DevClock.layer),
    Layer.provide(layer),
    Layer.catchCause((cause) =>
      Layer.mergeAll(
        Layer.effectDiscard(
          AvalonEnabled.AvalonEnabled.pipe(Effect.flatMap((config) => config.reportFailure(cause))),
        ),
        refusingAvalonTasks("Avalon Flow is unavailable"),
      ),
    ),
    Layer.provide(Layer.mergeAll(inner, threads)),
  );
  const refusing = (why: string) =>
    refusingAvalonTasks(why).pipe(Layer.provide(Layer.mergeAll(inner, threads)));
  return Layer.unwrap(
    AvalonEnabled.AvalonEnabled.pipe(
      Effect.map(
        (
          config,
        ): Layer.Layer<
          Layer.Success<typeof wrapped>,
          Layer.Error<typeof wrapped>,
          Layer.Services<typeof wrapped> | R | R2
        > =>
          config.enabled
            ? wrapped.pipe(
                Layer.catchCause((cause) =>
                  refusing("Avalon Flow is unavailable").pipe(
                    Layer.provideMerge(Layer.effectDiscard(config.reportFailure(cause))),
                  ),
                ),
              )
            : refusing("Avalon Flow is off"),
      ),
    ),
  ).pipe(
    Layer.provide(AvalonEnabled.layer),
    // T3's scheduled tasks run Avalon's check-ins, so they keep Avalon's dev clock too.
    Layer.merge(DevClock.layer),
  );
}
