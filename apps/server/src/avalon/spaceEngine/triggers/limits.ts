import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { HOUR_MS } from "../../durations.ts";
import { decodeChain, encodeChain, type DecodedTrigger, type StoredFireStatus } from "./schema.ts";

/**
 * How far one agent turn may lead to another through Spaces. What a woken agent changes waits for a
 * tap (`triggerMaker`), so this holds only for a turn a person joined.
 */
export const MAX_CHAIN_DEPTH = 2;
/** More than this in one look is one notice with the count. */
export const ONE_BY_ONE = 5;
/** What one trigger may do in an hour. Past it, what comes waits and is told together. */
export const MAX_AGENT_TURNS_PER_HOUR = 20;
export const MAX_NOTICES_PER_HOUR = 60;

export const encodeKeys = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
export type ChainInfo = {
  readonly depth: number;
  readonly triggers: ReadonlyArray<string>;
};

export const emptyChain: ChainInfo = { depth: 0, triggers: [] };

/** How a chain names the agent a trigger woke: it may wake another next, never the same one again. */
export const wokenKey = (triggerId: string, agentId: string) => `${triggerId}:${agentId}`;

/**
 * Traces a Space change back to any Space trigger behind it: its `via` names the turn that wrote it
 * ("turn:<wakeupId>") or whose card a person tapped ("card:<wakeupId>:…").
 * Survives restarts because both `avalon_events` and `avalon_engine_trigger_fires` live in SQLite.
 */
export const traceChain = Effect.fn("SpaceTriggers.traceChain")(function* (
  orgId: AvalonOrgId,
  via: string | undefined,
) {
  const wakeupId = /^(?:turn|card):([^:]+)/.exec(via ?? "")?.[1];
  if (wakeupId === undefined) return emptyChain;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    triggerId: string;
    agentId: string;
    chainDepth: number;
    chainJson: string;
  }>`SELECT f.trigger_id AS "triggerId", e.agent_id AS "agentId", f.chain_depth AS "chainDepth", f.chain_json AS "chainJson"
    FROM avalon_events e
    JOIN avalon_engine_trigger_fires f
      ON f.org_id = e.org_id AND f.event_id = e.event_id
    WHERE e.org_id = ${orgId} AND e.wakeup_id = ${wakeupId}`;
  if (rows.length === 0) return emptyChain;
  let maxDepth = 0;
  const triggers = new Set<string>();
  for (const row of rows) {
    maxDepth = Math.max(maxDepth, row.chainDepth + 1);
    triggers.add(row.triggerId);
    triggers.add(wokenKey(row.triggerId, row.agentId));
    const prev = Option.getOrElse(decodeChain(row.chainJson), () => []);
    for (const id of prev) triggers.add(id);
  }
  return { depth: maxDepth, triggers: [...triggers] };
});

export const loopReason = (triggerId: string, chain: ChainInfo): string | undefined => {
  if (chain.triggers.includes(triggerId)) {
    return "Skipped: it was set off by its own work, which would go round in a loop.";
  }
  if (chain.depth > MAX_CHAIN_DEPTH) {
    return "Skipped: too many automations in a row had set each other off.";
  }
  return undefined;
};

export const recordFire = Effect.fn("SpaceTriggers.recordFire")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly triggerId: string;
  readonly fireKey: string;
  readonly recordId: string | null;
  readonly status: StoredFireStatus;
  readonly summary: string;
  readonly messageId?: string | null;
  readonly eventId?: string | null;
  readonly chain: ChainInfo;
  readonly at: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const inserted = yield* sql<{ fireKey: string }>`
    INSERT INTO avalon_engine_trigger_fires
      (org_id, trigger_id, fire_key, record_id, status, summary, message_id, event_id,
       chain_depth, chain_json, at)
    VALUES
      (${input.orgId}, ${input.triggerId}, ${input.fireKey}, ${input.recordId},
       ${input.status}, ${input.summary}, ${input.messageId ?? null}, ${input.eventId ?? null},
       ${input.chain.depth}, ${encodeChain(input.chain.triggers)}, ${input.at})
    ON CONFLICT (org_id, trigger_id, fire_key) DO NOTHING
    RETURNING fire_key AS "fireKey"`;
  if (inserted.length > 0 && input.status === "ran") {
    yield* sql`UPDATE avalon_engine_triggers
      SET run_count = run_count + 1, last_ran_at = ${input.at}, updated_at = ${input.at}
      WHERE org_id = ${input.orgId} AND trigger_id = ${input.triggerId}`;
  }
  return inserted.length > 0;
});

/** The ones among these that a trigger has not dealt with yet. */
export const unfired = Effect.fn("SpaceTriggers.unfired")(function* <
  A extends { readonly fireKey: string },
>(orgId: AvalonOrgId, triggerId: string, some: ReadonlyArray<A>) {
  if (some.length === 0) return some;
  const sql = yield* SqlClient.SqlClient;
  const fired = yield* sql<{
    key: string;
  }>`SELECT fire_key AS "key" FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${triggerId}
      AND fire_key IN (SELECT value FROM json_each(${encodeKeys(some.map((one) => one.fireKey))}))`;
  const done = new Set(fired.map((one) => one.key));
  return some.filter((one) => !done.has(one.fireKey));
});

export const underHourlyCap = Effect.fn("SpaceTriggers.underHourlyCap")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const cap =
    trigger.action._tag === "agent_turn" ? MAX_AGENT_TURNS_PER_HOUR : MAX_NOTICES_PER_HOUR;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND status = 'ran'
      AND at >= ${now - HOUR_MS} AND at > ${trigger.startedAt}`;
  return (row?.n ?? 0) < cap;
});

/** Whether `more` agents may be woken now. One giving may name more than an hour holds, by itself. */
export const agentsUnderCap = Effect.fn("SpaceTriggers.agentsUnderCap")(function* (
  orgId: AvalonOrgId,
  trigger: DecodedTrigger,
  more: number,
  now: number,
) {
  if (more === 0) return true;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_engine_trigger_fires
    WHERE org_id = ${orgId} AND trigger_id = ${trigger.triggerId} AND event_id IS NOT NULL
      AND at >= ${now - HOUR_MS} AND at > ${trigger.startedAt}`;
  const n = row?.n ?? 0;
  return n === 0 || n + more <= MAX_AGENT_TURNS_PER_HOUR;
});
