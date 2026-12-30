import { clearWait } from "../scheduled/wait.ts";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AvalonRoutine,
  AvalonTriggerFireId,
  AvalonTriggerFired,
} from "@t3tools/contracts/avalonTriggers";
import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as Statement from "effect/sql/Statement";

import {
  PersistenceDecodeError,
  PersistenceSqlError,
  toPersistenceSqlError,
} from "../../persistence/Errors.ts";
import { DAY_MS } from "../durations.ts";
import { scheduleTaskId } from "./avalonSchedules.ts";
import { AVALON_SCHEDULE_TASK_PREFIX } from "./taskIds.ts";

const encodeFire = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerFired));
const decodeMillis = Schema.decodeEffect(NonNegativeInt);
const decodeIds = Schema.decodeEffect(Schema.Array(AvalonTriggerFireId));
const decodeOrg = Schema.decodeEffect(AvalonOrgId);
export class AvalonTriggerInboxConflict extends Schema.TaggedError<AvalonTriggerInboxConflict>()(
  "AvalonTriggerInboxConflict",
  {
    orgId: AvalonOrgId,
    reason: Schema.Literals([
      "not_a_schedule_run",
      "invalid_fire_id",
      "identity_conflict",
      "unknown_source",
    ]),
  },
) {}

type InboxError = PersistenceSqlError | PersistenceDecodeError | AvalonTriggerInboxConflict;
const isInboxConflict = Schema.is(AvalonTriggerInboxConflict);
const FireKind = Schema.Literals(["time", "github", "github_recheck"]);
type FireKind = typeof FireKind.Type;
const PendingRequest = Schema.Struct({
  orgId: AvalonOrgId,
  limit: Schema.Int.check(Schema.isGreaterThan(0)),
  routines: Schema.optional(
    Schema.Union([Schema.Array(AvalonRoutine), Schema.Literals(["deferral", "scheduled_task"])]),
  ),
  kinds: Schema.optional(Schema.Array(FireKind)),
  after: Schema.optional(AvalonTriggerFireId),
});

const tapFire = (sql: SqlClient.SqlClient, inbox: Statement.Fragment) =>
  sql`${inbox}.fire_id = (json_extract(${inbox}.payload_json, '$.payload.triggerId') || ':now:' || ${inbox}.received_at)
    AND json_extract(${inbox}.payload_json, '$.payload.subject.type') = 'scheduled_task'`;

/**
 * A pending fire whose timer retiring an agent held (`Retirement.retire`): it stays in the inbox,
 * unconsumed and unread until restore. Legacy Run now taps bypass this hold.
 */
const retirementHeld = (sql: SqlClient.SqlClient, inbox: Statement.Fragment) =>
  sql`CASE WHEN NOT json_valid(${inbox}.payload_json) THEN 0
    WHEN ${tapFire(sql, inbox)} THEN 0 ELSE EXISTS (SELECT 1 FROM avalon_retirement_holds h WHERE h.org_id = ${inbox}.org_id
    AND h.kind = 'trigger' AND h.target_id = json_extract(${inbox}.payload_json, '$.payload.triggerId')) END`;

/** In a consumer's write: the fire is still pending and no retirement holds it. */
export const fireOpen = (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  fireId: AvalonTriggerFireId,
) =>
  sql`SELECT fire_id FROM avalon_trigger_inbox i WHERE i.org_id = ${orgId} AND i.fire_id = ${fireId}
    AND i.consumed_at IS NULL AND NOT ${retirementHeld(sql, sql`i`)}`.pipe(
    Effect.map((rows) => rows.length > 0),
  );

export const consumeScheduled = Effect.fn("AvalonTriggerInbox.consumeScheduled")(function* (
  sql: SqlClient.SqlClient,
  fire: AvalonTriggerFired,
  now: number,
) {
  yield* sql`UPDATE avalon_trigger_inbox SET consumed_at = ${now}, retry_at = NULL
    WHERE org_id = ${fire.orgId} AND fire_id = ${fire.fireId} AND consumed_at IS NULL`;
  yield* clearWait(sql, fire);
});

