import {
  personAccess,
  rememberSchedule,
  reminderPerson,
  scheduleRows,
  scheduledId,
} from "../scheduled/rows.ts";
import { canResume } from "../scheduled/controls.ts";
import { LIVE_RUN_STATES, scheduledMoved } from "../scheduled/wait.ts";
import { AvalonChatId, type AvalonPersonId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  type AvalonDeferralCard,
  AvalonMemoryItemId,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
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
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { textLocale } from "../work/companyProfile.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Memory from "../memory/Memory.ts";
import * as MemoryCache from "../memory/MemoryCache.ts";
import {
  confirmText,
  DeferralSnapshot,
  deferralSnapshot,
  deferralTriggerId,
  planDeferral,
  makeDeferralCards,
  memoryCloseReason,
  promiserLead,
  type DeferralPhase,
  type DeferralPlan,
} from "./deferrals.ts";
import { askerOf, cardChatFor, sharedChatOf, wordsReadable } from "./deferralOrigin.ts";
import { isScheduledTask, syncScheduledTasks } from "./scheduledTasks.ts";
import { pauseTriggers } from "./AvalonTriggerStore.ts";
import { iso } from "../dayText.ts";

export class AvalonTriggerSyncError extends Schema.TaggedError<AvalonTriggerSyncError>()(
  "AvalonTriggerSyncError",
  { orgId: AvalonOrgId, cause: Schema.Defect() },
) {}

type SyncItem = MemoryItemHead & { readonly duplicate?: boolean };
export type SyncResult = "armed" | "disarmed" | "unchanged";

export class AvalonTriggerService extends Context.Service<
  AvalonTriggerService,
  {
    /** Upserts or disarms one deferral's triggers from its front matter. Idempotent. */
    readonly syncItem: (item: SyncItem) => Effect.Effect<SyncResult, AvalonTriggerSyncError>;
    /** Syncs a whole snapshot; armed deferrals missing from it are disarmed. */
    readonly syncOrg: (
      orgId: AvalonOrgId,
      items: ReadonlyArray<SyncItem>,
    ) => Effect.Effect<void, AvalonTriggerSyncError>;
  }
>()("t3/avalon/triggers/AvalonTriggerService") {}

const phases: ReadonlyArray<DeferralPhase> = ["heads_up", "due"];
const disarmedPlan: DeferralPlan = { armed: false, dueAt: null, onDue: "remind", phases: [] };
const encodeSchedule = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSchedule));
const decodeSchedule = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonTriggerSchedule));
const encodeSubject = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSubject));
const encodeSnapshot = Schema.encodeEffect(Schema.fromJsonString(DeferralSnapshot));

interface StoredTrigger {
  readonly runAt: number | undefined;
  readonly enabled: boolean;
  readonly nextRunAt: number | null;
}
interface Stored {
  readonly run: {
    readonly state: string;
    readonly dueAt: number | null;
    readonly onDue: string;
    readonly movedFrom: number | null;
  };
  readonly triggers: Map<DeferralPhase, StoredTrigger>;
}

// A fired `once` keeps its runAt with next_run_at cleared; re-syncing must not refire it.
const triggerCurrent = (runAt: number | undefined, row: StoredTrigger | undefined) =>
  runAt === undefined
    ? row === undefined || (!row.enabled && row.nextRunAt === null)
    : row?.enabled === true && row.runAt === runAt;

// A [Monday] tap moves the run, not memory: it holds while memory keeps the due it moved from.
const sameDue = (plan: DeferralPlan, stored: Stored) =>
  stored.run.dueAt === plan.dueAt || stored.run.movedFrom === plan.dueAt;

// An Undo or a lead's cancel holds while the item is open at that due time; once memory
// records the cancel, the run disarms and its card closes.
const isUndone = (plan: DeferralPlan, stored: Stored | undefined) =>
  stored?.run.state === "undone" && plan.armed && sameDue(plan, stored);

// Memory keeps a reminder or follow-up open after its due; what its run came to at that due
// (reminded, Done, started, chased, asked) holds, so a resync never arms or fires it again.
const SETTLED = new Set(["reminded", "done", "started", "chased", "asked"]);
const isSettled = (plan: DeferralPlan, stored: Stored | undefined) =>
  stored !== undefined &&
  SETTLED.has(stored.run.state) &&
  plan.armed &&
  stored.run.onDue === plan.onDue &&
  sameDue(plan, stored);

