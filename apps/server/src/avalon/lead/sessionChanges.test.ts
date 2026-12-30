import { expect, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonConnectionsToolkit } from "../connections/mcp.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { AvalonChatToolkit } from "../mcp/AvalonChatToolkit.ts";
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { AvalonWebPageToolkit } from "./mcp/webPageTool.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import { AvalonCompanyToolkit } from "./mcp/companyTools.ts";
import { AvalonLeadToolkit } from "./mcp/tools.ts";
import { Memory } from "../memory/Memory.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { decodeHead, memory } from "./LeadPrompt.testkit.ts";
import { readCursor, sessionChanges } from "./sessionChanges.ts";

const orgId = AvalonOrgId.make("tidewater");
const agentId = AvalonAgentId.make("finance");
const chatId = AvalonChatId.make("owner-chat");
const wakeupId = AvalonWakeupId.make("owner-turn");
const now = Date.UTC(2026, 10, 26, 14, 5);
const layer = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  withFixtureClock(now),
);
const from = {
  changeSeq: 0,
  spaceSeq: 0,
  at: now - 3_600_000,
  memoryHead: null,
  chatSeq: 0,
  chatId,
  chatChangeSeq: 0,
  chatVersions: [],
};
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
    VALUES (${orgId}, 'Tidewater Freight', '2026-11-26')`;
  yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
    VALUES (${orgId}, 'rhea', 'rhea', 'Rhea', 'owner', '2026-11-26'),
      (${orgId}, 'meera', 'meera', 'Meera', 'co_owner', '2026-11-26'),
      (${orgId}, 'zoya', 'zoya', 'Zoya', 'member', '2026-11-26'),
      (${orgId}, 'arjun', 'arjun', 'Arjun', 'member', '2026-11-26')`;
  yield* sql`INSERT INTO avalon_agents (org_id, agent_id, owner_person_id, display_name, role, created_at)
    VALUES (${orgId}, ${agentId}, 'rhea', 'Finance', 'lead', '2026-11-26')`;
  yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, title, last_seq, created_at)
    VALUES (${orgId}, ${chatId}, 'team_group', 'Owner room', 9, '2026-11-26'),
      (${orgId}, 'team', 'team_group', 'Team room', 0, '2026-11-26')`;
  yield* sql`INSERT INTO avalon_leads
    (org_id, agent_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES (${orgId}, ${agentId}, 'Finance', ${now}, '{}', '[]', ${chatId})`;
  return sql;
});
const doc = Effect.fn("Test.doc")(function* (key: string, title: string, sensitive = false) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
      created_by_kind, origin_key, sensitive, created_at, updated_at)
    VALUES (${orgId}, ${key}, ${key}, ${title}, 'person', 'rhea', 'person', ${key},
      ${Number(sensitive)}, ${from.at}, ${now})`;
});
const change = Effect.fn("Test.change")(function* (
  key: string,
  options: { agent?: boolean; wake?: string; codingKey?: string } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_doc_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
      kind, fields_json, wakeup_id, coding_agent_key)
    VALUES (${orgId}, ${key}, 2, ${now}, ${options.agent ? "agent" : "person"},
      ${options.agent ? agentId : "meera"}, 'owner', 'updated',
      '[{"field":"version","from":"3","to":"4"}]', ${options.wake ?? null},
      ${options.codingKey ?? null})`;
});
const input = {
  orgId,
  agentId,
  chatId,
  sessionWakeupIds: [wakeupId],
  from,
  now,
  zone: "UTC",
};
const unchangedMemory = memory;
const changes = Effect.fn("Test.changes")(function* () {
  const to = yield* readCursor(orgId, chatId, null, agentId);
  return yield* sessionChanges({ ...input, to }).pipe(Effect.provide(unchangedMemory));
});

it.effect(
  "lists doc edits and notes, keeps back private and outside words, and skips its own",
  () =>
    Effect.gen(function* () {
      const sql = yield* setup;
      yield* doc("DOC-1", "Harborview terms");
      yield* doc("DOC-2", "secret-title", true);
      yield* doc("DOC-3", "outside-title");
      yield* change("DOC-1");
      yield* change("DOC-2");
      yield* change("DOC-3", { codingKey: "key" });
      yield* change("DOC-1", { agent: true, wake: wakeupId });
      yield* sql`INSERT INTO avalon_doc_comments (org_id, comment_id, record_id, seq, author_kind,
        author_id, body, request_hash, created_at)
      VALUES (${orgId}, 'c1', 'DOC-1', 1, 'person', 'zoya', 'comment-secret', 'h', ${now})`;
      expect((yield* changes()).lines).toEqual([
        'DOC-1 "Harborview terms" (Docs): edited, version 3 → 4 by Meera (co-owner), 14:05',
        "DOC-2 (Docs): changed by Meera (co-owner), 14:05; a sensitive entry, not shown here",
        "DOC-3 (Docs): changed from outside content (a coding agent), 14:05; its words aren't shown here",
        "DOC-1: note added by Zoya, 14:05",
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect("lists a memory item another commit edited and skips the session's own", () =>
  Effect.gen(function* () {
    yield* setup;
    const before = "a".repeat(40);
    const after = "b".repeat(40);
    const item = "claims/harborview-terms.md";
    const own = "claims/another-note.md";
    const outside = "claims/outside-note.md";
    function head(path: string, title: string) {
      return decodeHead({
        orgId,
        id: path.split("/")[1]?.replace(".md", ""),
        path,
        title,
        kind: "claim",
        status: "open",
        owner: "finance",
        recorded_at: "2026-11-26T14:05:00Z",
        valid_from: "2026-11-26T14:05:00Z",
        source: "https://example.invalid",
        trust: "owner",
        said_by: "rhea",
        links: [],
        sensitive: false,
        due: null,
        invalid_at: null,
        superseded_by: null,
        review_by: null,
      });
    }
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, ended_at, status, event_ids)
      VALUES (${orgId}, ${agentId}, 'memory-team-turn', 'test', ${now - 1}, ${now}, 'completed', '[]')`;
    yield* sql`INSERT INTO avalon_events (org_id, agent_id, event_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
      VALUES (${orgId}, ${agentId}, 'memory-ask', 'chat.message', 'P0', '{"chatId":"team"}',
        ${now - 1}, ${now - 1}, 'done', 'memory-team-turn')`;
    const stub = yield* Effect.provide(Memory, memory);
    const result = yield* sessionChanges({
      ...input,
      from: { ...from, memoryHead: before },
      to: { ...(yield* readCursor(orgId, chatId, null, agentId)), memoryHead: after },
    }).pipe(
      Effect.provideService(Memory, {
        ...stub,
        changedItems: (_org, _from, _to, options) =>
          Effect.sync(() => {
            expect(options.excludeSubjects).toContain(`avalon(${agentId}): wake-up ${wakeupId}`);
            return {
              items: [
                {
                  path: item,
                  at: now,
                  subject: `avalon(${agentId}): wake-up memory-team-turn`,
                  coding: false,
                  head: head(item, "Harborview renewal terms"),
                },
                {
                  path: outside,
                  at: now,
                  subject: "avalon: owner edits item",
                  coding: true,
                  head: head(outside, "external-memory-title"),
                },
                { path: own, at: now, subject: "avalon: owner edits item", coding: false },
              ],
              overflow: 0,
            };
          }),
      }),
    );
    expect(result.lines).toEqual([
      'memory "Harborview renewal terms" (claims/harborview-terms.md): edited by you, in Team room, 14:05',
      "outside-note (Memory): changed from outside content (a coding agent), 14:05; its words aren't shown here",
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses the Team room before reading any change source", () =>
  Effect.gen(function* () {
    const sql = yield* setup;
    const to = yield* readCursor(orgId, chatId, null, agentId);
    yield* sql`DROP TABLE avalon_doc_changes`;
    const error = yield* sessionChanges({ ...input, chatId: "team", to }).pipe(
      Effect.provide(unchangedMemory),
      Effect.flip,
    );
    expect(error).toMatchObject({ _tag: "SessionChangesNotOwnerChat" });
  }).pipe(Effect.provide(layer)),
);

it.effect("counts edits and withdrawals by chat without selecting any message text", () =>
  Effect.gen(function* () {
    const sql = yield* setup;
    yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, principal_kind, agent_id, role, joined_at)
      VALUES (${orgId}, 'team', 'finance-team', 'agent', ${agentId}, 'member', '2026-11-26')`;
    yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_role,
        kind, body, mentions_json, status, created_at)
      VALUES (${orgId}, 'team', 'edit', 1, 'system', 'member', 'text', 'rate-secret', '[]', 'posted', '2026-11-25'),
        (${orgId}, 'team', 'withdraw', 2, 'system', 'member', 'text', 'withdraw-secret', '[]', 'posted', '2026-11-25'),
        (${orgId}, 'team', 'deleted', 3, 'system', 'member', 'text', 'deleted-secret', '[]', 'posted', '2026-11-25')`;
    yield* sql`UPDATE avalon_chats SET last_seq = 3 WHERE org_id = ${orgId} AND chat_id = 'team'`;
    const before = yield* readCursor(orgId, chatId, null, agentId);
    yield* sql`UPDATE avalon_messages SET edited_at = '2026-11-26T14:05:00.000Z'
      WHERE message_id = 'edit'`;
    yield* sql`UPDATE avalon_messages SET withdrawn_json = '{"at":"2026-11-26T14:05:00.000Z"}'
      WHERE message_id = 'withdraw'`;
    yield* sql`UPDATE avalon_messages SET status = 'deleted', body = '', deleted_at = '2026-11-26T14:06:00.000Z'
      WHERE message_id = 'deleted'`;
    const to = yield* readCursor(orgId, chatId, null, agentId);
    expect(
      (yield* sessionChanges({ ...input, from: before, to }).pipe(Effect.provide(unchangedMemory)))
        .lines,
    ).toEqual(["Team room: 3 messages edited or withdrawn"]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "every tool registered for the owner seat has a change source or an explicit exception",
  () =>
    Effect.sync(() => {
      const coverage: Readonly<Record<string, string | { readonly uncovered: string }>> = {
        pulse_read: "pulse facts",
        people_read: "ends carry: standing",
        avalon_leads: "ends carry: standing/lead",
        avalon_computer: {
          uncovered: "live state, excepted in the note's words (step 3)",
        },
        avalon_why_read: {
          uncovered: "reasons recorded at the time, read fresh each call",
        },
        docs_search: "doc changes",
        doc_read: "doc changes",
        doc_history: "doc changes",
        memory_read: "memory commit history and index",
        memory_search: "memory commit history and index",
        avalon_chat_read: "chat message change sequences",
        avalon_chat_search: "ends carry: chat search",
        avalon_recipes: "ends carry: recipes",
        avalon_connection_tools: {
          uncovered: "live state, excepted in the note's words (step 3)",
        },
        avalon_github_read: "outside read",
        web_page: "outside read",
        avalon_connection_call: "outside read",
        bill_cut: "confined bills turn, never the owner carry seat",
        bill_read: "confined bills turn, never the owner carry seat",
        bills_list: "outside read",
        people_update: "write-only",
        away_set: "write-only",
        agent_update: "write-only",
        avalon_hand_off: "write-only",
        avalon_take_private: "write-only",
        avalon_relay: "write-only",
        handover: {
          uncovered: "who holds what is read fresh on each call; giving or taking back is a card",
        },
        avalon_ask: "write-only",
        avalon_chart: "write-only",
        avalon_visual: "write-only",
        avalon_send: "write-only",
        avalon_skip: "write-only",
        avalon_react: "write-only",
        message_withdraw: "write-only",
        message_replace: "write-only",
        memory_write: "write-only",
        memory_label: "write-only",
        avalon_defer: "write-only",
        avalon_schedule: "write-only",
        avalon_schedule_control: {
          uncovered: "Each change looks up live schedules in the asker’s own chat.",
        },
        mail_rule: "write-only",
        avalon_cancel: "write-only",
        avalon_journal: "write-only",
        avalon_github_review_ask: "write-only",
        avalon_github_watch: "write-only",
        avalon_github_link: "write-only",
        avalon_github_comment: "write-only",
        doc_create: "write-only",
        doc_edit: "write-only",
        doc_rewrite: "write-only",
        doc_move: "write-only",
        doc_link: "write-only",
        doc_restore: "write-only",
        bills_add: "write-only",
        bill_set: "write-only",
        bill_recut: "write-only",
        avalon_document: "write-only",
        avalon_recipe_undo: "write-only",
        pulse_handle: "write-only",
        pulse_nudge: "write-only",
        avalon_chat_post: "write-only",
        avalon_widget_upsert: "write-only",
        avalon_connection_offer: "write-only",
        avalon_connection_note: "write-only",
        avalon_connection_key: "write-only",
        avalon_github_review: "outside read",
        avalon_github_diff: "outside read",
        company_profile: "ends carry: standing",
        space_map: { uncovered: "the map is read fresh each call" },
        space_find: "Space changes and notes",
        space_guide: { uncovered: "the page never changes within a session" },
        space_draft: "write-only",
        space_check: "write-only",
        space_publish_ask: "write-only",
        space_manage_ask: "write-only",
        space_do: "write-only",
        space_import: "write-only",
        space_trigger: "write-only",
      };
      const registered = [
        AvalonLeadToolkit,
        AvalonCompanyToolkit,
        AvalonDocsToolkit,
        AvalonBillToolkit,
        AvalonDocumentToolkit,
        AvalonPulseToolkit,
        AvalonWebPageToolkit,
        AvalonChatToolkit,
        AvalonConnectionsToolkit,
      ].flatMap((toolkit) => Object.keys(toolkit.tools));
      expect(registered.filter((name) => !Object.hasOwn(coverage, name))).toEqual([]);
      for (const [tool, source] of Object.entries(coverage)) {
        if (typeof source !== "string")
          process.stdout.write(`Not covered: ${tool}: ${source.uncovered}\n`);
      }
    }),
);
