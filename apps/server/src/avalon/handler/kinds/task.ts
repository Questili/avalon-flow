import { agentWorkLimits } from "../../agentWorkLimits.ts";
import { foldIntoWaitingRun } from "../../lead/cardTapDeliveries.ts";
import { heldUntil, OVERLAPPING_RUN } from "../../scheduled/runs.ts";
import { notice } from "../../scheduled/notice.ts";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import {
  AvalonEvent,
  AvalonEventId,
  AvalonMemoryItemId,
  AvalonScheduledTaskCard,
  type MemoryItemEvery,
  type MemoryItemHead,
  avalonScheduledTaskWidgetId,
} from "@t3tools/contracts/avalonLead";
import {
  AvalonTriggerFired,
  AvalonTriggerFireId,
  AvalonTriggerId,
} from "@t3tools/contracts/avalonTriggers";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Repository from "../../chat/AvalonChatRepository.ts";
import * as AvalonBudget from "../../lead/AvalonBudget.ts";
import * as LeadDelivery from "../../lead/LeadDelivery.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import * as Memory from "../../memory/Memory.ts";
import * as MemoryCache from "../../memory/MemoryCache.ts";
import { readScheduledTask, scheduledTaskTriggerId } from "../../widgets/scheduledTaskCard.ts";
import { cardChatFor, firingOrigin } from "../../triggers/deferralOrigin.ts";
import { hex } from "../../triggers/deferrals.ts";
import * as AvalonSchedules from "../../triggers/avalonSchedules.ts";
import { recordSkips } from "../../host/offlineSkips.ts";
import { iso } from "../../dayText.ts";

import { admit } from "../admit.ts";
import { staleness } from "../stale.ts";

const decodeCard = Schema.decodeUnknownEffect(AvalonScheduledTaskCard);
const encodeFire = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerFired));
const decodeEvent = Schema.decodeUnknownEffect(AvalonEvent);

export const scheduledTaskWidgetId = (orgId: AvalonOrgId, itemId: string) =>
  AvalonWidgetId.make(avalonScheduledTaskWidgetId(orgId, itemId));

/** A deferral with `every` is a scheduled task; it runs while open, valid and unique. */
export const isScheduledTask = (item: MemoryItemHead) =>
  item.kind === "deferral" && item.every !== undefined;
export const armed = (item: MemoryItemHead & { readonly duplicate?: boolean }) =>
  isScheduledTask(item) &&
  item.status === "open" &&
  item.invalid_at === null &&
  item.superseded_by === null &&
  item.duplicate !== true;

export const cardState = (
  item: { readonly id: string; readonly title: string; readonly every: MemoryItemEvery },
  timeZone: string,
  status: AvalonScheduledTaskCard["status"],
  nextRunAt: number | null,
  lastRun: AvalonScheduledTaskCard["lastRun"],
): AvalonScheduledTaskCard => ({
  itemId: AvalonMemoryItemId.make(item.id),
  title: item.title,
  every: item.every,
  timeZone,
  status,
  nextRunAt: nextRunAt === null ? null : iso(nextRunAt),
  lastRun,
});

const triggerNext = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, itemId: string) =>
  sql<{ nextRunAt: number | null }>`SELECT next_run_at AS "nextRunAt" FROM avalon_triggers
    WHERE org_id = ${orgId} AND trigger_id = ${scheduledTaskTriggerId(itemId)} ORDER BY trigger_id`.pipe(
    Effect.map((rows) => rows[0]?.nextRunAt ?? null),
  );