/** Memory's plan, or after a [Monday] tap the same plan moved to the run's due, fires included. */
const effectivePlan = (plan: DeferralPlan, stored: Stored | undefined): DeferralPlan => {
  const moved = stored?.run.dueAt;
  if (stored === undefined || moved === null || moved === undefined || plan.dueAt === null)
    return plan;
  if (stored.run.movedFrom !== plan.dueAt || moved === plan.dueAt) return plan;
  const shift = moved - plan.dueAt;
  return {
    ...plan,
    dueAt: moved,
    phases: plan.phases.map((entry) => ({ ...entry, runAt: entry.runAt + shift })),
  };
};

const isCurrent = (memoryPlan: DeferralPlan, stored: Stored | undefined) => {
  const plan = effectivePlan(memoryPlan, stored);
  return (
    isUndone(memoryPlan, stored) ||
    isSettled(memoryPlan, stored) ||
    (phases.every((phase) =>
      triggerCurrent(
        plan.phases.find((entry) => entry.phase === phase)?.runAt,
        stored?.triggers.get(phase),
      ),
    ) &&
      (plan.armed
        ? stored !== undefined &&
          stored.run.state !== "disarmed" &&
          stored.run.dueAt === plan.dueAt &&
          stored.run.onDue === plan.onDue
        : stored === undefined || stored.run.state === "disarmed"))
  );
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cache = yield* MemoryCache.MemoryCache;
  const repo = yield* Repository.AvalonChatRepository;
  const hub = yield* Effect.serviceOption(AvalonChatHub);
  const cards = yield* makeDeferralCards;
  const scheduled = Effect.fn("AvalonTriggerService.syncScheduled")(
    function* (orgId: AvalonOrgId, items: ReadonlyArray<SyncItem>, complete: boolean) {
      yield* syncScheduledTasks({
        orgId,
        items,
        complete,
        timeZone: yield* cache.ownerTimeZone(orgId),
        now: yield* Clock.currentTimeMillis,
      });
    },
    (effect) =>
      Option.isSome(hub) ? Effect.provideService(effect, AvalonChatHub, hub.value) : effect,
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.provideService(Repository.AvalonChatRepository, repo),
  );

  // Trigger rows are only written in the same transaction as their run row.
  const readStored = Effect.fn("AvalonTriggerService.readStored")(function* (
    orgId: AvalonOrgId,
    itemId?: AvalonMemoryItemId,
  ) {
    const rows = yield* sql<{
      itemId: string;
      state: string;
      dueAt: number | null;
      onDue: string;
      movedFrom: number | null;
      triggerId: string | null;
      schedule: string | null;
      enabled: number | null;
      nextRunAt: number | null;
    }>`
      SELECT r.item_id AS "itemId", r.state, r.due_at AS "dueAt", r.on_due AS "onDue",
        json_extract(r.snapshot_json, '$.movedFrom') AS "movedFrom", t.trigger_id AS "triggerId", t.schedule_json AS schedule,
        t.enabled, t.next_run_at AS "nextRunAt"
      FROM avalon_deferral_runs r
      LEFT JOIN avalon_triggers t ON t.org_id = r.org_id
        AND t.trigger_id IN ('deferral:' || r.item_id || ':heads_up', 'deferral:' || r.item_id || ':due')
      WHERE r.org_id = ${orgId} ${itemId === undefined ? sql`` : sql`AND r.item_id = ${itemId}`}
      ORDER BY r.item_id, t.trigger_id
    `;
    const stored = new Map<string, Stored>();
    for (const row of rows) {
      let entry = stored.get(row.itemId);
      if (entry === undefined) {
        entry = {
          run: { state: row.state, dueAt: row.dueAt, onDue: row.onDue, movedFrom: row.movedFrom },
          triggers: new Map(),
        };
        stored.set(row.itemId, entry);
      }
      const phase = phases.find((each) => deferralTriggerId(row.itemId, each) === row.triggerId);
      if (phase === undefined || row.schedule === null) continue;
      // An undecodable row reads as stale, so the next apply overwrites it instead of failing the org.
      const schedule = yield* decodeSchedule(row.schedule).pipe(Effect.option);
      entry.triggers.set(phase, {
        runAt:
          Option.isSome(schedule) && schedule.value.type === "once"
            ? Date.parse(schedule.value.runAt)
            : Number.NaN,
        enabled: row.enabled === 1,
        nextRunAt: row.nextRunAt,
      });
    }
    return stored;
  });

  const writeTrigger = Effect.fn("AvalonTriggerService.writeTrigger")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    phase: DeferralPhase,
    runAt: number | undefined,
    timeZone: string,
    now: number,
  ) {
    const id = deferralTriggerId(itemId, phase);
    if (runAt === undefined)
      return yield* pauseTriggers(orgId, [id], now).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
    const schedule = yield* encodeSchedule({ type: "once", runAt: iso(runAt) });
    const subject = yield* encodeSubject({ type: "deferral", itemId, phase });
    const inserted = yield* sql`
      INSERT INTO avalon_triggers (trigger_id, org_id, subject_json, schedule_json, time_zone, enabled,
        next_run_at, last_fire_id, created_at, updated_at)
      VALUES (${id}, ${orgId}, ${subject}, ${schedule}, ${timeZone}, 1, ${runAt}, NULL, ${now}, ${now})
      ON CONFLICT DO NOTHING RETURNING trigger_id
    `;
    if (inserted.length === 0)
      yield* sql`UPDATE avalon_triggers SET subject_json = ${subject}, schedule_json = ${schedule},
        time_zone = ${timeZone}, enabled = 1, next_run_at = ${runAt},
        updated_at = max(updated_at, ${now})
        WHERE org_id = ${orgId} AND trigger_id = ${id}`;
  });

  const syncCard = Effect.fn("AvalonTriggerService.syncCard")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    item: SyncItem | undefined,
    plan: DeferralPlan,
    timeZone: string,
    now: number,
    agentReminder: boolean,
  ) {
    if (!plan.armed || plan.dueAt === null || item === undefined)
      return yield* cards.close({ orgId, itemId, now, closed: memoryCloseReason(item) });
    if (agentReminder)
      return yield* cards.close({ orgId, itemId, now, closed: undefined, fired: true });
    // A shared chat's own reminder shows there, with who asked, so its people can see and stop it.
    const own = plan.onDue === "remind" ? yield* sharedChatOf(sql, orgId, item) : undefined;
    const askedBy = own === undefined ? undefined : yield* askerOf(sql, orgId, item.said_by);
    // Its title only while everyone there could read where it was set.
    const titled =
      own === undefined ||
      (item.source_event !== undefined && (yield* wordsReadable(sql, orgId, item.source_event)));
    const state: AvalonDeferralCard = {
      ...(askedBy === undefined ? {} : { askedBy }),
      itemId,
      title: titled ? item.title : "",
      dueAt: iso(plan.dueAt),
      onDue: plan.onDue,
      text: confirmText(plan.dueAt, plan.onDue, {
        zone: timeZone,
        locale: yield* textLocale(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      }),
      actions: ["undo"],
    };
    // Only avalon_defer items name a chat; other deferrals arm without a card. A remind or ask for
    // one person needs none: the lead's own reply already said when. A shared chat's has one.
    let chatId: AvalonChatId | null = own?.open === true ? own.chatId : null;
    if (
      item.chat !== undefined &&
      (plan.onDue === "start" || plan.onDue === "chase") &&
      !(item.trust === "member" && item.for_chat !== true)
    ) {
      // Once its chat was shared, the card goes to the owner chat of the lead it fires with.
      const lead = yield* promiserLead(sql, orgId, item);
      chatId = yield* cardChatFor(sql, orgId, item.chat, lead?.ownerChatId ?? null);
      if (chatId === null)
        yield* Effect.logWarning("Deferral chat is not in its organization", { orgId, itemId });
    }
    yield* cards.write({
      orgId,
      itemId,
      state,
      chatId,
      now,
      saidBy: item.said_by,
      sharedReminder: own !== undefined,
    });
  });

  const indexDeferral = Effect.fn("AvalonTriggerService.indexDeferral")(function* (
    item: SyncItem,
    plan: DeferralPlan,
  ) {
    const agentReminder =
      plan.onDue === "remind" && (yield* reminderPerson(sql, item)) === undefined;
    const agent = agentReminder ? yield* promiserLead(sql, item.orgId, item) : undefined;
    yield* rememberSchedule(
      item,
      scheduledId("once", item.id),
      agentReminder ? (agent ?? null) : undefined,
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const personalSource =
      (plan.onDue === "remind" || plan.onDue === "ask" || plan.onDue === "start") &&
      item.trust === "member" &&
      item.for_chat !== true &&
      item.chat !== undefined &&
      item.source_event !== undefined
        ? { chat: item.chat, sourceEvent: item.source_event }
        : undefined;
    return { agentReminder, agentId: agent?.agentId, personalSource };
  });

  const refreshDeferralIndex = Effect.fn("AvalonTriggerService.refreshDeferralIndex")(function* (
    item: SyncItem,
    plan: DeferralPlan,
  ) {
    const { agentId, personalSource } = yield* indexDeferral(item, plan);
    const next = agentId ?? null;
    if (personalSource !== undefined)
      yield* sql`UPDATE avalon_deferral_runs SET snapshot_json = json_set(snapshot_json, '$.source',
        json_object('chat', ${personalSource.chat}, 'sourceEvent', ${personalSource.sourceEvent}))
        WHERE org_id = ${item.orgId} AND item_id = ${item.id} AND json_valid(snapshot_json)
          AND (json_extract(snapshot_json, '$.source.sourceEvent') IS NOT ${personalSource.sourceEvent}
            OR json_extract(snapshot_json, '$.source.chat') IS NOT ${personalSource.chat})`;
    yield* sql`UPDATE avalon_deferral_runs SET snapshot_json = CASE WHEN ${next} IS NULL
        THEN json_remove(snapshot_json, '$.reminderAgent')
        ELSE json_set(snapshot_json, '$.reminderAgent', ${next}) END
      WHERE org_id = ${item.orgId} AND item_id = ${item.id} AND json_valid(snapshot_json)
        AND json_extract(snapshot_json, '$.reminderAgent') IS NOT ${next}`;
  }, sql.withTransaction);

  const apply = Effect.fn("AvalonTriggerService.apply")(function* (
    orgId: AvalonOrgId,
    itemId: AvalonMemoryItemId,
    item: SyncItem | undefined,
    plan: DeferralPlan,
    timeZone: string,
    now: number,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const [org] = yield* sql`SELECT 1 FROM avalon_orgs WHERE org_id = ${orgId} ORDER BY org_id`;
        if (org === undefined) return yield* Effect.fail("unknown_org" as const);
        const stored = (yield* readStored(orgId, itemId)).get(itemId);
        if (isCurrent(plan, stored)) {
          if (plan.armed && item !== undefined) yield* refreshDeferralIndex(item, plan);
          return "unchanged" as const;
        }
        const reminder =
          plan.armed && item !== undefined ? yield* indexDeferral(item, plan) : undefined;
        for (const phase of phases) {
          const runAt = plan.phases.find((entry) => entry.phase === phase)?.runAt;
          if (!triggerCurrent(runAt, stored?.triggers.get(phase)))
            yield* writeTrigger(orgId, itemId, phase, runAt, timeZone, now);
        }
        if (plan.armed && item !== undefined) {
          const snapshot = yield* encodeSnapshot({
            ...deferralSnapshot(item, null),
            ...(reminder?.personalSource === undefined ? {} : { source: reminder.personalSource }),
            ...(reminder?.agentId === undefined ? {} : { reminderAgent: reminder.agentId }),
          });
          const inserted = yield* sql`
            INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json, updated_at)
            VALUES (${orgId}, ${itemId}, 'armed', ${plan.dueAt}, ${plan.onDue}, ${snapshot}, ${now})
            ON CONFLICT DO NOTHING RETURNING item_id
          `;
          if (inserted.length === 0)
            yield* sql`UPDATE avalon_deferral_runs SET state = 'armed', due_at = ${plan.dueAt},
              on_due = ${plan.onDue}, snapshot_json = ${snapshot}, updated_at = ${now}
              WHERE org_id = ${orgId} AND item_id = ${itemId}`;
        } else
          yield* sql`UPDATE avalon_deferral_runs SET state = 'disarmed', updated_at = ${now}
            WHERE org_id = ${orgId} AND item_id = ${itemId} AND state <> 'disarmed'`;
        yield* syncCard(orgId, itemId, item, plan, timeZone, now, reminder?.agentReminder === true);
        yield* scheduledMoved(orgId);
        return plan.armed ? ("armed" as const) : ("disarmed" as const);
      }),
    );
  });

  const wrap = (orgId: AvalonOrgId) =>
    Effect.mapError(
      (cause: unknown) =>
        new AvalonTriggerSyncError({
          orgId,
          cause: SqlError.isSqlError(cause)
            ? toPersistenceSqlError("AvalonTriggerService.sync")(cause)
            : cause,
        }),
    );

  return AvalonTriggerService.of({
    syncItem: Effect.fn("AvalonTriggerService.syncItem")(function* (item) {
      if (isScheduledTask(item)) {
        yield* scheduled(item.orgId, [item], false).pipe(wrap(item.orgId));
        return "unchanged" as const;
      }
      if (item.kind !== "deferral") return "unchanged" as const;
      const timeZone = yield* cache.ownerTimeZone(item.orgId);
      const now = yield* Clock.currentTimeMillis;
      const plan = planDeferral(item);
      const stored = yield* readStored(item.orgId, item.id).pipe(wrap(item.orgId));
      if (isCurrent(plan, stored.get(item.id))) return "unchanged" as const;
      return yield* apply(item.orgId, item.id, item, plan, timeZone, now).pipe(wrap(item.orgId));
    }),
    syncOrg: Effect.fn("AvalonTriggerService.syncOrg")(function* (orgId, items) {
      const stored = yield* readStored(orgId).pipe(wrap(orgId));
      const present = new Set<string>();
      const pending: Array<readonly [AvalonMemoryItemId, SyncItem | undefined, DeferralPlan]> = [];
      yield* scheduled(orgId, items, true).pipe(
        wrap(orgId),
        Effect.catch((error) =>
          Effect.logWarning("Could not sync scheduled tasks", { orgId, cause: error }),
        ),
      );
      for (const item of items) {
        if (item.orgId !== orgId || item.kind !== "deferral" || isScheduledTask(item)) continue;
        present.add(item.id);
        const plan = planDeferral(item);
        if (!isCurrent(plan, stored.get(item.id))) pending.push([item.id, item, plan]);
        else if (plan.armed) yield* refreshDeferralIndex(item, plan).pipe(wrap(orgId));
      }
      for (const [itemId, entry] of stored)
        // A cancelled run stays cancelled while its item is away, and when it comes back unchanged.
        if (!present.has(itemId) && entry.run.state !== "disarmed" && entry.run.state !== "undone")
          pending.push([AvalonMemoryItemId.make(itemId), undefined, disarmedPlan]);
      if (pending.length === 0) return;
      const timeZone = yield* cache.ownerTimeZone(orgId);
      const now = yield* Clock.currentTimeMillis;
      const failures: Array<AvalonTriggerSyncError> = [];
      for (const [itemId, item, plan] of pending)
        yield* apply(orgId, itemId, item, plan, timeZone, now).pipe(
          wrap(orgId),
          Effect.catch((error) => {
            failures.push(error);
            return Effect.logWarning("Could not sync deferral", { orgId, itemId, cause: error });
          }),
        );
      if (failures.length > 0) return yield* failures[0]!;
    }),
  });
});

