import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { CanonicalUtcTimestamp } from "@t3tools/contracts/avalonLead";
import { canonicalTimeZone } from "@t3tools/contracts/avalonTime";
import {
  AvalonTrigger,
  AvalonTriggerFired,
  AvalonTriggerId,
  AvalonTriggerSchedule,
  AvalonTriggerSubject,
} from "@t3tools/contracts/avalonTriggers";
import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import {
  PersistenceDecodeError,
  PersistenceSqlError,
  toPersistenceSqlError,
} from "../../persistence/Errors.ts";
import { DAY_MS } from "../durations.ts";
import { recordSkips, slotsBetween } from "../host/offlineSkips.ts";

export class AvalonTriggerFireConflict extends Schema.TaggedError<AvalonTriggerFireConflict>()(
  "AvalonTriggerFireConflict",
  {
    orgId: AvalonOrgId,
    reason: Schema.Literals([
      "not_time",
      "not_due",
      "inbox_not_inserted",
      "invalid_fire_id",
      "invalid_next_run",
      "identity_conflict",
    ]),
  },
) {}

type StoreError = PersistenceSqlError | PersistenceDecodeError;
const TriggerRow = Schema.Struct({
  ...AvalonTrigger.fields,
  subject: Schema.fromJsonString(AvalonTriggerSubject),
  schedule: Schema.fromJsonString(AvalonTriggerSchedule),
  enabled: Schema.Literals([0, 1]),
  nextRunAt: Schema.NullOr(Schema.DateTimeUtcFromMillis),
  createdAt: Schema.DateTimeUtcFromMillis,
  updatedAt: Schema.DateTimeUtcFromMillis,
});
const DueCursor = Schema.Struct({
  nextRunAt: NonNegativeInt,
  orgId: AvalonOrgId,
  id: AvalonTriggerId,
});
export type DueCursor = typeof DueCursor.Type;
const decodeCursor = Schema.decodeUnknownEffect(DueCursor);
const PutTrigger = AvalonTrigger.check(
  Schema.makeFilter((value) => !value.id.startsWith("gh:") || "Reserved webhook prefix."),
);
const decodePutTrigger = Schema.decodeEffect(PutTrigger);
const decodeInboxRow = Schema.decodeUnknownEffect(
  Schema.Struct({ payload: Schema.fromJsonString(AvalonTriggerFired) }),
);
const Scope = Schema.Struct({ orgId: AvalonOrgId, id: AvalonTriggerId });

export class AvalonTriggerStore extends Context.Service<
  AvalonTriggerStore,
  {
    readonly put: (trigger: Omit<AvalonTrigger, "lastFireId">) => Effect.Effect<void, StoreError>;
    readonly get: (
      orgId: AvalonOrgId,
      id: AvalonTriggerId,
    ) => Effect.Effect<AvalonTrigger | undefined, StoreError>;
    readonly list: (orgId: AvalonOrgId) => Effect.Effect<ReadonlyArray<AvalonTrigger>, StoreError>;
    readonly delete: (orgId: AvalonOrgId, id: AvalonTriggerId) => Effect.Effect<void, StoreError>;
    readonly listDue: (
      now: number,
      limit: number,
      after?: DueCursor,
    ) => Effect.Effect<ReadonlyArray<AvalonTrigger>, StoreError>;
    readonly fire: (
      event: AvalonTriggerFired,
      nextRunAt: (trigger: AvalonTrigger) => AvalonTrigger["nextRunAt"],
    ) => Effect.Effect<"fired" | "duplicate", StoreError | AvalonTriggerFireConflict>;
    readonly pruneFires: (now: number) => Effect.Effect<number, StoreError>;
  }
>()("t3/avalon/triggers/AvalonTriggerStore") {}

