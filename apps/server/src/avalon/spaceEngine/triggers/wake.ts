import { type AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { ownerLevel } from "../../people/AvalonAccess.ts";

/** How every wake a Space trigger queues begins its dedupe key. */
export const TRIGGER_WAKE = "space_trigger:";

type Turn = { readonly orgId: string; readonly agentId: string; readonly wakeupId: string };

/**
 * Whom a wake acts for, while its trigger is on and they are still in that chat: whoever gave the
 * agent something, else the owner who made the trigger.
 */
export const makerNow = Effect.fn("SpaceTriggers.makerNow")(function* (
  orgId: string,
  eventId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ maker: string; gave: 0 | 1 }>`SELECT p.person_id AS maker,
      json_extract(t.action_json, '$._tag') = 'tell_them' AS gave
    FROM avalon_engine_trigger_fires f
    JOIN avalon_engine_triggers t ON t.org_id = f.org_id AND t.trigger_id = f.trigger_id
    JOIN avalon_events e ON e.org_id = f.org_id AND e.event_id = f.event_id
    JOIN avalon_people p ON p.org_id = t.org_id AND p.removed_at IS NULL
      AND p.person_id = CASE json_extract(t.action_json, '$._tag')
        WHEN 'tell_them' THEN json_extract(e.json, '$.origin.personId') ELSE t.made_by END
    JOIN avalon_chat_members m ON m.org_id = t.org_id AND m.person_id = p.person_id
      AND m.principal_kind = 'person' AND m.left_at IS NULL
      AND m.chat_id = json_extract(e.json, '$.chatId')
    WHERE f.org_id = ${orgId} AND f.event_id = ${eventId} AND t.state = 'active' LIMIT 1`;
  if (row === undefined) return undefined;
  const maker = AvalonPersonId.make(row.maker);
  if (row.gave === 1) return maker;
  return (yield* ownerLevel(orgId as AvalonOrgId, maker)) ? maker : undefined;
});

/** Whether someone's giving the agent a record is among what woke this turn. */
export const wokenByGiving = Effect.fn("SpaceTriggers.wokenByGiving")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const woke = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}
      AND dedupe_key GLOB ${`${TRIGGER_WAKE}*`}`;
  // The tables below are there only once a Space has woken someone.
  if (woke.length === 0) return false;
  const given = yield* sql`SELECT 1 FROM avalon_engine_trigger_fires f
    JOIN avalon_engine_triggers t ON t.org_id = f.org_id AND t.trigger_id = f.trigger_id
    WHERE f.org_id = ${turn.orgId} AND f.event_id IN ${sql.in(woke.map((one) => one.eventId))}
      AND json_extract(t.action_json, '$._tag') = 'tell_them' LIMIT 1`;
  return given.length > 0;
});

/**
 * The one person whose own triggers, or what they gave it, alone woke this turn. It reads Spaces as
 * they do; nobody asked for anything in it, so what it wants to change waits for their tap.
 */
export const triggerMaker = Effect.fn("SpaceTriggers.triggerMaker")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const events = yield* sql<{ eventId: string; key: string | null }>`SELECT event_id AS "eventId",
      dedupe_key AS key FROM avalon_events
    WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId} AND wakeup_id = ${turn.wakeupId}`;
  if (events.length === 0 || events.some((one) => !one.key?.startsWith(TRIGGER_WAKE))) return null;
  const makers = new Set<AvalonPersonId | undefined>();
  for (const one of events) makers.add(yield* makerNow(turn.orgId, one.eventId));
  const [maker] = makers;
  return makers.size === 1 && maker !== undefined ? maker : null;
});