export const makeTask = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const memory = yield* Memory.Memory;
  const cache = yield* MemoryCache.MemoryCache;
  const repo = yield* Repository.AvalonChatRepository;
  const budget = yield* AvalonBudget.AvalonBudget;
  const deliveries = yield* LeadDelivery.AvalonLeadDelivery;
  const cards = yield* LeadDelivery.makeCardWriter;
  const clearTap = (orgId: AvalonOrgId, itemId: AvalonMemoryItemId, at: number) =>
    clearTaskTap(sql, orgId, itemId, at);
  const clearReplacedTap = Effect.fn("AvalonHandler.clearReplacedTaskTap")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    at: number,
  ) {
    yield* clearTap(orgId, itemId, at);
    return {
      outcome: "skipped",
      reason: "the task now has a native schedule.",
      countsAsFailure: true,
    } as const;
  });
  const giveUp = Effect.fn("AvalonHandler.giveUpTask")(function* (
    fire: AvalonTriggerFired,
    now: number,
    permanent: boolean,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "scheduled_task") return;
    const { itemId } = payload.subject;
    if (isTaskTap(fire)) yield* clearTap(orgId, itemId, Date.parse(fire.dueAt));
    const ownerLead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    if (ownerLead === undefined) return;
    const [card] = yield* sql<{ title: string | null }>`SELECT
      CASE WHEN json_valid(state_json) THEN json_extract(state_json, '$.title') END AS title
      FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${scheduledTaskWidgetId(orgId, itemId)}`;
    const title = typeof card?.title === "string" ? card.title : itemId;
    yield* notice(
      orgId,
      ownerLead.ownerChatId,
      fire.fireId,
      permanent
        ? taskFallback(ownerLead.name, title)
        : `Skipped "${title}": ${staleness.task.reason}`,
      now,
    ).pipe(Effect.provideService(Repository.AvalonChatRepository, repo));
  });
  const prepare = Effect.fn("AvalonHandler.prepareTask")(function* (
    fire: AvalonTriggerFired,
    now: number,
  ) {
    const { orgId, payload } = fire;
    if (payload.kind !== "time" || payload.subject.type !== "scheduled_task") return;
    const { itemId } = payload.subject;
    const runId = fire.fireId;
    const dueAt = Date.parse(fire.dueAt);
    const manual = isTaskTap(fire);
    if (payload.triggerId === `native:${itemId}`) return;
    if ((yield* AvalonSchedules.readSchedule(sql, orgId, itemId)) !== undefined)
      return manual
        ? Effect.gen(function* () {
            if ((yield* AvalonSchedules.readSchedule(sql, orgId, itemId)) !== undefined)
              return yield* clearReplacedTap(orgId, itemId, dueAt);
          })
        : undefined;
    const stale =
      !manual &&
      (yield* agentWorkLimits) &&
      now - dueAt > staleness.task.skipAfterMs &&
      (yield* heldUntil(sql, fire)) === null;
    const item = yield* memory.readItemQuietly(orgId, itemId, "triggers").pipe(
      Effect.map((found) => found.head),
      Effect.catchTags({
        MemoryNotFound: () => Effect.undefined,
        MemoryDuplicateId: () => Effect.undefined,
      }),
    );
    const timeZone = yield* cache.ownerTimeZone(orgId);
    const lead =
      item === undefined
        ? undefined
        : yield* liveLead(sql, orgId, { chatId: item.chat, prefer: CHIEF_OF_STAFF_DOMAIN });
    const origin = lead === undefined ? undefined : yield* firingOrigin(sql, orgId, item, lead);
    const admission = yield* admit(orgId, lead, "P2").pipe(
      Effect.provideService(AvalonBudget.AvalonBudget, budget),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    const queueIfArmed = Effect.gen(function* () {
      const row = yield* readScheduledTask(sql, orgId, itemId);
      const widget = yield* repo.getWidget({
        orgId,
        widgetId: scheduledTaskWidgetId(orgId, itemId),
      });
      if (
        row === undefined ||
        row.state !== "active" ||
        item === undefined ||
        !armed(item) ||
        (!manual && row.paused === 1) ||
        (manual && row.runNowAt !== dueAt)
      )
        return {
          outcome: "skipped",
          reason: "the task is no longer armed.",
          countsAsFailure: true,
        } as const;
      const card = Option.isSome(widget)
        ? yield* decodeCard(widget.value.state).pipe(Effect.option)
        : Option.none<AvalonScheduledTaskCard>();
      const nextRunAt = yield* triggerNext(sql, orgId, itemId);
      const base =
        Option.isSome(card) && item.every !== undefined
          ? card.value
          : item.every === undefined
            ? undefined
            : cardState(
                { id: item.id, title: item.title, every: item.every },
                timeZone,
                "active",
                nextRunAt,
                null,
              );
      if (base === undefined)
        return {
          outcome: "skipped",
          reason: "the task is no longer armed.",
          countsAsFailure: true,
        } as const;
      const at = iso(dueAt);
      const settleCard = (lastRun: AvalonScheduledTaskCard["lastRun"]) =>
        Option.isSome(widget)
          ? cards.update(
              widget.value,
              {
                ...base,
                nextRunAt: base.status === "paused" || nextRunAt === null ? null : iso(nextRunAt),
                lastRun,
              },
              now,
            )
          : Effect.void;
      const skip = Effect.fn("AvalonHandler.skipTask")(function* (why: string) {
        yield* settleCard({ at, status: "skipped", note: why });
        const chatId =
          row.chatId === null
            ? lead?.ownerChatId
            : yield* cardChatFor(sql, orgId, row.chatId, lead?.ownerChatId ?? null);
        if (chatId !== undefined && chatId !== null)
          yield* notice(
            orgId,
            AvalonChatId.make(chatId),
            runId,
            `Skipped "${item.title}": ${why}`,
            now,
          ).pipe(Effect.provideService(Repository.AvalonChatRepository, repo));
        return { outcome: "skipped", reason: why, countsAsFailure: true } as const;
      });
      if (admission !== undefined || lead === undefined)
        return yield* skip(admission ?? "there is no agent to run it.");
      if (stale) {
        yield* recordSkips(orgId, "scheduled", [
          { ref: fire.fireId, reason: "time_passed", at: dueAt },
        ]).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        return yield* skip(staleness.task.reason);
      }
      // One run per schedule waits: this occurrence folds into one still owed or going.
      if (
        yield* foldIntoWaitingRun(orgId, scheduledTaskWidgetId(orgId, itemId)).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        )
      ) {
        // Its card keeps the waiting run's status and moves on to the next time.
        yield* settleCard(base.lastRun);
        return { outcome: "skipped", code: "overlap", reason: OVERLAPPING_RUN } as const;
      }
      const dedupeKey = `scheduled:${runId}`;
      const eventId = AvalonEventId.make(
        `scheduled_${hex(`${orgId.length}:${orgId}${dedupeKey}`)}`,
      );
      const event = yield* decodeEvent({
        _tag: "deferral.due",
        eventId,
        orgId,
        agentId: lead.agentId,
        receivedAt: fire.firedAt,
        provenance: { _tag: "system" },
        dedupeKey,
        subject: { type: "scheduled_task", itemId, runId, triggerId: payload.triggerId },
        lateByMs: Math.max(0, now - dueAt),
        ...(origin === undefined ? {} : { origin }),
      });
      const running = {
        ...base,
        nextRunAt: nextRunAt === null ? null : iso(nextRunAt),
        lastRun: { at, status: "running" as const },
      };
      yield* deliveries.handOff(event, {
        orgId,
        eventId,
        kind: "scheduled_task",
        agentId: AvalonAgentId.make(lead.agentId),
        chatId: lead.ownerChatId,
        widget: {
          widgetId: scheduledTaskWidgetId(orgId, itemId),
          type: "scheduled_task",
          state: running,
        },
        fallbackBody: taskFallback(lead.name, item.title),
        deadlineAt: now + LeadDelivery.DELIVERY_DEADLINE_MS.scheduled_task,
      });
      yield* settleCard(running.lastRun);

      return { outcome: "queued" } as const;
    });
    return Effect.gen(function* () {
      if ((yield* AvalonSchedules.readSchedule(sql, orgId, itemId)) !== undefined)
        return manual ? yield* clearReplacedTap(orgId, itemId, dueAt) : undefined;
      const result = yield* queueIfArmed;
      if (manual) yield* clearTap(orgId, itemId, dueAt);
      return result;
    });
  });
  return {
    prepare,
    stage: (orgId: AvalonOrgId) =>
      stageTaskTaps(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
    matches: (payload: AvalonTriggerFired["payload"]) =>
      payload.kind === "time" && payload.subject.type === "scheduled_task",
    failureMessage: "Avalon scheduled run failed",
    giveUp,
    checkAgainAt: (fire: AvalonTriggerFired) =>
      isTaskTap(fire) ? Infinity : Date.parse(fire.dueAt) + staleness.task.skipAfterMs + 1,
  };
});

