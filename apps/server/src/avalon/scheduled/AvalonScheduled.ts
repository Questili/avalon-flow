import { LOST_SETUP } from "./personal.ts";
import {
  avalonOwnerLevel,
  type AvalonPersonAccess,
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId } from "@t3tools/contracts/avalonLead";
import type {
  AvalonScheduledDetail,
  AvalonScheduledEdit,
  AvalonScheduledKey,
  AvalonScheduledList,
  AvalonScheduledListInput,
  AvalonScheduledPause,
  AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import {
  AvalonTriggerFireId,
  AvalonTriggerFired,
  AvalonTriggerId,
  type AvalonTriggerSchedule,
} from "@t3tools/contracts/avalonTriggers";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import * as SqlError from "effect/sql/SqlError";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { iso } from "../dayText.ts";
import * as Native from "../triggers/avalonSchedules.ts";
import { wishOf } from "../triggers/mailWish.ts";
import { pauseTriggers } from "../triggers/AvalonTriggerStore.ts";
import { makeDeferralCards } from "../triggers/deferrals.ts";
import { inOwnerTime, onHostClock } from "../pulse/checkInSeeds.ts";
import { runsNext } from "../triggers/ownClock.ts";
import { ownerZone } from "../work/recordRows.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { canResume, ownersPersonal, paused, resumeSchedule, resumedCard } from "./controls.ts";
import { pausedCard, updateScheduleCard } from "./cardState.ts";
import { agentWorkLimits } from "../agentWorkLimits.ts";
import { allowance, readRuns } from "./runs.ts";
import { decodeSchedule, personAccess, scheduleRows, type SourceRow } from "./rows.ts";
import { LIVE_RUN_STATES, scheduledMoved } from "./wait.ts";

const absent = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that scheduled item.",
});
const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(AvalonChatError);
const asChatError = (error: unknown) =>
  isChatError(error)
    ? Effect.fail(error)
    : Effect.logWarning("Avalon Scheduled could not read or change an item.", {
        cause: SqlError.isSqlError(error) ? toPersistenceSqlError("AvalonScheduled")(error) : error,
      }).pipe(
        Effect.andThen(
          Effect.fail(
            new AvalonChatError({
              reason: "unavailable",
              message: "Avalon Flow couldn't open or change Scheduled. Try again in a moment.",
            }),
          ),
        ),
      );

type Viewer = { readonly personId: string; readonly access: AvalonPersonAccess };

const CHECK_IN_CONTROLS = "Turn check-ins off or on, or run one now, in Scheduled.";
const missingNote = (row: Pick<SourceRow, "setupMissing" | "agentName">) =>
  row.setupMissing === 2
    ? row.agentName === null
      ? "On hold while its agent is retired."
      : `On hold while ${row.agentName} is retired.`
    : LOST_SETUP;

function permissions(viewer: Viewer, row: SourceRow) {
  if (row.checkIn === 1)
    return { pause: false, resume: false, delete: false, runNow: false, edit: false };
  const own = viewer.personId === row.ownerId;
  const owner = avalonOwnerLevel(viewer.access);
  const manager = own || owner;
  const locked = row.pausedByOwner === 1;
  return {
    pause: manager && !paused(row) && !row.completed && !row.ownerLeft,
    resume: canResume(viewer, row),
    delete: manager,
    runNow:
      own &&
      !row.setupMissing &&
      !row.completed &&
      !row.ownerLeft &&
      !locked &&
      // A plain reminder can be posted by hand without resuming it or starting an agent.
      (!paused(row) || (row.kind === "once" && row.agentRuns === 0)),
    edit:
      own &&
      !row.setupMissing &&
      row.kind === "native" &&
      row.repeats === 1 &&
      !row.completed &&
      !row.ownerLeft,
  };
}
const nativeShape = (
  schedule: Extract<AvalonTriggerSchedule, { readonly type: "fixed_time" }>,
) => ({
  scheduleType: schedule.type,
  timeOfDay: schedule.timeOfDay,
  weekdays: schedule.weekdays === undefined ? null : JSON.stringify(schedule.weekdays),
});
const nativeTiming = (row: SourceRow, schedule: AvalonTriggerSchedule) => {
  if (row.kind !== "native" || schedule.type !== "fixed_time") return undefined;
  return Native.everyOf(nativeShape(schedule), row.looseAt);
};
const encodeFire = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerFired));
const FINISHED_DAYS = 30;
const FINISHED_SHOWN = 50;

