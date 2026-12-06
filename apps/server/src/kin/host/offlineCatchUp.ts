import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Scheduler from "../../scheduling/Scheduler.ts";
import { forkParked } from "../../serverActivation.ts";
import { HOUR_MS, MINUTE_MS } from "../durations.ts";
import { isSealed } from "../replay/sealed.ts";
import { KinHostCare } from "./KinHostCare.ts";
import { SKIP_KEEP_MS } from "./offlineSkips.ts";
import * as Status from "./statusRows.ts";

const OFFLINE_MS = 3 * HOUR_MS;

const offlineEntries = Schema.fromJsonString(
  Schema.Array(
    Schema.Union([
      Schema.Struct({
        from: Schema.Int,
        to: Schema.Int,
        caughtUp: Schema.optionalKey(Schema.Int),
        older: Schema.optionalKey(Schema.Int),
        scheduled: Schema.optionalKey(Schema.Int),
        checkIns: Schema.optionalKey(Schema.Int),
      }),
      Schema.Struct({ chatRecoveryFrom: Schema.Int }),
    ]),
  ),
);
const decodeNotices = Schema.decodeEffect(offlineEntries);
const encodeNotices = Schema.encodeEffect(offlineEntries);

const excludeFailedOrgs = (sql: SqlClient.SqlClient, failedOrgs: ReadonlyArray<KinOrgId>) =>
  failedOrgs.length === 0 ? sql`` : sql`AND org_id NOT IN ${sql.in(failedOrgs)}`;

const recordOfflineWindow = Effect.fn("KinOfflineCatchUp.recordOfflineWindow")(function* (
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_org_state
    SET offline_notices_json = json_insert(offline_notices_json, '$[#]',
      json_object('from', last_alive_at, 'to', ${now}))
    WHERE last_alive_at < ${now - OFFLINE_MS}`;
});

const pruneSkips = Effect.fn("KinOfflineCatchUp.pruneSkips")(function* (
  now: number,
  messages: boolean,
  failedOrgs: ReadonlyArray<KinOrgId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM kin_offline_skips WHERE at < ${now - SKIP_KEEP_MS}
    AND (kind = 'message') = ${messages} ${excludeFailedOrgs(sql, failedOrgs)}`;
});

const recordRestart = Effect.fn("KinOfflineCatchUp.recordRestart")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  const orgs = yield* sql<{
    orgId: KinOrgId;
  }>`SELECT org_id AS "orgId" FROM kin_orgs ORDER BY org_id`;
  for (const { orgId } of orgs)
    yield* Status.record(orgId, "last_restart", Status.healthyStatus("last_restart"), {
      at: now,
      episode: String(now),
      keepAttention: true,
    });
});

export const markStarted = Effect.fn("KinOfflineCatchUp.markStarted")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql.withTransaction(
    recordOfflineWindow(now).pipe(
      Effect.andThen(writeHeartbeat(now)),
      Effect.andThen(recordRestart(now)),
      Effect.andThen(pruneSkips(now, false)),
      Effect.andThen(pruneSkips(now, true)),
    ),
  );
});

const writeHeartbeat = Effect.fn("KinOfflineCatchUp.writeHeartbeat")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_org_state (org_id, last_alive_at, stop_managed)
    SELECT org_id, ${now}, 0 FROM kin_orgs WHERE 1
    ON CONFLICT (org_id) DO UPDATE SET last_alive_at = excluded.last_alive_at
    WHERE last_alive_at IS NULL OR last_alive_at < excluded.last_alive_at`;
});

// The chat recovery window survives failed scans while last_alive_at keeps measuring process liveness.
const saveChatWindow = Effect.fn("KinOfflineCatchUp.saveChatWindow")(function* (now: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_org_state (org_id, offline_notices_json, stop_managed)
    SELECT org_id, json_array(json_object('chatRecoveryFrom', ${now})), 0 FROM kin_orgs WHERE 1
    ON CONFLICT (org_id) DO UPDATE SET offline_notices_json = json_insert(
      offline_notices_json, '$[#]', json_object('chatRecoveryFrom', COALESCE(last_alive_at, ${now}))
    ) WHERE NOT EXISTS (
      SELECT 1 FROM json_each(kin_org_state.offline_notices_json)
      WHERE json_type(value, '$.chatRecoveryFrom') = 'integer'
    )`;
});