const taskTapId = (itemId: string, at: number) => `${scheduledTaskTriggerId(itemId)}:now:${at}`;

export const taskFallback = (name: string, title: string) =>
  `${name} couldn't finish "${title}" this time.`;
const isTaskTap = (fire: AvalonTriggerFired) =>
  fire.payload.kind === "time" &&
  fire.payload.subject.type === "scheduled_task" &&
  fire.fireId === taskTapId(fire.payload.subject.itemId, Date.parse(fire.dueAt));

const clearTaskTap = Effect.fn("AvalonHandler.clearTaskTap")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  itemId: AvalonMemoryItemId,
  at: number,
) {
  const changed = yield* sql`UPDATE avalon_scheduled_tasks SET run_now_at = NULL
    WHERE org_id = ${orgId} AND item_id = ${itemId} AND run_now_at = ${at} RETURNING item_id`;
  return changed.length > 0;
});

export const clearDroppedTaskTap = Effect.fn("AvalonHandler.clearDroppedTaskTap")(function* (
  sql: SqlClient.SqlClient,
  fire: AvalonTriggerFired,
) {
  const { payload } = fire;
  if (!isTaskTap(fire) || payload.kind !== "time" || payload.subject.type !== "scheduled_task")
    return;
  const at = Date.parse(fire.dueAt);
  if (yield* clearTaskTap(sql, fire.orgId, payload.subject.itemId, at))
    return { itemId: payload.subject.itemId, at };
});

const stageTaskTaps = Effect.fn("AvalonHandler.stageTaskTaps")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const taps = yield* sql<{
    itemId: string;
    at: number;
  }>`SELECT item_id AS "itemId", run_now_at AS at
    FROM avalon_scheduled_tasks WHERE org_id = ${orgId} AND run_now_at IS NOT NULL
    ORDER BY run_now_at, item_id LIMIT 100`;
  for (const { itemId, at } of taps) {
    const fire = {
      orgId,
      fireId: AvalonTriggerFireId.make(taskTapId(itemId, at)),
      dueAt: iso(at),
      firedAt: iso(at),
      lateByMs: 0,
      payload: {
        kind: "time",
        triggerId: AvalonTriggerId.make(scheduledTaskTriggerId(itemId)),
        subject: { type: "scheduled_task", itemId: AvalonMemoryItemId.make(itemId) },
      },
    } satisfies AvalonTriggerFired;
    yield* sql`INSERT INTO avalon_trigger_inbox (org_id, fire_id, payload_json, received_at)
      VALUES (${orgId}, ${fire.fireId}, ${yield* encodeFire(fire)}, ${at})
      ON CONFLICT (org_id, fire_id) DO NOTHING`;
  }
});
