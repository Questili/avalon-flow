import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import type * as Statement from "effect/sql/Statement";
import { holdsSql } from "../people/handoverRows.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import * as SqlClient from "effect/sql/SqlClient";

const prefix = "personal-deferral:";
const key = (itemId: string, kind: "schedule" | "deferral", sourceEvent: string) =>
  `personal-${kind}:${itemId}:${sourceEvent}`;

export const privateDirectChatSql = (
  sql: SqlClient.SqlClient,
  org: Statement.Fragment,
  chat: Statement.Fragment,
  person: Statement.Fragment,
  agent: Statement.Fragment,
) => sql`EXISTS (SELECT 1 FROM avalon_chats direct
    JOIN avalon_chat_members m ON m.org_id = direct.org_id AND m.chat_id = direct.chat_id
      AND m.principal_kind = 'person' AND m.left_at IS NULL AND m.person_id = ${person}
    JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.person_id AND p.removed_at IS NULL
    WHERE direct.org_id = ${org} AND direct.chat_id = ${chat} AND direct.kind = 'direct'
      AND direct.archived_at IS NULL AND direct.direct_key = ${person} || ':' || ${agent}
      AND NOT EXISTS (SELECT 1 FROM avalon_chat_members x WHERE x.org_id = direct.org_id
        AND x.chat_id = direct.chat_id AND x.left_at IS NULL AND
        ((x.principal_kind = 'person' AND x.person_id IS NOT ${person})
          OR (x.principal_kind = 'agent' AND x.agent_id IS NOT ${agent}))))`;

export const privateDirectChat = Effect.fn("AvalonScheduled.privateDirectChat")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  chatId: string,
  personId: string,
  agentId: string,
) {
  const [row] = yield* sql<{ allowed: number }>`SELECT ${privateDirectChatSql(
    sql,
    sql`${orgId}`,
    sql`${chatId}`,
    sql`${personId}`,
    sql`${agentId}`,
  )} AS allowed`;
  return row?.allowed === 1;
});

type Turn = { readonly orgId: AvalonOrgId; readonly wakeupId: string };

// The claimed event can be requeued; bind to its ID, not its current wake-up.
export const recordPersonalSetup = (
  sql: SqlClient.SqlClient,
  turn: Turn,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string,
  personId: string,
) =>
  sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
    VALUES (${turn.orgId}, ${turn.wakeupId}, ${key(itemId, kind, sourceEvent)}, ${personId})
    ON CONFLICT DO NOTHING RETURNING 1`;

export const dropPersonalReminderSetup = (sql: SqlClient.SqlClient, turn: Turn, itemId: string) =>
  sql`DELETE FROM avalon_lead_tool_calls WHERE org_id = ${turn.orgId}
    AND wakeup_id = ${turn.wakeupId} AND substr(call_key, 1, ${prefix.length + itemId.length + 1}) = ${`${prefix}${itemId}:`}`;

export const LOST_SETUP =
  "This item lost its setup record, so it will not run. Delete it and set it again.";

const binding = (
  sql: SqlClient.SqlClient,
  org: Statement.Fragment,
  item: Statement.Fragment,
  kind: "schedule" | "deferral",
  source: Statement.Fragment,
) => sql`SELECT request_hash FROM avalon_lead_tool_calls WHERE org_id = ${org}
  AND call_key = ${`personal-${kind}:`} || ${item} || ':' || ${source}
  ORDER BY wakeup_id LIMIT 1`;

export const personalSetter = Effect.fn("AvalonScheduled.personalSetter")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  itemId: string,
  kind: "schedule" | "deferral",
  sourceEvent: string | undefined,
) {
  const [row] = yield* sql<{ personId: string | null }>`SELECT
    (${binding(sql, sql`${orgId}`, sql`${itemId}`, kind, sql`${sourceEvent ?? null}`)}) AS "personId"`;
  return row?.personId ?? undefined;
});

export const checkInSource = (orgId: string) => `${STORED_ID.settings}check-ins:${orgId}`;

const liveOwnerSetter = (
  sql: SqlClient.SqlClient,
  org: Statement.Fragment,
  setter: Statement.Fragment,
  source?: Statement.Fragment,
) =>
  sql`EXISTS (SELECT 1 FROM avalon_people p WHERE p.org_id = ${org} AND p.person_id = ${setter}
    AND p.removed_at IS NULL AND ${
      source === undefined
        ? sql.literal(isOwnerLevelSql("p"))
        : sql`CASE WHEN ${source} = ${`${STORED_ID.settings}check-ins:`} || p.org_id
      THEN ${sql.literal(holdsSql("p.org_id", "p.person_id", "agents"))}
      ELSE ${sql.literal(isOwnerLevelSql("p"))} END`
    })`;

/** Schedule `s` is a teammate's own: their setup record names its setter. */
export const teammateScheduleSql = (sql: SqlClient.SqlClient) =>
  sql`COALESCE((${binding(sql, sql`s.org_id`, sql`s.schedule_id`, "schedule", sql`s.source_event`)}) = s.said_by, 0)`;

export const nativeSetupMissing = (sql: SqlClient.SqlClient) => {
  const person = sql`(${binding(sql, sql`s.org_id`, sql`s.schedule_id`, "schedule", sql`s.source_event`)})`;
  return sql`NOT COALESCE(${person} = s.said_by, ${liveOwnerSetter(sql, sql`s.org_id`, sql`s.said_by`, sql`s.source_event`)})`;
};

export const ownerRoutineSetter = Effect.fn("AvalonScheduled.ownerRoutineSetter")(function* (
  sql: SqlClient.SqlClient,
  orgId: string,
  personId: string,
  source?: string,
) {
  const [row] = yield* sql<{ allowed: number }>`SELECT
    ${liveOwnerSetter(sql, sql`${orgId}`, sql`${personId}`, source === undefined ? undefined : sql`${source}`)} AS allowed`;
  return row?.allowed === 1;
});

export const nativeLane = Effect.fn("AvalonScheduled.nativeLane")(function* (
  sql: SqlClient.SqlClient,
  row: {
    readonly orgId: string;
    readonly scheduleId: string;
    readonly saidBy: string;
    readonly sourceEvent: string;
    readonly chatId: string;
    readonly agentId: string;
    readonly audience: string;
  },
) {
  const person = yield* personalSetter(sql, row.orgId, row.scheduleId, "schedule", row.sourceEvent);
  if (person === undefined)
    return (yield* ownerRoutineSetter(sql, row.orgId, row.saidBy, row.sourceEvent))
      ? "owner"
      : "missing";
  if (person !== row.saidBy) return "missing";
  return row.audience === "owner_only" &&
    (yield* privateDirectChat(sql, row.orgId, row.chatId, person, row.agentId))
    ? "personal"
    : "closed";
});

export const reminderSetupMissing = (sql: SqlClient.SqlClient) => {
  const source = sql`CASE WHEN json_valid(d.snapshot_json)
    THEN json_extract(d.snapshot_json, '$.source.sourceEvent') END`;
  return sql`COALESCE(d.on_due = 'remind' AND ${source} IS NOT NULL
    AND (c.kind = 'direct' OR c.kind IS NULL)
    AND NOT COALESCE((${binding(sql, sql`m.org_id`, sql`m.item_id`, "deferral", source)}) = m.owner_person_id,
      ${liveOwnerSetter(sql, sql`m.org_id`, sql`m.owner_person_id`)}), 0)`;
};
