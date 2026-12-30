import { nativeLane, LOST_SETUP } from "../scheduled/personal.ts";
import { pausedCard, projectSchedulePause } from "../scheduled/cardState.ts";
import { heldAfterOutside, waitsOnCard } from "../scheduled/controls.ts";
import { activeCheckIns, rememberSchedule } from "../scheduled/rows.ts";
import { scheduledId, scheduledMoved } from "../scheduled/wait.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonScheduledTaskCard, type MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { AvalonTriggerSchedule, AvalonTriggerSubject } from "@t3tools/contracts/avalonTriggers";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as AvalonHandler from "../handler/AvalonHandler.ts";
import { scheduleLead, sourceOf } from "../handler/kinds/nativeTask.ts";
import { armed, cardState, isScheduledTask, scheduledTaskWidgetId } from "../handler/kinds/task.ts";
import * as LeadDelivery from "../lead/LeadDelivery.ts";
import { ensureLeadProject } from "../lead/leadProject.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../lead/orgLeads.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import {
  nextRun,
  readScheduledTask,
  scheduleOf,
  scheduledTaskTriggerId,
} from "../widgets/scheduledTaskCard.ts";
import { ownerZone } from "../work/recordRows.ts";
import { missedCheckIns } from "../pulse/checkInCatchUp.ts";
import { followOwnerZone, seedCheckIns } from "../pulse/checkInSeeds.ts";
import { askerOf, cardChatFor, sharedChatOf, wordsReadable } from "./deferralOrigin.ts";
import * as AvalonTriggerInbox from "./AvalonTriggerInbox.ts";
import { makeNativeTap } from "./nativeTap.ts";
import * as AvalonSchedules from "./avalonSchedules.ts";
import { runsNextIso } from "./ownClock.ts";
import { pauseTriggers } from "./AvalonTriggerStore.ts";
import { MINUTE_MS } from "../durations.ts";

const encodeSchedule = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSchedule));
const encodeSubject = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSubject));
const decodeCard = Schema.decodeUnknownEffect(AvalonScheduledTaskCard);
const encodeCard = Schema.encodeEffect(AvalonScheduledTaskCard);
const cardJson = Schema.encodeEffect(Schema.fromJsonString(AvalonScheduledTaskCard));

const heldBy = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  itemId: string,
) {
  const [control] = yield* sql<{ pausedAt: number | null; note: string | null }>`
    SELECT paused_at AS "pausedAt", note FROM avalon_scheduled_control
    WHERE org_id = ${orgId} AND id = ${scheduledId("native", itemId)} LIMIT 1`;
  return control === undefined
    ? undefined
    : waitsOnCard(control)
      ? "its card"
      : heldAfterOutside(control)
        ? "its standing card"
        : undefined;
});

/** Writes the standing card: in place when it exists, else posted to `chatId`. */
const writeCard = Effect.fn("AvalonScheduledTasks.writeCard")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly kind?: "native";
  readonly itemId: string;
  readonly chatId: AvalonChatId | null;
  readonly state: AvalonScheduledTaskCard;
  readonly closed: boolean;
  readonly now: number;
}) {
  const repo = yield* Repository.AvalonChatRepository;
  const cards = yield* LeadDelivery.makeCardWriter;
  const widgetId = scheduledTaskWidgetId(input.orgId, input.itemId);
  const existing = yield* repo.getWidget({ orgId: input.orgId, widgetId });
  const sql = yield* SqlClient.SqlClient;
  const projected = yield* projectSchedulePause(
    sql,
    input.orgId,
    input.kind ?? "memory",
    input.state,
  );
  const state = yield* encodeCard(projected);
  if (Option.isSome(existing)) {
    const before = yield* decodeCard(existing.value.state).pipe(Effect.option);
    const same =
      Option.isSome(before) &&
      (yield* cardJson(before.value)) === (yield* cardJson(projected)) &&
      (existing.value.closedAt !== null) === input.closed;
    if (same) return existing.value;
    return yield* cards.update(existing.value, state, input.now, input.closed);
  }
  if (input.chatId === null || input.closed) return undefined;
  // A check-in is listed in Scheduled; post a card only when held after outside text.
  const [checkIn] = yield* sql`SELECT 1 FROM avalon_schedules WHERE org_id = ${input.orgId}
    AND schedule_id = ${input.itemId} AND check_in = 1 LIMIT 1`;
  if (checkIn !== undefined && (yield* heldBy(sql, input.orgId, input.itemId)) === undefined)
    return undefined;
  return yield* cards.post(
    input.orgId,
    input.chatId,
    AvalonMessageId.make(widgetId),
    `Scheduled: ${input.state.title}.`,
    { widgetId, type: "scheduled_task", state },
    input.now,
  );
});