export const listPendingHandlerRows = Effect.fn("AvalonTriggerInbox.listPendingHandlerRows")(
  (
    sql: SqlClient.SqlClient,
    orgId: AvalonOrgId,
    now: number,
    limit: number,
    after: AvalonTriggerFireId | undefined,
    native = false,
  ) =>
    sql<{ payload: string; fireId: AvalonTriggerFireId; receivedAt: number; attempts: number }>`
      SELECT i.payload_json AS payload, i.fire_id AS "fireId",
        i.received_at AS "receivedAt", i.attempts FROM avalon_trigger_inbox i
      WHERE i.org_id = ${orgId} AND i.consumed_at IS NULL
        AND (i.retry_at IS NULL OR i.retry_at <= ${now})
        AND CASE WHEN json_valid(i.payload_json) THEN
          ${
            native
              ? sql`json_extract(i.payload_json, '$.payload.subject.type') = 'scheduled_task'
                AND NOT (${tapFire(sql, sql`i`)})
                AND (json_extract(i.payload_json, '$.payload.triggerId') LIKE 'native:%'
                  OR EXISTS (SELECT 1 FROM avalon_schedules s
                    WHERE s.org_id = i.org_id
                      AND s.schedule_id = json_extract(i.payload_json, '$.payload.subject.itemId')))`
              : sql`COALESCE(json_extract(i.payload_json, '$.payload.subject.type') IN ('deferral', 'scheduled_task'), 1)`
          }
          ELSE ${native ? 0 : 1} END
        AND NOT ${retirementHeld(sql, sql`i`)}
        ${
          after === undefined
            ? sql``
            : sql`AND (i.received_at, i.fire_id) > (
          SELECT received_at, fire_id FROM avalon_trigger_inbox WHERE org_id = ${orgId} AND fire_id = ${after})`
        }
      ORDER BY i.received_at, i.fire_id LIMIT ${limit}`.pipe(NodeSqliteClient.readOnly),
);

const InboxRow = Schema.Struct({ payload: Schema.fromJsonString(AvalonTriggerFired) });
const decodeInboxRow = Schema.decodeUnknownEffect(InboxRow);

export class AvalonTriggerInbox extends Context.Service<
  AvalonTriggerInbox,
  {
    readonly put: (
      event: AvalonTriggerFired,
      receivedAt: number,
    ) => Effect.Effect<boolean, InboxError>;
    /** `subjects` narrows to those routines, or to deferral or scheduled task fires. */
    readonly listPending: (
      orgId: AvalonOrgId,
      limit?: number,
      subjects?: ReadonlyArray<AvalonRoutine> | "deferral" | "scheduled_task",
      kinds?: ReadonlyArray<FireKind>,
      after?: AvalonTriggerFireId,
    ) => Effect.Effect<ReadonlyArray<AvalonTriggerFired>, InboxError>;
    readonly markConsumed: (
      orgId: AvalonOrgId,
      fireIds: ReadonlyArray<AvalonTriggerFireId>,
    ) => Effect.Effect<void, InboxError>;
    readonly pruneConsumed: (now: number) => Effect.Effect<number, InboxError>;
  }
>()("t3/avalon/triggers/AvalonTriggerInbox") {}