const decodeTime = Schema.decodeEffect(CanonicalUtcTimestamp);
const decodeMillis = Schema.decodeEffect(NonNegativeInt);
const decodeLimit = Schema.decodeEffect(Schema.Int.check(Schema.isGreaterThan(0)));
const epoch = (value: string) =>
  decodeTime(value).pipe(Effect.map(DateTime.toEpochMillis), Effect.flatMap(decodeMillis));

const decodeRow = Schema.decodeUnknownEffect(TriggerRow);
const decodeTrigger = Schema.decodeEffect(AvalonTrigger);
const decodeFire = Schema.decodeEffect(AvalonTriggerFired);
const encodeFire = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerFired));
const decodeNextRunAt = Schema.decodeEffect(AvalonTrigger.fields.nextRunAt);
const encodeSubject = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSubject));
const encodeSchedule = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerSchedule));
const isFireConflict = Schema.is(AvalonTriggerFireConflict);
const isSqlError = Schema.is(PersistenceSqlError);
const isDecodeError = Schema.is(PersistenceDecodeError);

function toPersistenceOrDecodeError(operation: string) {
  return (cause: unknown): StoreError =>
    Schema.isSchemaError(cause)
      ? PersistenceDecodeError.fromSchemaError(operation, cause)
      : toPersistenceSqlError(operation)(cause);
}

function toStoreError(cause: unknown) {
  if (isFireConflict(cause) || isSqlError(cause) || isDecodeError(cause)) return cause;
  return toPersistenceOrDecodeError("AvalonTriggerStore.fire")(cause);
}