/**
 * Arms, re-arms or disarms one org's scheduled tasks from a memory snapshot. Pause and Delete are
 * server state: a pause holds until Resume, and a delete until the item changes or is cancelled.
 */
export const syncScheduledTasks = Effect.fn("AvalonScheduledTasks.sync")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly items: ReadonlyArray<MemoryItemHead & { readonly duplicate?: boolean }>;
  /** True when `items` is the whole snapshot, so a missing task is disarmed. */
  readonly complete: boolean;
  readonly timeZone: string;
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const { orgId, timeZone, now } = input;
  const tasks = input.items.filter((item) => item.orgId === orgId && isScheduledTask(item));
  const present = new Set<string>(tasks.map((item) => item.id));
  const stored = yield* sql<{ itemId: string }>`SELECT item_id AS "itemId"
    FROM avalon_scheduled_tasks WHERE org_id = ${orgId} AND state <> 'disarmed' ORDER BY item_id`;
  const gone = input.complete ? stored.filter((row) => !present.has(row.itemId)) : [];
  const disarm = Effect.fn("AvalonScheduledTasks.disarm")(function* (itemId: string) {
    yield* sql`UPDATE avalon_scheduled_tasks SET state = 'disarmed', run_now_at = NULL,
          updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${itemId} AND state <> 'disarmed'`;
    yield* pauseTriggers(orgId, [scheduledTaskTriggerId(itemId)], now);
    yield* scheduledMoved(orgId);
    const widget = yield* repo.getWidget({ orgId, widgetId: scheduledTaskWidgetId(orgId, itemId) });
    if (Option.isSome(widget) && widget.value.closedAt === null) {
      const card = yield* decodeCard(widget.value.state);
      yield* writeCard({
        orgId,
        itemId,
        chatId: null,
        state: { ...card, status: "deleted", nextRunAt: null },
        closed: true,
        now,
      });
    }
  });
  for (const { itemId } of gone) yield* sql.withTransaction(disarm(itemId));
  for (const item of tasks) {
    const every = item.every;
    if (every === undefined) continue;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const row = yield* readScheduledTask(sql, orgId, item.id);
        if (!armed(item)) {
          if (row !== undefined && row.state !== "disarmed") yield* disarm(item.id);
          return;
        }
        // Delete holds until the lead cancels the item, or the owner changes it.
        if (row?.state === "deleted" && row.recordedAt === item.recorded_at) return;
        let chatId: AvalonChatId | null = null;
        // Once its chat was shared, a scheduled task speaks in its lead's owner chat instead.
        if (item.chat !== undefined) {
          const lead = yield* liveLead(sql, orgId, {
            chatId: item.chat,
            prefer: CHIEF_OF_STAFF_DOMAIN,
          });
          chatId = yield* cardChatFor(sql, orgId, item.chat, lead?.ownerChatId ?? null);
        }
        if (chatId === null)
          chatId =
            (yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN }))?.ownerChatId ?? null;
        const paused = row?.state === "active" && row.paused === 1;
        yield* sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused,
            recorded_at, run_now_at, updated_at)
          VALUES (${orgId}, ${item.id}, ${chatId}, 'active', 0, ${item.recorded_at}, NULL, ${now})
          ON CONFLICT (org_id, item_id) DO UPDATE SET chat_id = excluded.chat_id,
            state = 'active', paused = ${paused ? 1 : 0}, recorded_at = excluded.recorded_at,
            updated_at = excluded.updated_at
          WHERE avalon_scheduled_tasks.state <> 'active' OR avalon_scheduled_tasks.recorded_at <> excluded.recorded_at
            OR avalon_scheduled_tasks.chat_id IS NOT excluded.chat_id`;
        const triggerId = scheduledTaskTriggerId(item.id);
        yield* rememberSchedule({ ...item, orgId }, triggerId);
        const schedule = yield* encodeSchedule(scheduleOf(every));
        const [trigger] = yield* sql<{
          schedule: string;
          enabled: number;
          nextRunAt: number | null;
          timeZone: string;
        }>`
          SELECT schedule_json AS schedule, enabled, next_run_at AS "nextRunAt", time_zone AS "timeZone"
          FROM avalon_triggers WHERE org_id = ${orgId} AND trigger_id = ${triggerId} ORDER BY trigger_id`;
        const next = paused
          ? null
          : trigger !== undefined &&
              trigger.schedule === schedule &&
              trigger.timeZone === timeZone &&
              trigger.enabled === 1 &&
              trigger.nextRunAt !== null
            ? trigger.nextRunAt
            : nextRun(every, now, timeZone);
        if (trigger === undefined) {
          const subject = yield* encodeSubject({ type: "scheduled_task", itemId: item.id });
          yield* sql`INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json,
              time_zone, enabled, next_run_at, last_fire_id, created_at, updated_at)
            VALUES (${triggerId}, ${orgId}, ${subject}, ${schedule}, ${timeZone}, ${paused ? 0 : 1},
              ${next}, NULL, ${now}, ${now})`;
        } else if (
          trigger.schedule !== schedule ||
          trigger.timeZone !== timeZone ||
          trigger.enabled !== (paused ? 0 : 1) ||
          trigger.nextRunAt !== next
        )
          yield* sql`UPDATE avalon_triggers SET schedule_json = ${schedule}, time_zone = ${timeZone},
              enabled = ${paused ? 0 : 1}, next_run_at = ${next}, updated_at = max(updated_at, ${now})
            WHERE org_id = ${orgId} AND trigger_id = ${triggerId}`;
        const existing = yield* repo.getWidget({
          orgId,
          widgetId: scheduledTaskWidgetId(orgId, item.id),
        });
        const lastRun = Option.isSome(existing)
          ? Option.match(yield* decodeCard(existing.value.state).pipe(Effect.option), {
              onNone: () => null,
              onSome: (card) => card.lastRun,
            })
          : null;
        yield* writeCard({
          orgId,
          itemId: item.id,
          chatId,
          state: cardState(
            { id: item.id, title: item.title, every },
            timeZone,
            paused ? "paused" : "active",
            next,
            lastRun,
          ),
          closed: false,
          now,
        });
      }),
    );
  }
});

export class AvalonScheduledTasksError extends Schema.TaggedError<AvalonScheduledTasksError>()(
  "AvalonScheduledTasksError",
  { orgId: AvalonOrgId, cause: Schema.Defect() },
) {}

export class AvalonScheduledTasks extends Context.Service<
  AvalonScheduledTasks,
  {
    readonly reconcile: (orgId: AvalonOrgId) => Effect.Effect<void, AvalonScheduledTasksError>;
  }
>()("t3/avalon/triggers/scheduledTasks/AvalonScheduledTasks") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  const refresh = yield* AvalonRefreshObserver;
  const memory = yield* Memory.Memory;
  const repo = yield* Repository.AvalonChatRepository;
  const ticks = yield* Scheduler.Scheduler;
  const schedules = yield* AvalonSchedules.AvalonSchedules;
  const handler = yield* AvalonHandler.AvalonHandler;
  const cards = yield* LeadDelivery.makeCardWriter;
  const stageManualFires = yield* makeNativeTap();
  const projects = yield* ProjectService.ProjectService;
  /**
   * Keeps each native schedule's card a view of its task: posted once, in its chat or, once that
   * was shared, the lead's owner chat; closed when the task is gone, whichever screen removed it.
   */
  const syncNative = Effect.fn("AvalonScheduledTasks.syncNative")(function* (orgId: AvalonOrgId) {
    const write = (input: Parameters<typeof writeCard>[0]) =>
      writeCard(input).pipe(
        Effect.provideService(Repository.AvalonChatRepository, repo),
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    const now = yield* Clock.currentTimeMillis;
    for (const { row, task, on, nextRunAt } of yield* AvalonSchedules.listScheduleStates(
      sql,
      orgId,
    )) {
      const widgetId = scheduledTaskWidgetId(orgId, row.scheduleId);
      const widget = yield* repo.getWidget({ orgId, widgetId });
      const card = Option.isSome(widget)
        ? Option.getOrUndefined(yield* decodeCard(widget.value.state).pipe(Effect.option))
        : undefined;
      if (task === undefined || row.deletedAt !== null) {
        if (row.runNowAt !== null) continue;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const removed = yield* sql`DELETE FROM avalon_schedules
              WHERE org_id = ${orgId} AND task_id = ${row.taskId} AND run_now_at IS NULL
              RETURNING task_id`;
            if (removed.length > 0 && card !== undefined)
              yield* write({
                orgId,
                itemId: row.scheduleId,
                chatId: null,
                state: { ...card, status: "deleted", nextRunAt: null },
                closed: true,
                now,
              });
          }),
        );
        continue;
      }
      const lane = yield* nativeLane(sql, row);
      if (lane === "closed") continue;
      if (lane === "missing") {
        if (Option.isSome(widget) && card !== undefined && card.pauseNote !== LOST_SETUP)
          yield* cards.update(widget.value, pausedCard(card, LOST_SETUP), now);
        continue;
      }
      const every = AvalonSchedules.everyOf(task, row.looseAt) ?? card?.every;
      if (every === undefined) continue;
      if (Option.isNone(widget)) {
        const held = yield* heldBy(sql, orgId, row.scheduleId);
        // One that waits on its own card gets this one once started. A check-in gets none, but for
        // one held before it had its own (`writeCard`).
        if (held === "its card" || (row.checkIn === 1 && held === undefined)) continue;
      }
      const chatOwn = yield* sharedChatOf(sql, orgId, sourceOf(row));
      const askedBy =
        chatOwn === undefined && lane === "owner"
          ? undefined
          : yield* askerOf(sql, orgId, row.saidBy);
      // A room's own shows its title only while everyone there could read where it was set.
      const titled = chatOwn === undefined || (yield* wordsReadable(sql, orgId, row.sourceEvent));
      const state = {
        itemId: row.scheduleId,
        title: titled ? task.title : "",
        every,
        timeZone: AvalonSchedules.hostTimeZone(),
        status: on ? ("active" as const) : ("paused" as const),
        nextRunAt: runsNextIso(AvalonSchedules.ownClockOf(row, task), nextRunAt, now),
        around: AvalonSchedules.isAround(task, row.looseAt),
        lastRun: card?.lastRun ?? null,
        ...(askedBy === undefined ? {} : { askedBy }),
        ...(card?.overlapSkipped === undefined ? {} : { overlapSkipped: card.overlapSkipped }),
      };
      // Most passes change nothing: an open card that already reads so is left without a write.
      if (
        card !== undefined &&
        Option.isSome(widget) &&
        widget.value.closedAt === null &&
        (yield* cardJson(card)) ===
          (yield* cardJson(yield* projectSchedulePause(sql, orgId, "native", state)))
      )
        continue;
      const lead = Option.isSome(widget) ? undefined : yield* scheduleLead(sql, orgId, row.agentId);
      const chatId = Option.isSome(widget)
        ? null
        : chatOwn?.open === true
          ? chatOwn.chatId
          : yield* cardChatFor(sql, orgId, row.chatId, lead?.ownerChatId ?? null);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const current = yield* AvalonSchedules.readSchedule(sql, orgId, row.scheduleId);
          if (
            current === undefined ||
            current.deletedAt !== null ||
            current.sourceEvent !== row.sourceEvent ||
            (yield* nativeLane(sql, current)) !== lane
          )
            return;
          yield* write({
            orgId,
            kind: "native",
            itemId: row.scheduleId,
            chatId: lane === "owner" ? chatId : row.chatId,
            state,
            closed: false,
            now,
          });
        }),
      );
    }
  });

  const lastCheckInActivity = new Map<
    AvalonOrgId,
    Effect.Success<ReturnType<typeof activeCheckIns>>
  >();
  const reconcile = Effect.fn("AvalonScheduledTasks.drain")(
    function* (orgId: AvalonOrgId) {
      // Pause, resume and delete take effect before Run now is handed to the handler.
      yield* schedules
        .applyTaps(orgId)
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Avalon schedule taps failed", { orgId, cause }),
          ),
        );
      yield* stageManualFires(orgId);
      const pending = yield* AvalonTriggerInbox.listPendingHandlerRows(
        sql,
        orgId,
        yield* Clock.currentTimeMillis,
        1,
        undefined,
        true,
      );
      yield* handler.drainNative(orgId);
      const activity = yield* activeCheckIns(sql, orgId);
      const prior = lastCheckInActivity.get(orgId) ?? [];
      if (
        pending.length > 0 ||
        activity.length !== prior.length ||
        activity.some(
          ({ itemId, runState }, index) =>
            itemId !== prior[index]?.itemId || runState !== prior[index]?.runState,
        )
      )
        yield* refresh.touch(orgId, "scheduled");
      lastCheckInActivity.set(orgId, activity);
      yield* syncNative(orgId);
    },
    (effect, orgId) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new AvalonScheduledTasksError({
              orgId,
              cause: SqlError.isSqlError(cause)
                ? toPersistenceSqlError("AvalonScheduledTasks")(cause)
                : cause,
            }),
        ),
      ),
  );

  /**
   * A lead's project is made at its first wake-up; its check-ins launch into it, so it is made here
   * first, for a new lead or one from before this. A failure waits a while; a wake-up also makes it.
   */
  const projectReady = new Set<string>();
  const projectFailedAt = new Map<string, number>();
  const ensureLeadProjects = Effect.fn("AvalonScheduledTasks.ensureLeadProjects")(function* (
    orgId: AvalonOrgId,
  ) {
    const leads = yield* sql<{ agentId: string; name: string; orgName: string }>`SELECT
        l.agent_id AS "agentId", l.name, o.name AS "orgName"
      FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      JOIN avalon_orgs o ON o.org_id = l.org_id
      WHERE l.org_id = ${orgId} ORDER BY l.agent_id`;
    const now = yield* Clock.currentTimeMillis;
    for (const lead of leads) {
      const key = `${orgId}:${lead.agentId}`;
      if (projectReady.has(key) || now - (projectFailedAt.get(key) ?? -Infinity) < 10 * 60_000)
        continue;
      const agentId = AvalonAgentId.make(lead.agentId);
      yield* ensureLeadProject(projects, memory, {
        orgId,
        agentId,
        orgName: lead.orgName,
        name: lead.name,
      }).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
        Effect.matchEffect({
          onSuccess: () => Effect.sync(() => projectReady.add(key)),
          onFailure: (cause) =>
            Effect.sync(() => projectFailedAt.set(key, now)).pipe(
              Effect.andThen(Effect.logWarning("Avalon lead project not made", { key, cause })),
            ),
        }),
      );
    }
  });

  yield* AvalonSchedules.watchStrayTasks().pipe(Effect.forkScoped);
  const seeded = new Set<string>();
  const lastMinutely = new Map<string, number>();
  const lastScheduleZone = new Map<string, string>();
  yield* ticks.register(
    "avalon-scheduled-tasks",
    Effect.gen(function* () {
      const orgs = yield* sql<{
        orgId: string;
      }>`SELECT org_id AS "orgId" FROM avalon_orgs ORDER BY org_id`;
      for (const { orgId } of orgs) {
        const now = yield* Clock.currentTimeMillis;
        // Lead projects and the owner's zone change rarely and matter at minute grain.
        const minutely = now - (lastMinutely.get(orgId) ?? -Infinity) >= MINUTE_MS;
        if (minutely) lastMinutely.set(orgId, now);
        if (minutely)
          yield* ensureLeadProjects(AvalonOrgId.make(orgId)).pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Avalon lead projects scan failed", { orgId, cause }),
            ),
          );
        if (!seeded.has(orgId))
          yield* seedCheckIns(AvalonOrgId.make(orgId), schedules).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.tap((wrote) =>
              Effect.sync(() => {
                if (wrote) seeded.add(orgId);
              }),
            ),
            Effect.catch((cause) =>
              Effect.logWarning("Avalon default check-ins not written", { orgId, cause }),
            ),
          );
        if (seeded.has(orgId))
          yield* Effect.gen(function* () {
            const id = AvalonOrgId.make(orgId);
            const scheduleZone = yield* ownerZone(id);
            if (!minutely && lastScheduleZone.get(orgId) === scheduleZone) return;
            yield* followOwnerZone(id, schedules);
            lastScheduleZone.set(orgId, scheduleZone);
          }).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.catch((cause) =>
              Effect.logWarning("Avalon default check-ins not moved to the owner's zone", {
                orgId,
                cause,
              }),
            ),
          );
        // A check-in the host slept through fires now, in this pass's drain.
        yield* missedCheckIns(AvalonOrgId.make(orgId), yield* Clock.currentTimeMillis).pipe(
          Effect.flatMap((fires) =>
            Effect.forEach(fires, (fire) => inbox.put(fire, Date.parse(fire.firedAt)), {
              discard: true,
            }),
          ),
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.catch((cause) =>
            Effect.logWarning("Avalon missed check-ins not caught up", { orgId, cause }),
          ),
        );
        yield* reconcile(AvalonOrgId.make(orgId)).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Avalon scheduled tasks tick failed", { orgId, cause }),
          ),
        );
      }
    }).pipe(
      Effect.catch((cause) => Effect.logWarning("Avalon scheduled tasks scan failed", { cause })),
    ),
  );
  return AvalonScheduledTasks.of({ reconcile });
});

export const layer = Layer.effect(AvalonScheduledTasks, make).pipe(
  Layer.provide(MemoryCache.layer),
  Layer.provideMerge(AvalonSchedules.layer),
);

export const layerWithHandler = layer.pipe(
  Layer.provideMerge(Layer.suspend(() => AvalonHandler.layer)),
);

export { isScheduledTask, scheduledTaskWidgetId };