export class AvalonScheduled extends Context.Service<
  AvalonScheduled,
  {
    readonly native: Native.AvalonSchedules["Service"] | undefined;
    readonly attach: (
      native: Native.AvalonSchedules["Service"],
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly list: (
      actor: PersonIdentity,
      input: AvalonScheduledListInput,
    ) => Effect.Effect<AvalonScheduledList, AvalonChatError>;
    readonly targets: (actor: PersonIdentity) => Effect.Effect<
      ReadonlyArray<{
        id: SourceRow["id"];
        itemId: string;
        name: string;
        by: string;
        createdAt: number;
        seeded: boolean;
        checkIn: boolean;
        paused: boolean;
        canResume: boolean;
        waiting: boolean;
        runState: SourceRow["runState"];
      }>,
      AvalonChatError
    >;
    readonly get: (
      actor: PersonIdentity,
      input: AvalonScheduledKey,
    ) => Effect.Effect<AvalonScheduledDetail, AvalonChatError>;
    readonly pause: (
      actor: PersonIdentity,
      input: AvalonScheduledPause,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly resume: (
      actor: PersonIdentity,
      input: AvalonScheduledKey,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly delete: (
      actor: PersonIdentity,
      input: AvalonScheduledKey,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly runNow: (
      actor: PersonIdentity,
      input: AvalonScheduledKey,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly edit: (
      actor: PersonIdentity,
      input: AvalonScheduledEdit,
    ) => Effect.Effect<void, AvalonChatError>;
  }
>()("t3/avalon/scheduled/AvalonScheduled") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cards = {
    sql,
    repo: yield* AvalonChatRepository,
    hub: yield* Effect.serviceOption(AvalonChatHub),
  };
  const deferralCards = yield* makeDeferralCards;
  /** The zone a native schedule's time is shown and kept in (`scheduleZone`). */
  const clockZone = (orgId: PersonIdentity["orgId"], row: SourceRow) =>
    row.kind === "native" && row.agentId !== null
      ? Native.scheduleZone(orgId, {
          agentId: AvalonAgentId.make(row.agentId),
          scheduleId: AvalonMemoryItemId.make(row.itemId),
          ownerTime: row.ownerTime,
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql))
      : ownerZone(orgId).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  let native: Native.AvalonSchedules["Service"] | undefined;

  const viewerOf = Effect.fn("AvalonScheduled.viewer")(function* (
    actor: PersonIdentity,
    orgId: PersonIdentity["orgId"],
  ) {
    if (actor.orgId !== orgId) return yield* absent;
    const person = yield* personAccess(sql, orgId, actor.personId);
    if (person === undefined) return yield* absent;
    return { ...person, personId: actor.personId };
  });

  const visibleRows = (viewer: Viewer, orgId: PersonIdentity["orgId"], id?: string) =>
    scheduleRows(sql, orgId, {
      ...(id === undefined ? {} : { id }),
      reader: viewer.personId,
      ...(avalonOwnerLevel(viewer.access) ? { includeCheckIns: true } : { owner: viewer.personId }),
    });

  const targets = Effect.fn("AvalonScheduled.targets")(function* (actor: PersonIdentity) {
    const viewer = yield* viewerOf(actor, actor.orgId);
    const rows = yield* visibleRows(viewer, actor.orgId);
    return rows
      .filter((row) => !row.completed)
      .map((row) => ({
        id: row.id,
        itemId: row.itemId,
        name: row.title,
        by: row.ownerName,
        createdAt: row.createdAt,
        seeded: row.seeded === 1,
        checkIn: row.checkIn === 1,
        paused: paused(row),
        canResume: canResume(viewer, row),
        waiting: row.waitingUntil !== null,
        runState: row.runState,
      }));
  }, Effect.catch(asChatError));

  const lookup = Effect.fn("AvalonScheduled.lookup")(function* (
    actor: PersonIdentity,
    input: AvalonScheduledKey,
  ) {
    const viewer = yield* viewerOf(actor, input.orgId);
    const [row] = yield* visibleRows(viewer, input.orgId, input.id);
    if (row === undefined) return yield* absent;
    return { row, viewer, can: permissions(viewer, row) };
  });

  const present = Effect.fn("AvalonScheduled.present")(function* (
    zone: string,
    row: SourceRow,
    viewer: Viewer,
    lastRun: AvalonScheduledRow["lastRun"],
  ): Effect.fn.Return<AvalonScheduledRow, Schema.SchemaError> {
    const schedule = yield* decodeSchedule(row.schedule);
    const looseAt =
      row.kind === "native" &&
      schedule.type === "fixed_time" &&
      Native.isAround(schedule, row.looseAt)
        ? row.looseAt
        : null;
    const timing = nativeTiming(row, schedule);
    const now = yield* Clock.currentTimeMillis;
    const own =
      timing === undefined ? undefined : inOwnerTime(timing, row.ownerTime, zone, now, row.zone);
    const kept =
      timing === undefined || schedule.type !== "fixed_time"
        ? undefined
        : Native.ownClockOf(row, nativeShape(schedule));
    const isPaused = paused(row);
    const wish = wishOf(row);
    return {
      id: row.id,
      owner: { personId: AvalonPersonId.make(row.ownerId), name: row.ownerName },
      title: row.title,
      agentRuns: row.agentRuns === 1,
      completed: row.completed === 1 && row.asks === 0,
      ...(row.asks === 0
        ? {}
        : {
            decision: {
              card:
                row.asksChatId === null || row.asksMessageId === null
                  ? null
                  : {
                      chatId: AvalonChatId.make(row.asksChatId),
                      messageId: AvalonMessageId.make(row.asksMessageId),
                    },
            },
          }),
      ...(row.startsAgain === 1 ? { startsAgain: true as const } : {}),
      agent:
        row.agentId === null || row.agentName === null
          ? null
          : { agentId: AvalonAgentId.make(row.agentId), name: row.agentName },
      destination:
        row.chatId === null
          ? null
          : { chatId: AvalonChatId.make(row.chatId), name: row.chatName ?? "" },
      createdAt: iso(row.createdAt),
      schedule:
        own === undefined
          ? looseAt !== null && schedule.type === "fixed_time"
            ? { ...schedule, timeOfDay: looseAt }
            : schedule
          : {
              type: "fixed_time",
              timeOfDay: own.at,
              weekdays: own.days,
            },
      ...(wish === undefined ? {} : { onMail: wish.when === undefined ? {} : { when: wish.when } }),
      ...(looseAt !== null ? { around: true } : {}),
      timeZone: own === undefined && wish === undefined ? row.zone : zone,
      nextAt: row.asks
        ? row.dueAt === null
          ? null
          : iso(row.dueAt)
        : isPaused || row.completed || wish !== undefined
          ? null
          : row.waitingUntil !== null
            ? iso(row.waitingUntil)
            : row.nextAt === null
              ? schedule.type === "once"
                ? schedule.runAt
                : null
              : iso(kept === undefined ? row.nextAt : runsNext(kept, row.nextAt, now)),
      waitsUntil:
        isPaused || row.completed || row.waitingUntil === null ? null : iso(row.waitingUntil),
      pause: !isPaused
        ? null
        : {
            by:
              row.pausedBy === null
                ? null
                : { personId: AvalonPersonId.make(row.pausedBy), name: row.pausedName ?? "" },
            note: row.setupMissing
              ? missingNote(row)
              : (row.note ?? (row.ownerLeft === 1 ? "The person who set it has left." : null)),
          },
      lastRun,
      ...(row.runState === null ? {} : { runState: row.runState }),
      can: {
        ...permissions(viewer, row),
        // A look now that finds nothing would say nothing.
        ...(wish === undefined ? {} : { runNow: false }),
        edit:
          native !== undefined &&
          permissions(viewer, row).edit &&
          (wish !== undefined || schedule.type === "fixed_time"),
      },
    };
  });

  const list = Effect.fn("AvalonScheduled.list")(function* (
    actor: PersonIdentity,
    input: AvalonScheduledListInput,
  ) {
    const { orgId, scope } = input;
    const viewer = yield* viewerOf(actor, orgId);
    const canListEveryone = avalonOwnerLevel(viewer.access);
    if (scope === "everyone" && !canListEveryone)
      return yield* refused("Only an owner can see everyone's scheduled items.");
    const now = yield* Clock.currentTimeMillis;
    const finishedSince = now - FINISHED_DAYS * 86_400_000;
    const read = yield* scheduleRows(
      sql,
      orgId,
      scope === "mine"
        ? {
            owner: viewer.personId,
            finishedSince,
            reader: viewer.personId,
            includeCheckIns: canListEveryone,
          }
        : { finishedSince, reader: viewer.personId, includeCheckIns: true },
    );
    const rows = [
      ...read.filter((row) => !row.completed || row.asks),
      ...read
        .filter((row) => row.completed && !row.asks)
        .toSorted((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
        .slice(0, FINISHED_SHOWN),
    ];
    const usage = yield* allowance(sql, orgId, viewer.personId, viewer, now);
    const items = yield* Effect.forEach(rows, (row) =>
      Effect.gen(function* () {
        const runs = yield* readRuns(sql, orgId, row.id, 1);
        const zone = row.kind === "native" ? yield* clockZone(orgId, row) : row.zone;
        return yield* present(zone, row, viewer, runs[0] ?? null);
      }),
    );
    return {
      items,
      canListEveryone,
      allowance: {
        usedToday: usage.usedToday,
        cap: usage.cap,
        resetsAt: iso(usage.reset),
        limited: yield* agentWorkLimits,
      },
    };
  }, Effect.catch(asChatError));

  const get = Effect.fn("AvalonScheduled.get")(function* (
    actor: PersonIdentity,
    input: AvalonScheduledKey,
  ) {
    const { row, viewer } = yield* lookup(actor, input);
    const runs = yield* readRuns(sql, input.orgId, row.id, 5);
    const zone = row.kind === "native" ? yield* clockZone(input.orgId, row) : row.zone;
    return { item: yield* present(zone, row, viewer, runs[0] ?? null), words: row.words, runs };
  }, Effect.catch(asChatError));

  const repauseCard = (orgId: AvalonOrgId, itemId: string, now: number) =>
    deferralCards.repause({ orgId, itemId: AvalonMemoryItemId.make(itemId), now });

  const pause = Effect.fn("AvalonScheduled.pause")(
    function* (actor: PersonIdentity, input: AvalonScheduledPause) {
      const { row, viewer, can } = yield* lookup(actor, input);
      if (!can.pause) {
        if (paused(row)) return;
        return yield* refused(
          row.checkIn === 1
            ? CHECK_IN_CONTROLS
            : "Only the person who set it or an owner can pause an active item.",
        );
      }
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, paused_at, paused_by, paused_by_owner, note)
      VALUES (${input.orgId}, ${row.id}, ${now}, ${viewer.personId},
        ${avalonOwnerLevel(viewer.access) && row.ownerId !== viewer.personId ? 1 : 0}, ${input.note ?? null})
      ON CONFLICT (org_id, id) DO UPDATE SET paused_at = excluded.paused_at,
        paused_by = excluded.paused_by, paused_by_owner = excluded.paused_by_owner, note = excluded.note`;
      if (row.kind === "once") yield* repauseCard(input.orgId, row.itemId, now);
      else yield* updateScheduleCard(cards, input.orgId, row.itemId, now, pausedCard);
      yield* scheduledMoved(input.orgId);
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const resume = Effect.fn("AvalonScheduled.resume")(
    function* (actor: PersonIdentity, input: AvalonScheduledKey) {
      const { row, viewer, can } = yield* lookup(actor, input);
      if (!paused(row)) return;
      if (!can.resume) {
        if (row.checkIn === 1) return yield* refused(CHECK_IN_CONTROLS);
        if (row.setupMissing) return yield* refused(missingNote(row));
        if (row.ownerLeft)
          return yield* refused("No one can resume an item set by someone who has left.");
        if (avalonOwnerLevel(viewer.access) && ownersPersonal(row))
          return yield* refused(
            "This is the owner's own, in their private chat or just for them. Only they can resume it.",
          );
        return yield* refused("Only an owner can lift this pause.");
      }
      const now = yield* Clock.currentTimeMillis;
      const next = yield* resumeSchedule(sql, input.orgId, row, now);
      if (row.kind === "once") yield* repauseCard(input.orgId, row.itemId, now);
      else
        yield* updateScheduleCard(cards, input.orgId, row.itemId, now, (card) =>
          resumedCard(card, next),
        );
      yield* scheduledMoved(input.orgId);
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const remove = Effect.fn("AvalonScheduled.delete")(
    function* (actor: PersonIdentity, input: AvalonScheduledKey) {
      const { row, can } = yield* lookup(actor, input);
      if (!can.delete)
        return yield* refused(
          row.checkIn === 1
            ? CHECK_IN_CONTROLS
            : "Only the person who set it or an owner can delete it.",
        );
      const now = yield* Clock.currentTimeMillis;
      const { orgId } = input;
      yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, deleted_at)
      VALUES (${orgId}, ${row.id}, ${now}) ON CONFLICT (org_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`;
      if (row.kind === "native")
        yield* sql`UPDATE avalon_schedules SET deleted_at = ${now}, updated_at = ${now}, run_now_at = NULL
        WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
      if (row.kind === "memory")
        yield* sql`UPDATE avalon_scheduled_tasks SET state = 'deleted', run_now_at = NULL, updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
      if (row.kind === "once") {
        // A deleted reminder reads as stopped by whoever deleted it, and its card closes with
        // Start again, which brings it back (`rearmDeferralRun`).
        // Only a run still to come stops: a finished one (reminded, started, chased) keeps its card.
        const stopped = yield* sql`UPDATE avalon_deferral_runs SET state = 'undone',
          snapshot_json = CASE WHEN json_valid(snapshot_json)
            THEN json_set(json_remove(snapshot_json, '$.hiddenFor'), '$.stoppedBy', ${actor.personId}, '$.stoppedAt', ${now})
            ELSE json_object('stoppedBy', ${actor.personId}, 'stoppedAt', ${now}) END,
          updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${row.itemId} AND state IN ${sql.in(LIVE_RUN_STATES)}
        RETURNING item_id`;
        if (stopped.length > 0) {
          yield* deferralCards.close({
            orgId,
            itemId: AvalonMemoryItemId.make(row.itemId),
            now,
            closed: "cancelled",
            restartable: true,
          });
        }
      }
      const triggers = row.kind === "once" ? [row.id, `deferral:${row.itemId}:heads_up`] : [row.id];
      yield* pauseTriggers(orgId, triggers, now).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      yield* sql`UPDATE avalon_trigger_inbox SET consumed_at = ${now}, retry_at = NULL
      WHERE org_id = ${orgId} AND consumed_at IS NULL AND json_valid(payload_json)
        AND json_extract(payload_json, '$.payload.triggerId') IN ${sql.in(triggers)}`;
      yield* scheduledMoved(orgId);
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const runNow = Effect.fn("AvalonScheduled.runNow")(
    function* (actor: PersonIdentity, input: AvalonScheduledKey) {
      const { row, can } = yield* lookup(actor, input);
      if (!can.runNow)
        return yield* refused(
          row.checkIn === 1
            ? CHECK_IN_CONTROLS
            : row.setupMissing
              ? missingNote(row)
              : row.ownerId !== actor.personId
                ? "Only the person who set it can run it now."
                : row.pausedByOwner === 1
                  ? "Only an owner can lift this pause before you can run it."
                  : paused(row)
                    ? "Start this item before running it now."
                    : "This item has already finished.",
        );
      const now = yield* Clock.currentTimeMillis;
      const { orgId } = input;
      if (row.waitingUntil !== null || row.runState !== null) return;
      if (row.kind === "native") {
        yield* sql`UPDATE avalon_schedules SET run_now_at = COALESCE(run_now_at, ${now})
        WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
      } else if (row.kind === "memory") {
        yield* sql`UPDATE avalon_scheduled_tasks SET run_now_at = COALESCE(run_now_at, ${now})
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
      } else {
        const schedule = yield* decodeSchedule(row.schedule);
        if (schedule.type !== "once") return yield* invalid("This item doesn't have a due time.");
        const dueAt = row.dueState === "snoozed" ? row.snoozedUntil : row.dueAt;
        if (dueAt === null || !Number.isSafeInteger(dueAt))
          return yield* invalid("This item doesn't have a due time.");
        const fireId = AvalonTriggerFireId.make(`scheduled-now:${SecureRandom.uuidV4Unsafe()}`);
        const json = yield* encodeFire({
          orgId,
          fireId,
          dueAt: iso(dueAt),
          firedAt: iso(now),
          lateByMs: Math.max(0, now - dueAt),
          payload: {
            kind: "time",
            triggerId: AvalonTriggerId.make(row.id),
            subject: {
              type: "deferral",
              itemId: AvalonMemoryItemId.make(row.itemId),
              phase: "due",
            },
          },
        });
        yield* sql`INSERT INTO avalon_trigger_inbox (org_id, fire_id, payload_json, received_at)
        VALUES (${orgId}, ${fireId}, ${json}, ${now})`;
      }
      yield* scheduledMoved(orgId);
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const edit = Effect.fn("AvalonScheduled.edit")(function* (
    actor: PersonIdentity,
    input: AvalonScheduledEdit,
  ) {
    const { row, can } = yield* lookup(actor, input);
    if (row.checkIn === 1) return yield* refused(CHECK_IN_CONTROLS);
    if (row.ownerId !== actor.personId)
      return yield* refused("Only the person who set it can edit it.");
    const timing = yield* decodeSchedule(row.schedule);
    const wish = wishOf(row);
    if (!can.edit || (wish === undefined && (timing.type !== "fixed_time" || !input.every)))
      return yield* invalid("This item can't be edited here. Set a new one in chat instead.");
    const source = yield* Native.readSchedule(sql, input.orgId, row.itemId);
    if (source === undefined || source.deletedAt !== null || source.saidBy !== actor.personId)
      return yield* absent;
    if (native === undefined) return yield* invalid("Edit this item in the chat where it was set.");
    const now = yield* Clock.currentTimeMillis;
    const zone = yield* clockZone(input.orgId, row);
    const around = input.around ?? source.looseAt !== null;
    const every =
      wish !== undefined || input.every === undefined
        ? undefined
        : { ...input.every, days: [...new Set(input.every.days)].toSorted((a, b) => a - b) };
    yield* native.save({
      orgId: source.orgId,
      scheduleId: source.scheduleId,
      agentId: source.agentId,
      chatId: source.chatId,
      sourceEvent: source.sourceEvent,
      saidBy: source.saidBy,
      existing: true,
      title: input.title,
      prompt: input.words,
      ...(every === undefined
        ? { every: { onMail: true, ...(wish?.when === undefined ? {} : { when: wish.when }) } }
        : {
            every: onHostClock(every.at, every.days, zone, Native.hostTimeZone(), now, around),
            ownerTime: {
              ...every,
              zone,
              ...(Native.namedZone(source.ownerTime) === undefined ? {} : { named: true }),
            },
          }),
      around,
      // A teammate's own check-in stays one when edited here.
      checkIn: source.checkIn === 1,
      ...(source.audience === "shared" ? { audience: "shared" as const } : { audience: undefined }),
      now,
    });
  }, Effect.catch(asChatError));

  const attach = Effect.fn("AvalonScheduled.attach")(function* (
    service: Native.AvalonSchedules["Service"],
  ) {
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        native = service;
      }),
      () =>
        Effect.sync(() => {
          if (native === service) native = undefined;
        }),
    );
  });
  return AvalonScheduled.of({
    get native() {
      return native;
    },
    attach,
    list,
    targets,
    get,
    pause,
    resume,
    delete: remove,
    runNow,
    edit,
  });
});

export const layer = Layer.effect(AvalonScheduled, make);