const clearChatWindows = Effect.fn("KinOfflineCatchUp.clearChatWindows")(function* (
  failedOrgs: ReadonlyArray<KinOrgId>,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_org_state AS state
    SET offline_notices_json = json_remove(state.offline_notices_json, '$[' || recovery.key || ']')
    FROM (
      SELECT org_id, key FROM kin_org_state, json_each(offline_notices_json)
      WHERE json_type(value, '$.chatRecoveryFrom') = 'integer' ${excludeFailedOrgs(sql, failedOrgs)}
    ) AS recovery WHERE state.org_id = recovery.org_id`;
});

const countCaughtUp = Effect.fn("KinOfflineCatchUp.countCaughtUp")(function* (
  orgId: KinOrgId,
  { from, to }: { readonly from: number; readonly to: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const fromIso = DateTime.formatIso(DateTime.makeUnsafe(from));
  const toIso = DateTime.formatIso(DateTime.makeUnsafe(to));
  const [row] = yield* sql<{ total: number }>`
    WITH caught_chat(message_id) AS (
      SELECT json_extract(json, '$.messageId')
      FROM kin_events WHERE org_id = ${orgId} AND tag IN ('chat.message', 'widget.action')
        AND received_at > ${from} AND received_at <= ${to} AND queued_at >= ${to}
        AND state <> 'expired'
      UNION
      SELECT m.message_id FROM kin_discussions d
      JOIN kin_messages m ON m.org_id = d.org_id AND m.message_id = SUBSTR(d.open_key, 9)
      WHERE d.org_id = ${orgId} AND d.open_key LIKE 'message:%' AND d.created_at >= ${to}
        AND m.created_at > ${fromIso} AND m.created_at <= ${toIso}
    )
    SELECT (SELECT COUNT(message_id) FROM caught_chat)
      + (SELECT COUNT(*) FROM kin_arrivals
        WHERE org_id = ${orgId} AND received_at > ${from} AND received_at <= ${to}
          AND noticed_at >= ${to} AND class <> 'gap' AND state <> 'parked'
          AND reason IS NOT 'also recorded in another connected mailbox') AS total`;
  return row?.total ?? 0;
});

const countSkipped = Effect.fn("KinOfflineCatchUp.countSkipped")(function* (
  orgId: KinOrgId,
  { from, to }: { readonly from: number; readonly to: number },
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ kind: string; total: number }>`SELECT kind, COUNT(*) AS total
    FROM kin_offline_skips WHERE org_id = ${orgId} AND at > ${from} AND at <= ${to}
      AND reason <> 'catch_up_failed'
    GROUP BY kind ORDER BY kind`;
  const total = (kind: string) => rows.find((row) => row.kind === kind)?.total ?? 0;
  return { older: total("message"), scheduled: total("scheduled"), checkIns: total("check_in") };
});

export const deliverPending = Effect.fn("KinOfflineCatchUp.deliverPending")(function* (
  failedOrgs: ReadonlyArray<KinOrgId> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const care = yield* KinHostCare;
  const orgs = yield* sql<{ orgId: KinOrgId }>`SELECT org_id AS "orgId" FROM kin_org_state
    WHERE offline_notices_json <> '[]' ${excludeFailedOrgs(sql, failedOrgs)} ORDER BY org_id`;
  for (const { orgId } of orgs)
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const [row] = yield* sql<{ pending: string }>`SELECT offline_notices_json AS pending
          FROM kin_org_state WHERE org_id = ${orgId}`;
          if (row === undefined) return;
          const pending = yield* decodeNotices(row.pending);
          const stillPending = [];
          for (const notice of pending) {
            if ("chatRecoveryFrom" in notice) {
              stillPending.push(notice);
              continue;
            }
            // A notice counted before skips were recorded keeps its skips unknown.
            const counted =
              notice.caughtUp === undefined
                ? {
                    ...notice,
                    caughtUp: yield* countCaughtUp(orgId, notice),
                    ...(yield* countSkipped(orgId, notice)),
                  }
                : { ...notice, caughtUp: notice.caughtUp };
            if (!(yield* care.postOfflineNotice(orgId, counted))) stillPending.push(counted);
          }
          const next = yield* encodeNotices(stillPending);
          if (next !== row.pending)
            yield* sql`UPDATE kin_org_state SET offline_notices_json = ${next} WHERE org_id = ${orgId}`;
        }),
      )
      .pipe(
        Effect.catch((cause) => Effect.logWarning("Kin offline notice failed", { orgId, cause })),
      );
});

// Observe the existing passes without changing their scheduling or calling any of them twice.
const catchUpSources = new Set([
  "kin-triggers",
  "kin-deferral-sweep",
  "kin-handler",
  "kin-scheduled-tasks",
  "kin-arrivals",
]);

export class InitialPass extends Context.Reference<
  | {
      readonly started: Effect.Effect<void>;
      readonly lastAlive: Effect.Effect<ReadonlyMap<KinOrgId, number> | null>;
      readonly chatDone: (failedOrgs: ReadonlyArray<KinOrgId> | null) => Effect.Effect<void>;
      readonly chatReady: Effect.Effect<void>;
      readonly sourcesRegistered: (built: boolean) => Effect.Effect<void>;
      readonly observe: (
        scheduler: Scheduler.Scheduler["Service"],
      ) => Scheduler.Scheduler["Service"];
    }
  | undefined
>("t3/kin/host/OfflineCatchUp/InitialPass", { defaultValue: () => undefined }) {}

const initialPassLayer = (reportOffline: boolean) =>
  Layer.effect(
    InitialPass,
    Effect.gen(function* () {
      if (yield* isSealed) return undefined;
      const sql = yield* SqlClient.SqlClient;
      const care = reportOffline ? yield* Effect.serviceOption(KinHostCare) : Option.none();
      const started = yield* Deferred.make<ReadonlyMap<KinOrgId, number> | null>();
      const chatDone = yield* Deferred.make<ReadonlyArray<KinOrgId> | null>();
      const sourcesRegistered = yield* Deferred.make<boolean>();
      // A source's first pass, then one begun after every first pass: the first passes hand on
      // work (a trigger's fire, a drained run) that only a later pass finishes or skips.
      const sources: Array<{
        readonly first: Deferred.Deferred<void>;
        readonly after: Deferred.Deferred<void>;
      }> = [];
      const firstsDone = yield* Deferred.make<void>();

      yield* Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const rows = yield* sql<{ orgId: KinOrgId; lastAlive: number }>`
          SELECT org_id AS "orgId", COALESCE((
            SELECT json_extract(value, '$.chatRecoveryFrom')
            FROM json_each(offline_notices_json)
            WHERE json_type(value, '$.chatRecoveryFrom') = 'integer'
          ), last_alive_at) AS "lastAlive"
          FROM kin_org_state WHERE last_alive_at IS NOT NULL`.pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Kin offline window unavailable", { cause }).pipe(Effect.as(null)),
          ),
        );
        const tracking = yield* sql
          .withTransaction(
            (reportOffline ? recordOfflineWindow(now) : Effect.void).pipe(
              Effect.andThen(saveChatWindow(now)),
              Effect.andThen(writeHeartbeat(now)),
              Effect.andThen(reportOffline ? recordRestart(now) : Effect.void),
              Effect.andThen(pruneSkips(now, false)),
            ),
          )
          .pipe(
            Effect.as(true),
            Effect.catch((cause) =>
              Effect.logWarning("Kin liveness write failed", { cause }).pipe(Effect.as(false)),
            ),
          );
        if (tracking)
          yield* Clock.currentTimeMillis.pipe(
            Effect.flatMap(writeHeartbeat),
            Effect.catch((cause) => Effect.logWarning("Kin liveness write failed", { cause })),
            Effect.schedule(Schedule.spaced(MINUTE_MS)),
            Effect.delay(MINUTE_MS),
            Effect.forkScoped,
          );
        yield* Deferred.succeed(
          started,
          rows === null ? null : new Map(rows.map(({ orgId, lastAlive }) => [orgId, lastAlive])),
        );

        const failedOrgs = yield* Deferred.await(chatDone);
        if (failedOrgs === null || Option.isNone(care)) return;
        if (yield* Deferred.await(sourcesRegistered)) {
          yield* Effect.forEach(sources, (source) => Deferred.await(source.first), {
            discard: true,
          });
          yield* Deferred.succeed(firstsDone, undefined);
          yield* Effect.forEach(sources, (source) => Deferred.await(source.after), {
            discard: true,
          });
        }
        yield* deliverPending(failedOrgs).pipe(
          Effect.provideService(KinHostCare, care.value),
          Effect.catch((cause) => Effect.logWarning("Kin offline notice scan failed", { cause })),
          Effect.repeat(Schedule.spaced("1 hour")),
        );
      }).pipe(forkParked);

      return {
        started: Deferred.await(started).pipe(Effect.asVoid),
        lastAlive: Deferred.await(started),
        chatDone: Effect.fn("KinOfflineCatchUp.chatDone")(function* (
          failedOrgs: ReadonlyArray<KinOrgId> | null,
        ) {
          if (failedOrgs !== null) {
            const now = yield* Clock.currentTimeMillis;
            yield* sql
              .withTransaction(
                clearChatWindows(failedOrgs).pipe(
                  Effect.andThen(pruneSkips(now, true, failedOrgs)),
                  Effect.provideService(SqlClient.SqlClient, sql),
                ),
              )
              .pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Kin offline skip cleanup failed", { cause }),
                ),
              );
          }
          yield* Deferred.succeed(chatDone, failedOrgs);
        }),
        chatReady: Deferred.await(chatDone).pipe(Effect.asVoid),
        sourcesRegistered: Effect.fn("KinOfflineCatchUp.sourcesRegistered")((built: boolean) =>
          Deferred.succeed(sourcesRegistered, built).pipe(Effect.asVoid),
        ),
        observe: (scheduler) =>
          Scheduler.Scheduler.of({
            register: Effect.fn("KinOfflineCatchUp.observePass")(function* (name, run) {
              if (!catchUpSources.has(name)) return yield* scheduler.register(name, run);
              const source = {
                first: yield* Deferred.make<void>(),
                after: yield* Deferred.make<void>(),
              };
              sources.push(source);
              yield* scheduler.register(
                name,
                Deferred.await(started).pipe(
                  Effect.andThen(Deferred.isDone(firstsDone)),
                  Effect.flatMap((late) =>
                    run.pipe(
                      Effect.ensuring(
                        Deferred.succeed(late ? source.after : source.first, undefined),
                      ),
                    ),
                  ),
                ),
              );
            }),
          }),
      };
    }),
  );

export const layer = initialPassLayer(true);
export const withoutMemoryLayer = initialPassLayer(false);
