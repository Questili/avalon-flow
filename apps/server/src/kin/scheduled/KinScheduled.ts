import {
  kinOwnerLevel,
  type KinPersonAccess,
  KinAgentId,
  KinChatError,
  KinChatId,
  KinMemoryItemId,
  KinPersonId,
  KinTriggerFireId,
  KinTriggerFired,
  KinTriggerId,
  type KinScheduledDetail,
  type KinScheduledEdit,
  type KinScheduledKey,
  type KinScheduledList,
  type KinScheduledListInput,
  type KinScheduledPause,
  type KinScheduledRow,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Scope from "effect/Scope";
import { isSqlError } from "effect/sql/SqlError";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { PersonIdentity } from "../chat/KinIdentity.ts";
import { iso } from "../dayText.ts";
import * as Native from "../triggers/kinSchedules.ts";
import { pauseTriggers } from "../triggers/KinTriggerStore.ts";
import { nextRun } from "../widgets/scheduledTaskCard.ts";
import { allowance, readRuns } from "./runs.ts";
import { decodeSchedule, personAccess, scheduleRows, type SourceRow } from "./rows.ts";

const absent = new KinChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that scheduled item.",
});
const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(KinChatError);
const asChatError = (error: unknown) =>
  isChatError(error)
    ? Effect.fail(error)
    : Effect.logWarning("Kin Scheduled could not read or change an item.", {
        cause: isSqlError(error) ? toPersistenceSqlError("KinScheduled")(error) : error,
      }).pipe(
        Effect.andThen(
          Effect.fail(
            new KinChatError({
              reason: "unavailable",
              message: "Avalon Flow couldn't open or change Scheduled. Try again in a moment.",
            }),
          ),
        ),
      );

type Viewer = { readonly personId: string; readonly access: KinPersonAccess };
const paused = (row: SourceRow) =>
  row.pausedAt !== null || Boolean(row.ownerLeft) || (!row.on && !row.completed);

function permissions(viewer: Viewer, row: SourceRow) {
  const own = viewer.personId === row.ownerId;
  const owner = kinOwnerLevel(viewer.access);
  const manager = own || owner;
  const locked = row.pausedByOwner === 1;
  return {
    pause: manager && !paused(row) && !row.completed && !row.ownerLeft,
    resume:
      manager &&
      paused(row) &&
      !row.completed &&
      !row.ownerLeft &&
      (!locked || (owner && (!own || viewer.access === "owner"))) &&
      (row.ownerAccess !== "owner" || own),
    delete: manager,
    runNow:
      own && !row.completed && !row.ownerLeft && !locked && (row.kind !== "native" || row.on === 1),
    edit: own && row.kind === "native" && row.repeats === 1 && !row.completed && !row.ownerLeft,
  };
}
const encodeFire = Schema.encodeEffect(Schema.fromJsonString(KinTriggerFired));

export class KinScheduled extends Context.Service<
  KinScheduled,
  {
    readonly attach: (
      native: Native.KinSchedules["Service"],
    ) => Effect.Effect<void, never, Scope.Scope>;
    readonly list: (
      actor: PersonIdentity,
      input: KinScheduledListInput,
    ) => Effect.Effect<KinScheduledList, KinChatError>;
    readonly get: (
      actor: PersonIdentity,
      input: KinScheduledKey,
    ) => Effect.Effect<KinScheduledDetail, KinChatError>;
    readonly pause: (
      actor: PersonIdentity,
      input: KinScheduledPause,
    ) => Effect.Effect<void, KinChatError>;
    readonly resume: (
      actor: PersonIdentity,
      input: KinScheduledKey,
    ) => Effect.Effect<void, KinChatError>;
    readonly delete: (
      actor: PersonIdentity,
      input: KinScheduledKey,
    ) => Effect.Effect<void, KinChatError>;
    readonly runNow: (
      actor: PersonIdentity,
      input: KinScheduledKey,
    ) => Effect.Effect<void, KinChatError>;
    readonly edit: (
      actor: PersonIdentity,
      input: KinScheduledEdit,
    ) => Effect.Effect<void, KinChatError>;
  }
