import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { finance, meera, orgId, rhea } from "./files.testkit.ts";

const filesWakeup = "files-test-wakeup";

// Only the authenticated MCP caller is supplied; the lead and its audience come from stored rows.
export const seedFilesTurn = Effect.fn("test.seedFilesTurn")(function* (shared: boolean) {
  const sql = yield* SqlClient.SqlClient;
  const caller = {
    threadId: ThreadId.make("finance-thread"),
    providerSessionId: "test",
    providerInstanceId: ProviderInstanceId.make("scripted"),
  };
  const ownerChatId = "files-owner-chat";
  const chatId = shared ? "files-team-chat" : ownerChatId;
  const at = "2026-11-03T00:00:00Z";
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea}, ${at})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES (${ownerChatId}, ${orgId}, 'direct', ${`${rhea}:${finance}`}, ${shared ? 0 : 1}, ${at})`;
  if (shared) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${chatId}, ${orgId}, 'team_group', 1, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('private-owner-seat', ${orgId}, ${ownerChatId}, 'person', ${rhea}, 'owner', ${at})`;
  }
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('owner-seat', ${orgId}, ${chatId}, 'person', ${rhea}, 'owner', ${at})`;
  if (shared)
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('member-seat', ${orgId}, ${chatId}, 'person', ${meera}, 'member', ${at})`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('files-ask', ${orgId}, ${chatId}, 1, 'human', ${rhea},
      'owner-seat', 'owner', 'text', 'Read the brief.', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${orgId}, ${finance}, 'Finance', 'L3', 0, ${caller.threadId}, '{}', '[]', ${ownerChatId})`;
  yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, thread_id, model, started_at,
      status, event_ids, audience)
    VALUES (${orgId}, ${finance}, ${filesWakeup}, ${caller.threadId}, 'fixture', 1, 'running',
      '["files-event"]', ${shared ? "shared" : "owner_only"})`;
  yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state, wakeup_id)
    VALUES ('files-event', ${orgId}, ${finance}, 'chat.message', 'P0',
      json_object('chatId', ${chatId}, 'messageId', 'files-ask'), 1, 1, 'claimed', ${filesWakeup})`;
  return {
    scope: {
      thread: caller,
      environmentId: EnvironmentId.make("test"),
      issuedAt: 1,
      requestNamespace: "test",
      capabilities: new Set(),
      client: undefined,
    } satisfies McpInvocationScope,
    identity: Layer.mock(AvalonIdentity)({
      owner: { _tag: "person", orgId, personId: rhea },
      isAgentThread: (id) => id === caller.threadId,
      isLeadThread: (id) => id === caller.threadId,
      resolveAgent: () =>
        Effect.succeed({
          _tag: "agent",
          orgId,
          agentId: finance,
          ownerPersonId: rhea,
          threadId: caller.threadId,
          caller,
        }),
    }),
  };
});
