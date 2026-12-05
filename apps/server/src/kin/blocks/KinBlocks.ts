import type { KinOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS, WEEK_MS } from "../durations.ts";

export interface BlockHit {
  readonly rule: string;
  readonly attempted: string;
  readonly place: string;
  readonly orgId: KinOrgId;
  readonly agentId?: string | undefined;
  readonly personId?: string | undefined;
  readonly wakeupId?: string | undefined;
}

/** Set while a read tool runs on a reader (`mcp/readTools.ts`), which records these after it. */
export const heldBlocks = Context.Reference<Array<BlockHit> | undefined>(
  "t3/kin/blocks/KinBlocks/heldBlocks",
  { defaultValue: () => undefined },
);

export const record = Effect.fn("KinBlocks.record")(
  function* (hit: BlockHit) {
    const held = yield* heldBlocks;
    if (held !== undefined) {
      held.push(hit);
      return;
    }
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO kin_gate_hits (at, rule, attempted, place, org_id, agent_id, person_id, wakeup_id)
      VALUES (${yield* Clock.currentTimeMillis}, ${hit.rule}, ${hit.attempted}, ${hit.place},
        ${hit.orgId}, ${hit.agentId ?? null}, ${hit.personId ?? null}, ${hit.wakeupId ?? null})`;
  },
  Effect.catchCause(() => Effect.logWarning("Avalon Flow couldn't record a blocked action")),
);

const top = Effect.fn("KinBlocks.top")(function* (orgId: KinOrgId, sinceDays: number) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - Math.min(WEEK_MS, sinceDays * DAY_MS);
  return yield* sql<{ rule: string; attempted: string; place: string; count: number }>`
    SELECT rule, attempted, place, COUNT(*) AS count FROM kin_gate_hits
    WHERE org_id = ${orgId} AND at >= ${since}
    GROUP BY rule, attempted, place ORDER BY count DESC, rule, attempted, place`;
});

export interface RecentFilter {
  readonly days: number;
  readonly rule?: string | undefined;
  readonly attempted?: string | undefined;
  readonly place?: string | undefined;
  readonly chatId?: string | undefined;
  readonly wakeupId?: string | undefined;
  readonly before?: { readonly at: number; readonly seq: number } | undefined;
  readonly limit: number;
}

const recent = Effect.fn("KinBlocks.recent")(function* (orgId: KinOrgId, filter: RecentFilter) {
  const sql = yield* SqlClient.SqlClient;
  const since = (yield* Clock.currentTimeMillis) - Math.min(WEEK_MS, filter.days * DAY_MS);
  const match = (column: string, value: string | undefined) =>
    value === undefined ? sql`` : sql`AND ${sql.literal(column)} = ${value}`;
  const before =
    filter.before === undefined
      ? sql``
      : sql`AND (h.at < ${filter.before.at} OR (h.at = ${filter.before.at} AND h.rowid < ${filter.before.seq}))`;
  // A turn belongs to a chat when it was asked there or replied there.
  const chat =
    filter.chatId === undefined
      ? sql``
      : sql`AND h.wakeup_id IS NOT NULL AND (
          EXISTS (SELECT 1 FROM kin_events e WHERE e.wakeup_id = h.wakeup_id AND e.org_id = h.org_id
            AND json_extract(e.json, '$.chatId') = ${filter.chatId})
          OR EXISTS (SELECT 1 FROM kin_messages m WHERE m.org_id = h.org_id
            AND m.chat_id = ${filter.chatId} AND m.source_wakeup_id = h.wakeup_id))`;
  const rows = yield* sql<{
    seq: number;
    at: number;
    rule: string;
    attempted: string;
    place: string;
    agentId: string | null;
    agentName: string | null;
    personId: string | null;
    personName: string | null;
    wakeupId: string | null;
  }>`
    SELECT h.rowid AS seq, h.at, h.rule, h.attempted, h.place, h.agent_id AS "agentId",
      a.display_name AS "agentName", h.person_id AS "personId", p.display_name AS "personName",
      h.wakeup_id AS "wakeupId"
    FROM kin_gate_hits h
    LEFT JOIN kin_agents a ON a.org_id = h.org_id AND a.agent_id = h.agent_id
    LEFT JOIN kin_people p ON p.org_id = h.org_id AND p.person_id = h.person_id
    WHERE h.org_id = ${orgId} AND h.at >= ${since}
      ${match("h.rule", filter.rule)} ${match("h.attempted", filter.attempted)}
      ${match("h.place", filter.place)} ${match("h.wakeup_id", filter.wakeupId)} ${before} ${chat}
    ORDER BY h.at DESC, h.rowid DESC LIMIT ${filter.limit + 1}`;
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);
  return {
    rows: page,
    next: rows.length > filter.limit && last !== undefined ? { at: last.at, seq: last.seq } : null,
  };
});

export class KinBlocks extends Context.Service<KinBlocks, Effect.Success<typeof make>>()(
  "t3/kin/blocks/KinBlocks",
) {}

const make = Effect.map(SqlClient.SqlClient, (sql) => ({
  record: (...args: Parameters<typeof record>) =>
    record(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  top: (...args: Parameters<typeof top>) =>
    top(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
  recent: (...args: Parameters<typeof recent>) =>
    recent(...args).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
}));

export const layer = Layer.effect(KinBlocks, make);