function toInboxError(operation: string) {
  return (cause: unknown): InboxError =>
    isInboxConflict(cause)
      ? cause
      : Schema.isSchemaError(cause)
        ? PersistenceDecodeError.fromSchemaError(operation, cause)
        : toPersistenceSqlError(operation)(cause);
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const pending = SqlSchema.findAll({
    Request: PendingRequest,
    Result: InboxRow,
    execute: ({ orgId, limit, routines, kinds, after }) => sql`
      SELECT payload_json AS payload FROM avalon_trigger_inbox
      WHERE org_id = ${orgId} AND consumed_at IS NULL
        AND NOT ${retirementHeld(sql, sql`avalon_trigger_inbox`)}
        ${
          routines === undefined
            ? sql``
            : routines === "deferral" || routines === "scheduled_task"
              ? sql`AND json_extract(payload_json, '$.payload.subject.type') = ${routines}`
              : sql`AND json_extract(payload_json, '$.payload.subject.routine') IN (${sql.join(",", false)(routines.map((routine) => sql`${routine}`))})`
        }
        ${
          kinds === undefined
            ? sql``
            : sql`AND json_extract(payload_json, '$.payload.kind') IN (${sql.join(",", false)(kinds.map((kind) => sql`${kind}`))})`
        }
        ${
          after === undefined
            ? sql``
            : sql`AND (received_at, fire_id) > (
          SELECT received_at, fire_id FROM avalon_trigger_inbox
          WHERE org_id = ${orgId} AND fire_id = ${after}
        )`
        }
      ORDER BY received_at, fire_id LIMIT ${limit}
    `,
  });

  return AvalonTriggerInbox.of({
    put: Effect.fn("AvalonTriggerInbox.put")(
      function* (event, receivedAt) {
        const payload = yield* encodeFire(event);
        const at = yield* decodeMillis(receivedAt);
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const rows = yield* sql<{ payload: string }>`
            SELECT payload_json AS payload FROM avalon_trigger_inbox
            WHERE org_id = ${event.orgId} AND fire_id = ${event.fireId}
          `;
            if (rows[0]) {
              const existing = yield* decodeInboxRow(rows[0]);
              const previous = existing.payload.payload;
              const incoming = event.payload;
              if (previous.kind !== incoming.kind) {
                return yield* new AvalonTriggerInboxConflict({
                  orgId: event.orgId,
                  reason: "identity_conflict",
                });
              }
            }
            const dueAt = Date.parse(event.dueAt);
            const retryAt = Number.isFinite(dueAt) && dueAt > at ? dueAt : null;
            const insert = sql`
              INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at, retry_at)
              VALUES (${event.fireId}, ${event.orgId}, ${payload}, ${at}, ${retryAt})
              ON CONFLICT (org_id, fire_id) DO NOTHING RETURNING fire_id
            `.pipe(Effect.map((rows) => rows.length === 1));
            // Native schedule fires need a matching authority row in this org.
            if (
              event.payload.kind === "time" &&
              event.payload.subject.type === "scheduled_task" &&
              event.payload.triggerId === `native:${event.payload.subject.itemId}`
            ) {
              const itemId = event.payload.subject.itemId;
              const [schedule] = yield* sql<{ taskId: string }>`SELECT task_id AS "taskId"
                FROM avalon_schedules WHERE org_id = ${event.orgId} AND schedule_id = ${itemId}`;
              const taskId = schedule?.taskId ?? scheduleTaskId(event.orgId, itemId);
              if (
                !taskId.startsWith(AVALON_SCHEDULE_TASK_PREFIX) ||
                !event.fireId.startsWith(`ns:${taskId}:`)
              )
                return yield* new AvalonTriggerInboxConflict({
                  orgId: event.orgId,
                  reason: "invalid_fire_id",
                });
              if (schedule === undefined)
                return yield* new AvalonTriggerInboxConflict({
                  orgId: event.orgId,
                  reason: "unknown_source",
                });
              return yield* insert;
            }
            return yield* new AvalonTriggerInboxConflict({
              orgId: event.orgId,
              reason: "not_a_schedule_run",
            });
          }),
        );
      },
      Effect.mapError(toInboxError("AvalonTriggerInbox.put")),
    ),
    listPending: Effect.fn("AvalonTriggerInbox.listPending")(
      function* (orgId, limit = 100, routines, kinds, after) {
        return (yield* pending({
          orgId,
          limit,
          ...(routines === undefined ? {} : { routines }),
          ...(kinds === undefined ? {} : { kinds }),
          ...(after === undefined ? {} : { after }),
        }).pipe(NodeSqliteClient.readOnly)).map((row) => row.payload);
      },
      Effect.mapError(toInboxError("AvalonTriggerInbox.listPending")),
    ),
    markConsumed: Effect.fn("AvalonTriggerInbox.markConsumed")(
      function* (orgId, fireIds) {
        yield* decodeOrg(orgId);
        const ids = yield* decodeIds(fireIds);
        if (ids.length === 0) return;
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        yield* sql.withTransaction(sql`
        UPDATE avalon_trigger_inbox SET consumed_at = ${now}
        WHERE org_id = ${orgId} AND ${sql.in("fire_id", ids)} AND consumed_at IS NULL
          AND NOT ${retirementHeld(sql, sql`avalon_trigger_inbox`)}
      `);
      },
      Effect.mapError(toInboxError("AvalonTriggerInbox.markConsumed")),
    ),
    pruneConsumed: Effect.fn("AvalonTriggerInbox.pruneConsumed")(
      function* (now) {
        const at = yield* decodeMillis(now);
        const rows = yield* sql`
        DELETE FROM avalon_trigger_inbox WHERE consumed_at < ${at - 7 * DAY_MS}
        RETURNING fire_id
      `;
        return rows.length;
      },
      Effect.mapError(toInboxError("AvalonTriggerInbox.pruneConsumed")),
    ),
  });
});

export const layer = Layer.effect(AvalonTriggerInbox, make);
