import {
  AvalonAgentId,
  AvalonChatId,
  AvalonPersonId,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonLeadDomain } from "@t3tools/contracts/avalonLead";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export const ENGINEERING_DOMAIN: AvalonLeadDomain = "engineering";
export const CHIEF_OF_STAFF_DOMAIN: AvalonLeadDomain = "chief-of-staff";

export interface LiveLead {
  readonly agentId: AvalonAgentId;
  readonly name: string;
  readonly domain: string;
  readonly level: string;
  readonly ownerPersonId: AvalonPersonId;
  readonly ownerChatId: AvalonChatId;
  readonly model: string;
}

/**
 * The live lead that work in `orgId` belongs to: `agentId` while it is live, else the chat's
 * first-joined lead (as the floor picks it), else the first lead created in `prefer`'s domain,
 * else the first lead created.
 */
export const liveLead = Effect.fn("AvalonOrgLeads.liveLead")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  options: {
    readonly agentId?: string | undefined;
    readonly chatId?: string | null | undefined;
    readonly prefer: AvalonLeadDomain;
  },
) {
  const chatId = options.chatId ?? null;
  const agentId = options.agentId ?? null;
  const [row] = yield* sql<{
    agentId: string;
    name: string;
    domain: string;
    level: string;
    ownerPersonId: string;
    ownerChatId: string;
    model: string;
  }>`SELECT l.agent_id AS "agentId", l.name, l.domain, l.level,
      a.owner_person_id AS "ownerPersonId", l.owner_chat_id AS "ownerChatId", l.models_json AS model
    FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      AND a.role = 'lead' AND a.retired_at IS NULL
    LEFT JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = ${chatId}
    LEFT JOIN avalon_chat_members m ON m.org_id = l.org_id AND m.chat_id = ${chatId}
      AND m.principal_kind = 'agent' AND m.agent_id = l.agent_id AND m.left_at IS NULL
    WHERE l.org_id = ${orgId}
    ORDER BY CASE WHEN l.agent_id = ${agentId} THEN 0 ELSE 1 END,
      CASE WHEN m.member_id IS NULL THEN 1 ELSE 0 END,
      CASE WHEN m.member_id IS NOT NULL AND a.agent_id = c.lead_agent_id THEN 0 ELSE 1 END,
      m.joined_at, m.rowid,
      CASE WHEN l.domain = ${options.prefer} THEN 0 ELSE 1 END, a.created_at, l.agent_id
    LIMIT 1`;
  return row === undefined
    ? undefined
    : ({
        ...row,
        agentId: AvalonAgentId.make(row.agentId),
        ownerPersonId: AvalonPersonId.make(row.ownerPersonId),
        ownerChatId: AvalonChatId.make(row.ownerChatId),
      } satisfies LiveLead);
});