>()("t3/kin/scheduled/KinScheduled") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  let native: Native.KinSchedules["Service"] | undefined;

  const viewerOf = Effect.fn("KinScheduled.viewer")(function* (
    actor: PersonIdentity,
    orgId: PersonIdentity["orgId"],
  ) {
    if (actor.orgId !== orgId) return yield* absent;
    const person = yield* personAccess(sql, orgId, actor.personId);
    if (person === undefined) return yield* absent;
    return { ...person, personId: actor.personId };
  });

  const lookup = Effect.fn("KinScheduled.lookup")(function* (
    actor: PersonIdentity,
    input: KinScheduledKey,
  ) {
    const viewer = yield* viewerOf(actor, input.orgId);
    const [row] = yield* scheduleRows(
      sql,
      input.orgId,
      kinOwnerLevel(viewer.access) ? { id: input.id } : { id: input.id, owner: viewer.personId },
    );
    if (row === undefined) return yield* absent;
    return { row, viewer, can: permissions(viewer, row) };
  });

  const present = Effect.fn("KinScheduled.present")(function* (
    row: SourceRow,
    viewer: Viewer,
    lastRun: KinScheduledRow["lastRun"],
  ): Effect.fn.Return<KinScheduledRow, Schema.SchemaError> {
    const schedule = yield* decodeSchedule(row.schedule);
    const isPaused = paused(row);
    return {
      id: row.id,
      owner: { personId: KinPersonId.make(row.ownerId), name: row.ownerName },
      title: row.title,
      agentRuns: row.agentRuns === 1,
      completed: row.completed === 1,
      agent:
        row.agentId === null || row.agentName === null
          ? null
          : { agentId: KinAgentId.make(row.agentId), name: row.agentName },
      destination:
        row.chatId === null
          ? null
          : { chatId: KinChatId.make(row.chatId), name: row.chatName ?? "" },
      createdAt: iso(row.createdAt),
      schedule,
      timeZone: row.zone,
      nextAt:
        isPaused || row.completed
          ? null
          : row.waitingUntil !== null
            ? iso(row.waitingUntil)
            : row.nextAt === null
              ? schedule.type === "once"
                ? schedule.runAt
                : null
              : iso(row.nextAt),
      waitsUntil:
        isPaused || row.completed || row.waitingUntil === null ? null : iso(row.waitingUntil),
      pause: !isPaused
        ? null
        : {
            by:
              row.pausedBy === null
                ? null
                : { personId: KinPersonId.make(row.pausedBy), name: row.pausedName ?? "" },
            note: row.note ?? (row.ownerLeft === 1 ? "The person who set it has left." : null),
          },
      lastRun,
      can: {
        ...permissions(viewer, row),
        edit:
          native !== undefined && permissions(viewer, row).edit && schedule.type === "fixed_time",
      },
    };
  });

  const list = Effect.fn("KinScheduled.list")(function* (
    actor: PersonIdentity,
    input: KinScheduledListInput,
  ) {
    const { orgId, scope } = input;
    const viewer = yield* viewerOf(actor, orgId);
    const canListEveryone = kinOwnerLevel(viewer.access);
    if (scope === "everyone" && !canListEveryone)
      return yield* refused("Only the owner or a co-owner can see everyone's scheduled items.");
    const rows = yield* scheduleRows(
      sql,
      orgId,
      scope === "mine" ? { owner: viewer.personId, upcoming: true } : { upcoming: true },
    );
    const usage = yield* allowance(
      sql,
      orgId,
      viewer.personId,
      viewer,
      yield* Clock.currentTimeMillis,
    );
    const items = yield* Effect.forEach(rows, (row) =>
      readRuns(sql, orgId, row.id, 1).pipe(
        Effect.flatMap((runs) => present(row, viewer, runs[0] ?? null)),
      ),
    );
    return {
      items,
      canListEveryone,
      allowance: { usedToday: usage.usedToday, cap: usage.cap, resetsAt: iso(usage.reset) },
    };
  }, Effect.catch(asChatError));

  const get = Effect.fn("KinScheduled.get")(function* (
    actor: PersonIdentity,
    input: KinScheduledKey,
  ) {
    const { row, viewer } = yield* lookup(actor, input);
    const runs = yield* readRuns(sql, input.orgId, row.id, 5);
    return { item: yield* present(row, viewer, runs[0] ?? null), words: row.words, runs };
  }, Effect.catch(asChatError));

  const pause = Effect.fn("KinScheduled.pause")(
    function* (actor: PersonIdentity, input: KinScheduledPause) {
      const { row, viewer, can } = yield* lookup(actor, input);
      if (!can.pause) {
        if (paused(row)) return;
        return yield* refused(
          "Only the person who set it, the owner, or a co-owner can pause an active item.",
        );
      }
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO kin_scheduled_control (org_id, id, paused_at, paused_by, paused_by_owner, note)
      VALUES (${input.orgId}, ${row.id}, ${now}, ${viewer.personId},
        ${kinOwnerLevel(viewer.access) && row.ownerId !== viewer.personId ? 1 : 0}, ${input.note ?? null})
      ON CONFLICT (org_id, id) DO UPDATE SET paused_at = excluded.paused_at,
        paused_by = excluded.paused_by, paused_by_owner = excluded.paused_by_owner, note = excluded.note`;
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const resume = Effect.fn("KinScheduled.resume")(
    function* (actor: PersonIdentity, input: KinScheduledKey) {
      const { row, viewer, can } = yield* lookup(actor, input);
      if (!paused(row)) return;
      if (!can.resume) {
        if (row.ownerLeft)
          return yield* refused("No one can resume an item set by someone who has left.");
        if (row.ownerAccess === "owner" && viewer.personId !== row.ownerId)
          return yield* refused("Only the owner can resume their own scheduled item.");
        return yield* refused(
          viewer.access === "co_owner"
            ? "The owner or another co-owner can lift this pause."
            : "Only the owner or a co-owner can lift this pause.",
        );
      }
      const { orgId } = input;
      const now = yield* Clock.currentTimeMillis;
      yield* sql`UPDATE kin_scheduled_control SET paused_at = NULL, paused_by = NULL,
      paused_by_owner = 0, note = NULL WHERE org_id = ${orgId} AND id = ${row.id}`;
      yield* sql`UPDATE kin_scheduled_results SET counts_as_failure = 0 WHERE org_id = ${orgId} AND id = ${row.id}`;
      if (row.kind === "native" && !row.on)
        yield* sql`UPDATE kin_schedules SET pending_enabled = 1, updated_at = ${now}
        WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
      if (row.kind === "memory" && !row.on) {
        const schedule = yield* decodeSchedule(row.schedule);
        const next =
          schedule.type === "fixed_time"
            ? nextRun(
                { at: schedule.timeOfDay, days: schedule.weekdays ?? [0, 1, 2, 3, 4, 5, 6] },
                now,
                row.zone,
              )
            : null;
        yield* sql`UPDATE kin_scheduled_tasks SET paused = 0, updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
        yield* sql`UPDATE kin_triggers SET enabled = 1, next_run_at = ${next}, updated_at = ${now}
        WHERE org_id = ${orgId} AND trigger_id = ${row.id}`;
      }
      if (row.kind === "once")
        yield* sql`UPDATE kin_trigger_inbox SET retry_at = NULL WHERE org_id = ${orgId}
        AND consumed_at IS NULL AND retry_at = 9007199254740991
        AND json_extract(payload_json, '$.payload.triggerId') = ${row.id}`;
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const remove = Effect.fn("KinScheduled.delete")(
    function* (actor: PersonIdentity, input: KinScheduledKey) {
      const { row, can } = yield* lookup(actor, input);
      if (!can.delete)
        return yield* refused(
          "Only the person who set it, the owner, or a co-owner can delete it.",
        );
      const now = yield* Clock.currentTimeMillis;
      const { orgId } = input;
      yield* sql`INSERT INTO kin_scheduled_control (org_id, id, deleted_at)
      VALUES (${orgId}, ${row.id}, ${now}) ON CONFLICT (org_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`;
      if (row.kind === "native")
        yield* sql`UPDATE kin_schedules SET deleted_at = ${now}, updated_at = ${now}, run_now_at = NULL
        WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
      if (row.kind === "memory")
        yield* sql`UPDATE kin_scheduled_tasks SET state = 'deleted', run_now_at = NULL, updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
      if (row.kind === "once")
        yield* sql`UPDATE kin_deferral_runs SET state = 'undone', updated_at = ${now}
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
      const triggers = row.kind === "once" ? [row.id, `deferral:${row.itemId}:heads_up`] : [row.id];
      yield* pauseTriggers(orgId, triggers, now).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      yield* sql`UPDATE kin_trigger_inbox SET consumed_at = ${now}, retry_at = NULL
      WHERE org_id = ${orgId} AND consumed_at IS NULL AND json_valid(payload_json)
        AND json_extract(payload_json, '$.payload.triggerId') IN ${sql.in(triggers)}`;
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const runNow = Effect.fn("KinScheduled.runNow")(
    function* (actor: PersonIdentity, input: KinScheduledKey) {
      const { row, can } = yield* lookup(actor, input);
      if (!can.runNow)
        return yield* refused(
          row.ownerId !== actor.personId
            ? "Only the person who set it can run it now."
            : row.pausedByOwner === 1
              ? "Only the owner or a co-owner can lift this pause before you can run it."
              : row.kind === "native" && row.on === 0
                ? "Resume this item before running it now."
                : "This item has already finished.",
        );
      const now = yield* Clock.currentTimeMillis;
      const { orgId } = input;
      if (row.waitingUntil !== null) return;
      if (row.kind === "native") {
        yield* sql`UPDATE kin_schedules SET run_now_at = COALESCE(run_now_at, ${now})
        WHERE org_id = ${orgId} AND schedule_id = ${row.itemId}`;
      } else if (row.kind === "memory") {
        yield* sql`UPDATE kin_scheduled_tasks SET run_now_at = COALESCE(run_now_at, ${now})
        WHERE org_id = ${orgId} AND item_id = ${row.itemId}`;
      } else {
        const schedule = yield* decodeSchedule(row.schedule);
        if (schedule.type !== "once") return yield* invalid("This item doesn't have a due time.");
        const dueAt = row.dueState === "snoozed" ? Date.parse(schedule.runAt) : row.dueAt;
        if (dueAt === null) return yield* invalid("This item doesn't have a due time.");
        const [pending] = yield* sql`SELECT 1 FROM kin_trigger_inbox WHERE org_id = ${orgId}
        AND consumed_at IS NULL AND fire_id LIKE 'scheduled-now:%'
        AND json_extract(payload_json, '$.payload.triggerId') = ${row.id} ORDER BY fire_id LIMIT 1`;
        if (pending !== undefined) return;
        const fireId = KinTriggerFireId.make(`scheduled-now:${SecureRandom.uuidV4Unsafe()}`);
        const json = yield* encodeFire({
          orgId,
          fireId,
          dueAt: iso(dueAt),
          firedAt: iso(now),
          lateByMs: Math.max(0, now - dueAt),
          payload: {
            kind: "time",
            triggerId: KinTriggerId.make(row.id),
            subject: {
              type: "deferral",
              itemId: KinMemoryItemId.make(row.itemId),
              phase: "due",
            },
          },
        });
        yield* sql`INSERT INTO kin_trigger_inbox (org_id, fire_id, payload_json, received_at)
        VALUES (${orgId}, ${fireId}, ${json}, ${now})`;
      }
    },
    sql.withTransaction,
    Effect.catch(asChatError),
  );

  const edit = Effect.fn("KinScheduled.edit")(function* (
    actor: PersonIdentity,
    input: KinScheduledEdit,
  ) {
    const { row, can } = yield* lookup(actor, input);
    if (row.ownerId !== actor.personId)
      return yield* refused("Only the person who set it can edit it.");
    const timing = yield* decodeSchedule(row.schedule);
    if (!can.edit || timing.type !== "fixed_time")
      return yield* invalid("This item can't be edited here. Set a new one in chat instead.");
    const source = yield* Native.readSchedule(sql, input.orgId, row.itemId);
    if (source === undefined || source.deletedAt !== null || source.saidBy !== actor.personId)
      return yield* absent;
    if (native === undefined) return yield* invalid("Edit this item in the chat where it was set.");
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
      every: input.every,
      around: input.around ?? source.looseAt !== null,
      ...(source.audience === "shared" ? { audience: "shared" as const } : { audience: undefined }),
      now: yield* Clock.currentTimeMillis,
    });
  }, Effect.catch(asChatError));

  const attach = Effect.fn("KinScheduled.attach")(function* (
    service: Native.KinSchedules["Service"],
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
  return KinScheduled.of({ attach, list, get, pause, resume, delete: remove, runNow, edit });
});

export const layer = Layer.effect(KinScheduled, make);
