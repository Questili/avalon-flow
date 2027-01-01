import type { AvalonEngineSyncPlan } from "@t3tools/contracts/avalonEngineSync";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { MINUTE_MS } from "../../durations.ts";
import { readCatalog, tableOf } from "../store/catalog.ts";
import { decodePlan, encodePlan } from "./fedKinds.ts";

const asJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const Last = Schema.Struct({
  added: Schema.Number,
  changed: Schema.Number,
  gone: Schema.Number,
  back: Schema.Number,
});
export type Last = typeof Last.Type;
const decodeLast = Schema.decodeSync(Schema.fromJsonString(Last));

type Stored = {
  readonly orgId: string;
  readonly syncId: string;
  readonly space: string;
  readonly kind: string;
  readonly connectionId: string;
  readonly label: string;
  readonly planJson: string;
  readonly state: "on" | "paused" | "ended" | "removed";
  readonly why: string | null;
  readonly by: string;
  readonly madeAt: number;
  /** When its first whole answer was all here. */
  readonly filledAt: number | null;
  readonly readAt: number | null;
  readonly asOf: number | null;
  readonly tries: number;
  readonly nextAt: number;
  readonly lastJson: string | null;
};
export type Sync = Omit<Stored, "planJson" | "lastJson"> & {
  readonly plan: AvalonEngineSyncPlan;
  readonly planJson: string;
  readonly last?: Last | undefined;
};

const columns = (
  sql: SqlClient.SqlClient,
) => sql`org_id AS "orgId", sync_id AS "syncId", space, kind,
  connection_id AS "connectionId", label, plan_json AS "planJson", state, why, by_id AS "by",
  made_at AS "madeAt", filled_at AS "filledAt", read_at AS "readAt", as_of AS "asOf", tries, next_at AS "nextAt",
  last_json AS "lastJson"`;
const toSync = ({ lastJson, ...row }: Stored): Sync => ({
  ...row,
  plan: decodePlan(row.planJson),
  ...(lastJson === null ? {} : { last: decodeLast(lastJson) }),
});

/** Every one of a Space that isn't removed, by its kind. */
export const syncsIn = Effect.fn("SpaceSync.in")(function* (org: string, space: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Stored>`SELECT ${columns(sql)} FROM avalon_engine_syncs
    WHERE org_id = ${org} AND space = ${space} AND state <> 'removed' ORDER BY kind, made_at`;
  return rows.map(toSync);
});
/** The one that speaks for each of these kinds: what keeps it now, else the last that did. */
export const syncsOf = Effect.fn("SpaceSync.of")(function* (
  org: string,
  kinds: ReadonlySet<string>,
) {
  if (kinds.size === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Stored>`SELECT ${columns(sql)} FROM avalon_engine_syncs
    WHERE org_id = ${org} AND state <> 'removed' ORDER BY kind, made_at`;
  return [...new Map(rows.map((row) => [row.kind, row])).values()]
    .filter((row) => kinds.has(row.kind))
    .map(toSync);
});

export type Stand = "first" | "current" | "late" | "paused" | "ended";
/** How what was read stands now: never current when it is older than two of its own rounds. */
export const standOf = (
  sync: Sync,
  now: number,
): { readonly state: Stand; readonly readAt: number | undefined } => {
  const readAt = sync.readAt === null ? undefined : Math.min(sync.readAt, sync.asOf ?? sync.readAt);
  const isOld = readAt !== undefined && now - readAt > (2 * sync.plan.every + 5) * MINUTE_MS;
  const state =
    sync.state !== "on"
      ? (sync.state as "paused" | "ended")
      : readAt === undefined && sync.why !== "partial"
        ? "first"
        : sync.why !== null || isOld
          ? "late"
          : "current";
  return { state, readAt };
};
export const syncById = Effect.fn("SpaceSync.byId")(function* (org: string, syncId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<Stored>`SELECT ${columns(sql)} FROM avalon_engine_syncs
    WHERE org_id = ${org} AND sync_id = ${syncId} AND state <> 'removed'`;
  return row && toSync(row);
});
export const syncsDue = Effect.fn("SpaceSync.due")(function* (now: number, most: number) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<Stored>`SELECT ${columns(sql)} FROM avalon_engine_syncs
    WHERE state = 'on' AND next_at <= ${now} ORDER BY next_at, org_id, sync_id LIMIT ${most}`;
  return rows.map(toSync);
});
/** Whether it is still on and as it was: an owner acts while a long answer is being read. */
export const stillStands = Effect.fn("SpaceSync.stands")(function* (sync: Sync) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_engine_syncs WHERE org_id = ${sync.orgId}
    AND sync_id = ${sync.syncId} AND state = 'on' AND plan_json = ${sync.planJson}`;
  return rows.length > 0;
});

/** What is known of one row of the service. */
export type Known = {
  readonly extId: string;
  readonly recordId: string | null;
  readonly url: string | null;
  readonly told: string;
  readonly gone: 0 | 1;
  readonly no: string | null;
};
export const knownRows = Effect.fn("SpaceSync.known")(function* (sync: Sync) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql<Known>`SELECT ext_id AS "extId", record_id AS "recordId", url, told, gone, no
    FROM avalon_engine_sync_rows WHERE org_id = ${sync.orgId} AND sync_id = ${sync.syncId}
      AND was_here = 0`;
  return new Map(rows.map((row) => [row.extId, row]));
});

/** Keeps what is known now of these rows, in the transaction that wrote their records. */
export const keepRows = Effect.fn("SpaceSync.keepRows")(function* (
  sync: Sync,
  rows: ReadonlyArray<Known>,
  wasHere: 0 | 1 = 0,
) {
  if (rows.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_sync_rows
      (org_id, sync_id, was_here, ext_id, record_id, url, told, gone, no)
    SELECT ${sync.orgId}, ${sync.syncId}, ${wasHere}, value ->> 'extId', value ->> 'recordId',
      value ->> 'url', value ->> 'told', value ->> 'gone', value ->> 'no'
    FROM json_each(${asJson(rows)}) WHERE true
    ON CONFLICT (org_id, sync_id, was_here, ext_id) DO UPDATE SET record_id = excluded.record_id,
      url = excluded.url, told = excluded.told, gone = excluded.gone, no = excluded.no`;
});