/**
 * The Undo on a deferral's confirm card, inside the caller's transaction. Compare-and-set on
 * the armed run at `dueAt`: false once a fire was handled or the item moved, so a late Undo
 * changes nothing. The deferral flow drops a pending fire whose run is `undone`.
 */
export const undoDeferral = Effect.fn("AvalonTriggerService.undoDeferral")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly itemId: AvalonMemoryItemId;
  readonly dueAt: number;
  readonly now: number;
  readonly stoppedBy?: string | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId, itemId, dueAt, now, stoppedBy } = input;
  const undone =
    stoppedBy === undefined
      ? yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
            snapshot_json = CASE WHEN json_valid(snapshot_json)
              THEN json_remove(snapshot_json, '$.hiddenFor')
              ELSE snapshot_json END,
            updated_at = ${now}
          WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${dueAt} AND state = 'armed'
          RETURNING item_id`
      : yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
            snapshot_json = CASE WHEN json_valid(snapshot_json)
              THEN json_set(json_remove(snapshot_json, '$.hiddenFor'), '$.stoppedBy', ${stoppedBy}, '$.stoppedAt', ${now})
              ELSE snapshot_json END,
            updated_at = ${now}
          WHERE org_id = ${orgId} AND item_id = ${itemId} AND due_at = ${dueAt} AND state = 'armed'
          RETURNING item_id`;
  if (undone.length === 0) return false;
  yield* scheduledMoved(orgId);
  yield* pauseTriggers(
    orgId,
    [deferralTriggerId(itemId, "heads_up"), deferralTriggerId(itemId, "due")],
    now,
  );
  return true;
});