const decodeRows = Effect.fn("AvalonTriggerStore.decodeRows")(function* (
  rows: ReadonlyArray<typeof TriggerRow.Type>,
) {
  return yield* Effect.forEach(rows, (row) =>
    decodeTrigger({
      ...row,
      enabled: row.enabled === 1,
      nextRunAt: row.nextRunAt === null ? null : DateTime.formatIso(row.nextRunAt),
      createdAt: DateTime.formatIso(row.createdAt),
      updatedAt: DateTime.formatIso(row.updatedAt),
    }),
  );
});

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = sql`
    trigger_id AS id, org_id AS "orgId", subject_json AS subject, schedule_json AS schedule,
    time_zone AS "timeZone", enabled, next_run_at AS "nextRunAt", last_fire_id AS "lastFireId",
    created_at AS "createdAt", updated_at AS "updatedAt"
  `;
  const getRows = SqlSchema.findAll({
    Request: Scope,
    Result: TriggerRow,
    execute: ({ orgId, id }) => sql`
      SELECT ${columns} FROM avalon_triggers WHERE org_id = ${orgId} AND trigger_id = ${id}
    `,
  });
  const listRows = SqlSchema.findAll({
    Request: AvalonOrgId,
    Result: TriggerRow,
    execute: (orgId) => sql`
      SELECT ${columns} FROM avalon_triggers WHERE org_id = ${orgId} ORDER BY trigger_id
    `,
  });
  return AvalonTriggerStore.of({
    put: Effect.fn("AvalonTriggerStore.put")(
      function* (trigger) {
        const value = yield* decodePutTrigger({ ...trigger, lastFireId: null });
        const timeZone = canonicalTimeZone(value.timeZone);
        const subject = yield* encodeSubject(value.subject);
        const schedule = yield* encodeSchedule(value.schedule);
        const nextRunAt = value.nextRunAt === null ? null : yield* epoch(value.nextRunAt);
        const createdAt = yield* epoch(value.createdAt);
        const updatedAt = yield* epoch(value.updatedAt);
        yield* sql`
        INSERT INTO avalon_triggers (
          trigger_id, org_id, subject_json, schedule_json, time_zone, enabled,
          next_run_at, last_fire_id, created_at, updated_at
        ) VALUES (
          ${value.id}, ${value.orgId}, ${subject}, ${schedule}, ${timeZone}, ${value.enabled ? 1 : 0},
          ${nextRunAt}, NULL,
          ${createdAt}, ${updatedAt}
        )
        ON CONFLICT (org_id, trigger_id) DO UPDATE SET
          subject_json = excluded.subject_json, schedule_json = excluded.schedule_json,
          time_zone = excluded.time_zone, enabled = excluded.enabled, next_run_at = excluded.next_run_at,
          updated_at = excluded.updated_at
      `;
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.put")),
    ),
    get: Effect.fn("AvalonTriggerStore.get")(
      function* (orgId, id) {
        return (yield* decodeRows(
          yield* getRows({ orgId, id }).pipe(NodeSqliteClient.readOnly),
        ))[0];
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.get")),
    ),
    list: Effect.fn("AvalonTriggerStore.list")(
      function* (orgId) {
        return yield* decodeRows(yield* listRows(orgId).pipe(NodeSqliteClient.readOnly));
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.list")),
    ),
    delete: Effect.fn("AvalonTriggerStore.delete")(
      function* (orgId, id) {
        yield* sql`DELETE FROM avalon_triggers WHERE org_id = ${orgId} AND trigger_id = ${id}`;
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.delete")),
    ),
    listDue: Effect.fn("AvalonTriggerStore.listDue")(
      function* (now, limit, after) {
        const at = yield* decodeMillis(now);
        const count = yield* decodeLimit(limit);
        const triggers: AvalonTrigger[] = [];
        let cursor = after === undefined ? undefined : yield* decodeCursor(after);
        while (triggers.length < count) {
          // Spans orgs for the scheduler tick; `fire` rechecks the org.
          const rows = yield* sql<DueCursor>`
            SELECT ${columns} FROM avalon_triggers
            WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ${at}
            ${cursor === undefined ? sql`` : sql`AND (next_run_at, org_id, trigger_id) > (${cursor.nextRunAt}, ${cursor.orgId}, ${cursor.id})`}
            ORDER BY next_run_at, org_id, trigger_id LIMIT ${count}
          `.pipe(NodeSqliteClient.readOnly);
          for (const row of rows) {
            const decoded = yield* Effect.result(
              decodeRow(row).pipe(Effect.flatMap((value) => decodeRows([value]))),
            );
            if (Result.isSuccess(decoded)) triggers.push(...decoded.success);
            else
              yield* Effect.logWarning("Skipping undecodable Avalon trigger row", {
                cause: decoded.failure,
              });
            if (triggers.length === count) break;
          }
          if (rows.length < count) break;
          cursor = yield* decodeCursor(rows[rows.length - 1]);
        }
        return triggers;
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.listDue")),
    ),
    fire: Effect.fn("AvalonTriggerStore.fire")(function* (event, nextRunAt) {
      const value = yield* decodeFire(event);
      if (value.payload.kind !== "time") {
        return yield* new AvalonTriggerFireConflict({ orgId: value.orgId, reason: "not_time" });
      }
      const triggerId = value.payload.triggerId;
      const dueAt = yield* epoch(value.dueAt);
      if (value.fireId !== `${triggerId}:${dueAt}`) {
        return yield* new AvalonTriggerFireConflict({
          orgId: value.orgId,
          reason: "invalid_fire_id",
        });
      }
      const firedAt = yield* epoch(value.firedAt);
      return yield* sql.withTransaction(
        Effect.gen(function* () {
          // Pending inbox rows deduplicate even after the 30-day fire ledger expires.
          const existing = yield* sql`
            SELECT payload_json AS payload FROM avalon_trigger_inbox
            WHERE org_id = ${value.orgId} AND fire_id = ${value.fireId}
          `;
          if (existing[0]) {
            const previous = yield* decodeInboxRow(existing[0]);
            if (
              previous.payload.payload.kind !== "time" ||
              previous.payload.payload.triggerId !== triggerId
            ) {
              return yield* new AvalonTriggerFireConflict({
                orgId: value.orgId,
                reason: "identity_conflict",
              });
            }
          }
          let duplicate = existing.length !== 0;
          if (!duplicate) {
            const inserted = yield* sql`
              INSERT INTO avalon_trigger_fires (fire_id, org_id, fired_at)
              VALUES (${value.fireId}, ${value.orgId}, ${firedAt})
              ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id
            `;
            duplicate = inserted.length === 0;
            const payload = yield* encodeFire(value);
            const inboxRows = duplicate
              ? []
              : yield* sql`
              INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at)
              VALUES (${value.fireId}, ${value.orgId}, ${payload}, ${firedAt})
              ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id
            `;
            if (!duplicate && inboxRows.length !== 1) {
              return yield* new AvalonTriggerFireConflict({
                orgId: value.orgId,
                reason: "inbox_not_inserted",
              });
            }
          }
          const [trigger] = yield* decodeRows(
            yield* getRows({ orgId: value.orgId, id: triggerId }),
          );
          if (
            trigger === undefined ||
            !trigger.enabled ||
            trigger.nextRunAt === null ||
            (yield* epoch(trigger.nextRunAt)) !== dueAt
          ) {
            if (duplicate) return "duplicate";
            return yield* new AvalonTriggerFireConflict({ orgId: value.orgId, reason: "not_due" });
          }
          const next = yield* decodeNextRunAt(nextRunAt(trigger));
          const nextAt = next === null ? null : yield* epoch(next);
          if (nextAt !== null && nextAt <= dueAt) {
            return yield* new AvalonTriggerFireConflict({
              orgId: value.orgId,
              reason: "invalid_next_run",
            });
          }
          const updated = yield* sql`
          UPDATE avalon_triggers SET
            next_run_at = CASE WHEN json_extract(schedule_json, '$.type') = 'once' THEN NULL
              ELSE ${nextAt} END,
            last_fire_id = ${value.fireId}, updated_at = max(updated_at, ${firedAt})
          WHERE org_id = ${value.orgId} AND trigger_id = ${triggerId}
            AND enabled = 1 AND next_run_at = ${dueAt}
          RETURNING trigger_id
        `;
          if (!duplicate && updated.length !== 1) {
            return yield* new AvalonTriggerFireConflict({ orgId: value.orgId, reason: "not_due" });
          }
          // The slots a late recurring routine or task jumps over to its next run never run.
          if (
            updated.length === 1 &&
            nextAt !== null &&
            (trigger.subject.type === "routine" || trigger.subject.type === "scheduled_task")
          )
            yield* recordSkips(
              value.orgId,
              "scheduled",
              slotsBetween(trigger.schedule, trigger.timeZone, dueAt, nextAt).map((at) => ({
                ref: `${triggerId}:${at}`,
                reason: "time_passed",
                at,
              })),
            ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
          return duplicate ? "duplicate" : "fired";
        }),
      );
    }, Effect.mapError(toStoreError)),
    pruneFires: Effect.fn("AvalonTriggerStore.pruneFires")(
      function* (now) {
        const at = yield* decodeMillis(now);
        const rows = yield* sql`
        DELETE FROM avalon_trigger_fires WHERE fired_at < ${at - 30 * DAY_MS}
        RETURNING fire_id
      `;
        return rows.length;
      },
      Effect.mapError(toPersistenceOrDecodeError("AvalonTriggerStore.pruneFires")),
    ),
  });
});

export const layer = Layer.effect(AvalonTriggerStore, make);

/** Stops triggers firing, in the caller's transaction; their next write turns them on again. */
export const pauseTriggers = Effect.fn("AvalonTriggerStore.pauseTriggers")(function* (
  orgId: AvalonOrgId,
  triggerIds: ReadonlyArray<string>,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_triggers SET enabled = 0, next_run_at = NULL,
    updated_at = max(updated_at, ${now})
    WHERE org_id = ${orgId} AND trigger_id IN ${sql.in(triggerIds)}`;
});