/** Records of this kind that are here and that no row of this service is, oldest first. */
export const othersHere = Effect.fn("SpaceSync.othersHere")(function* (
  org: string,
  kind: string,
  syncId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const table = (yield* readCatalog(org)).get(kind);
  if (table === undefined) return [];
  const rows = yield* sql<{ id: string }>`SELECT i.id FROM ${sql(tableOf(table.kind))} t
    JOIN avalon_engine_ids i ON i.rid = t.rid
    WHERE t.gone_at IS NULL AND NOT EXISTS (SELECT 1 FROM avalon_engine_sync_rows r
      WHERE r.org_id = ${org} AND r.record_id = i.id AND r.sync_id = ${syncId} AND r.was_here = 0)
    ORDER BY i.rid`;
  return rows.map((row) => row.id);
});

/** Records this service brought that are here, and the older ones it had put away. */
export const keptBy = Effect.fn("SpaceSync.keptBy")(function* (sync: Sync) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string; wasHere: 0 | 1 }>`SELECT record_id AS id,
      was_here AS "wasHere" FROM avalon_engine_sync_rows
    WHERE org_id = ${sync.orgId} AND sync_id = ${sync.syncId} AND record_id IS NOT NULL
      AND (was_here = 1 OR gone = 0)`;
  return {
    brought: rows.flatMap((row) => (row.wasHere === 0 ? [row.id] : [])),
    away: rows.flatMap((row) => (row.wasHere === 1 ? [row.id] : [])),
  };
});

const SHOWN = 20;
/** How its rows stand, for the page that manages it. */
export const standing = Effect.fn("SpaceSync.standing")(function* (sync: Sync) {
  const sql = yield* SqlClient.SqlClient;
  const where = sql`org_id = ${sync.orgId} AND sync_id = ${sync.syncId}`;
  const [count] = yield* sql<{ here: number; away: number; left: number }>`SELECT
      COUNT(*) FILTER (WHERE was_here = 0 AND gone = 0 AND record_id IS NOT NULL) AS here,
      COUNT(*) FILTER (WHERE was_here = 1) AS away,
      COUNT(*) FILTER (WHERE was_here = 0 AND no IS NOT NULL) AS "left"
    FROM avalon_engine_sync_rows WHERE ${where}`;
  const left = yield* sql<{ id: string; say: string }>`SELECT ext_id AS id, no AS say
    FROM avalon_engine_sync_rows WHERE ${where} AND was_here = 0 AND no IS NOT NULL
    ORDER BY ext_id LIMIT ${SHOWN}`;
  return { here: count!.here, away: count!.away, leftCount: count!.left, left };
});

export const encodeSyncPlan = encodePlan;
export const encodeLast = Schema.encodeSync(Schema.fromJsonString(Last));