/**
 * A lead's cancel, inside the caller's transaction: stops the run and its triggers now, so it
 * never fires while the cancel waits for the wake-up's memory commit. False once it already fired.
 */
export const cancelDeferralRun = Effect.fn("AvalonTriggerService.cancelDeferralRun")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly now: number;
    readonly stoppedBy?: string | undefined;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const { orgId, itemId, now, stoppedBy } = input;
    const stopped =
      stoppedBy === undefined
        ? yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
              snapshot_json = CASE WHEN json_valid(snapshot_json)
                THEN json_remove(snapshot_json, '$.hiddenFor')
                ELSE snapshot_json END,
              updated_at = ${now}
            WHERE org_id = ${orgId} AND item_id = ${itemId}
              AND state IN ${sql.in(LIVE_RUN_STATES)} RETURNING item_id`
        : yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
              snapshot_json = CASE WHEN json_valid(snapshot_json)
                THEN json_set(json_remove(snapshot_json, '$.hiddenFor'), '$.stoppedBy', ${stoppedBy}, '$.stoppedAt', ${now})
                ELSE snapshot_json END,
              updated_at = ${now}
            WHERE org_id = ${orgId} AND item_id = ${itemId}
              AND state IN ${sql.in(LIVE_RUN_STATES)} RETURNING item_id`;
    if (stopped.length === 0) return false;
    yield* scheduledMoved(orgId);
    yield* pauseTriggers(
      orgId,
      [deferralTriggerId(itemId, "heads_up"), deferralTriggerId(itemId, "due")],
      now,
    );
    return true;
  },
);

