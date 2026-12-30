import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { holdsSql } from "../people/handoverRows.ts";
import { turnThreadSql } from "../lead/turnThread.ts";

export const ruleSetter = Effect.fn("AvalonMailRules.setter")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ owner: number; name: string }>`SELECT
      ${sql.literal(isOwnerLevelSql("p"))} AS owner, p.display_name AS name FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL`;
  return row === undefined ? undefined : { name: row.name, owner: row.owner === 1 };
});

/** A rule's maker on the team, and whether they read its company mailbox now (`holdsSql`). */
export const ruleMaker = Effect.fn("AvalonMailRules.maker")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ owner: number; reads: number; name: string }>`SELECT
      ${sql.literal(isOwnerLevelSql("p"))} AS owner, p.display_name AS name,
      ${sql.literal(holdsSql("p.org_id", "p.person_id", "mailbox", "o.scope"))} AS reads
    FROM avalon_people p, (SELECT ${connectionId} AS scope) o
    WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL`;
  return row === undefined
    ? undefined
    : { name: row.name, owner: row.owner === 1, reads: row.reads === 1 };
});

export const companyRuleMailboxReady = (sql: SqlClient.SqlClient) =>
  sql`c.person_id IS NULL AND c.kind = 'builtin' AND c.preset IN ${sql.in(MAIL_PRESETS)}
    AND c.removed_at IS NULL AND c.paused_at IS NULL AND c.state = 'active'`;

export const companyRuleMailbox = Effect.fn("AvalonMailRules.companyMailbox")(function* (
  orgId: AvalonOrgId,
  connectionId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ label: string; account: string | null }>`SELECT c.label,
      c.account_label AS account FROM avalon_connections c WHERE c.org_id = ${orgId}
      AND c.connection_id = ${connectionId} AND ${companyRuleMailboxReady(sql)}`;
  return row;
});

export const directRuleLead = Effect.fn("AvalonMailRules.directLead")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{
    name: string;
    ownerPersonId: AvalonPersonId;
    threadId: string;
  }>`
    SELECT l.name, a.owner_person_id AS "ownerPersonId",
      ${turnThreadSql(sql, "l", sql`${chatId}`)} AS "threadId"
    FROM avalon_agents a
    JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    JOIN avalon_chats c ON c.org_id = a.org_id AND c.chat_id = ${chatId}
    JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
    WHERE a.org_id = ${orgId} AND a.agent_id = ${agentId}
      AND a.role = 'lead' AND a.retired_at IS NULL
      AND c.kind = 'direct' AND c.direct_key = ${directKey(personId, agentId)}
      AND c.task_record_id IS NULL
      AND c.archived_at IS NULL AND m.person_id = ${personId} AND m.left_at IS NULL
      AND EXISTS (SELECT 1 FROM avalon_chat_members recipient
        WHERE recipient.org_id = c.org_id AND recipient.chat_id = c.chat_id
          AND recipient.agent_id = ${agentId} AND recipient.left_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM avalon_chat_members other
        WHERE other.org_id = c.org_id AND other.chat_id = c.chat_id AND other.left_at IS NULL
        AND ((other.person_id IS NOT NULL AND other.person_id != ${personId})
          OR (other.agent_id IS NOT NULL AND other.agent_id != ${agentId})))`;
  // A teammate's own direct chat reads as shared (`chatShared`): only these two in it is the test.
  return lead;
});