/**
 * Re-arms any stopped or cancelled deferral run and its `due` trigger. `restartedBy` is who
 * started it again: when due it runs with their reach, not its setter's (`Deferrals.start`).
 */
export const rearmDeferralRun = Effect.fn("AvalonTriggerService.rearmDeferralRun")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly itemId: AvalonMemoryItemId;
    readonly now: number;
    readonly restartedBy: AvalonPersonId;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const { orgId, itemId, now, restartedBy } = input;
    // Someone else's snooze still to come stays: it comes back snoozed until then.
    const [snooze] = yield* sql<{ until: number | null; by: string | null }>`SELECT
      json_extract(snapshot_json, '$.snoozedUntil') AS until,
      json_extract(snapshot_json, '$.snoozedBy') AS by
    FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId} AND json_valid(snapshot_json)`;
    const keptSnooze =
      snooze?.until != null && snooze.until > now && snooze.by != null && snooze.by !== restartedBy
        ? snooze.until
        : null;
    const rearmed = yield* sql<{ dueAt: number | null }>`UPDATE avalon_deferral_runs
      SET state = ${keptSnooze === null ? "armed" : "snoozed"},
      snapshot_json = CASE WHEN json_valid(snapshot_json)
        THEN json_set(json_remove(snapshot_json, '$.stoppedBy', '$.stoppedAt', '$.hiddenFor',
            ${keptSnooze === null ? "$.snoozedUntil" : "$.stoppedAt"},
            ${keptSnooze === null ? "$.snoozedBy" : "$.stoppedAt"}),
          '$.restartedBy', ${restartedBy})
        ELSE json_object('restartedBy', ${restartedBy}) END,
      updated_at = ${now}
    WHERE org_id = ${orgId} AND item_id = ${itemId} AND state = 'undone'
    RETURNING due_at AS "dueAt"`;
    if (rearmed.length === 0) return false;
    // Started again after a delete from Scheduled: it is back there. A pause it had goes only when
    // this person could Resume it (`canResume`): stopping and starting again never lifts more.
    const scheduled = scheduledId("once", itemId);
    yield* sql`UPDATE avalon_scheduled_control SET deleted_at = NULL
    WHERE org_id = ${orgId} AND id = ${scheduled} AND deleted_at IS NOT NULL`;
    const [row] = yield* scheduleRows(sql, orgId, { id: scheduled, reader: restartedBy });
    const person = yield* personAccess(sql, orgId, restartedBy);
    if (
      row !== undefined &&
      person !== undefined &&
      row.pausedAt !== null &&
      canResume({ personId: restartedBy, access: person.access }, row)
    )
      yield* sql`UPDATE avalon_scheduled_control SET paused_at = NULL, paused_by = NULL,
        paused_by_owner = 0, note = NULL
      WHERE org_id = ${orgId} AND id = ${scheduled}`;
    const dueId = deferralTriggerId(itemId, "due");
    let dueAt = rearmed[0]?.dueAt ?? null;
    if (dueAt === null) {
      const [row] = yield* sql<{ schedule: string }>`SELECT schedule_json AS schedule
      FROM avalon_triggers WHERE org_id = ${orgId} AND trigger_id = ${dueId}`;
      const schedule =
        row === undefined ? Option.none() : yield* decodeSchedule(row.schedule).pipe(Effect.option);
      if (Option.isSome(schedule) && schedule.value.type === "once") {
        const runAt = Date.parse(schedule.value.runAt);
        if (!Number.isNaN(runAt)) dueAt = runAt;
      }
    }
    if (dueAt === null) {
      yield* scheduledMoved(orgId);
      return true;
    }
    // Started again after its due time: a new firing now, moved as Monday moves one (`movedFrom`
    // keeps the item's own due), so its fire, event and card are new and not the earlier firing's.
    if (keptSnooze !== null) {
      // As the snooze tap left it: the due fire waits for the snooze, the run keeps its due.
      yield* sql`UPDATE avalon_triggers SET enabled = 1, next_run_at = ${keptSnooze},
        updated_at = max(updated_at, ${now})
      WHERE org_id = ${orgId} AND trigger_id = ${dueId}`;
      yield* scheduledMoved(orgId);
      return true;
    }
    const fireAt = dueAt > now ? dueAt : Math.max(now, dueAt + 1);
    if (fireAt !== dueAt)
      yield* sql`UPDATE avalon_deferral_runs SET due_at = ${fireAt},
        snapshot_json = CASE WHEN json_valid(snapshot_json)
          THEN json_set(snapshot_json, '$.movedFrom',
            COALESCE(json_extract(snapshot_json, '$.movedFrom'), ${dueAt}),
            '$.wasDue', COALESCE(json_extract(snapshot_json, '$.wasDue'), ${dueAt}))
          ELSE json_object('movedFrom', ${dueAt}, 'wasDue', ${dueAt}) END
      WHERE org_id = ${orgId} AND item_id = ${itemId}`;
    const schedule = yield* encodeSchedule({ type: "once", runAt: iso(fireAt) });
    yield* sql`UPDATE avalon_triggers SET enabled = 1, schedule_json = ${schedule},
      next_run_at = ${fireAt}, updated_at = max(updated_at, ${now})
    WHERE org_id = ${orgId} AND trigger_id = ${dueId}`;
    yield* scheduledMoved(orgId);
    return true;
  },
);

export const layer = Layer.effect(AvalonTriggerService, make).pipe(
  Layer.provide(MemoryCache.layer),
);

const maxSyncAttempts = 3;

/** Arms deferrals from each new memory head; a failed sync retries on the next few loads. */
export const syncHooksLayer = Layer.effect(
  Memory.MemorySyncHooks,
  Effect.gen(function* () {
    const service = yield* AvalonTriggerService;
    const syncedHeads = new Map<AvalonOrgId, string>();
    const failedAttempts = new Map<AvalonOrgId, { head: string; count: number }>();
    return {
      syncItems: Effect.fn("AvalonTriggerService.syncItems")(function* (orgId, snapshot) {
        if (syncedHeads.get(orgId) === snapshot.head) return;
        const failed = failedAttempts.get(orgId);
        const attempt = failed?.head === snapshot.head ? failed.count + 1 : 1;
        yield* service
          .syncOrg(
            orgId,
            snapshot.items.map(({ head }) => ({
              ...head,
              duplicate: snapshot.duplicateIds.has(head.id),
            })),
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                syncedHeads.set(orgId, snapshot.head);
                failedAttempts.delete(orgId);
              }),
            ),
            Effect.catch((error) => {
              // A permanent failure would otherwise rerun the sync inside the memory lock on every load.
              const giveUp = attempt >= maxSyncAttempts;
              if (giveUp) syncedHeads.set(orgId, snapshot.head);
              else failedAttempts.set(orgId, { head: snapshot.head, count: attempt });
              return Effect.logWarning(
                giveUp
                  ? "Could not sync deferral triggers; skipping this head"
                  : "Could not sync deferral triggers; retrying on next load",
                { orgId, attempt, cause: error },
              );
            }),
          );
      }),
    };
  }),
);
