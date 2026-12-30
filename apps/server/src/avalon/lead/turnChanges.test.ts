import { assert, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { AVALON_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import { hasTurnChanges, turnChanges } from "./turnChanges.ts";

const layer = AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

it.effect("uses the same visible changes for reserving a reply and reading its last bubble", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orgId = AvalonOrgId.make("receipt-test");
    const wakeupId = AvalonWakeupId.make("tap-turn");
    const agentId = AvalonAgentId.make("finance");
    const at = "2026-11-26T00:00:00Z";
    yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
      VALUES (${orgId}, 'Receipt test', ${at})`;
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, access, created_at)
      VALUES (${orgId}, 'owner', 'owner', 'Owner', 'owner', ${at}),
             (${orgId}, 'mate', 'mate', 'Mate', 'member', ${at})`;
    yield* sql`INSERT INTO avalon_agents (org_id, agent_id, owner_person_id, display_name, role, created_at)
      VALUES (${orgId}, ${agentId}, 'owner', 'Finance', 'lead', ${at})`;
    yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, title, last_seq, created_at)
      VALUES (${orgId}, 'chat', 'team_group', 'Launch', 2, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (org_id, chat_id, member_id, principal_kind, agent_id, role, joined_at)
      VALUES (${orgId}, 'chat', 'member', 'agent', ${agentId}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_role,
        author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
        kind, body, mentions_json, status, created_at, source_wakeup_id, client_message_id, silent)
      VALUES (${orgId}, 'chat', 'first', 1, 'agent', 'member', ${agentId}, 'owner', 'member', 'thread',
          'text', 'First part', '[]', 'posted', ${at}, ${wakeupId}, 'send:reply:answer', 0),
        (${orgId}, 'chat', 'last', 2, 'agent', 'member', ${agentId}, 'owner', 'member', 'thread',
          'text', 'Last part', '[]', 'posted', ${at}, ${wakeupId}, 'send:reply:answer~b2', 1)`;
    yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind,
        owner_id, created_by_kind, origin_key, sensitive, created_at, updated_at)
      VALUES (${orgId}, 'doc', 'D-11', 'Launch checklist', 'person', 'owner', 'agent', 'doc', 1, 0, 0)`;
    yield* sql`INSERT INTO avalon_doc_changes (org_id, record_id, rev, at, actor_kind, actor_id,
        via, kind, fields_json, wakeup_id)
      VALUES (${orgId}, 'doc', 1, 0, 'agent', ${agentId}, 'lead', 'created', '[]', ${wakeupId})`;
    for (const [viewer, keys] of [
      [AVALON_OWNER_LEVEL, ["D-11"]],
      [viewerOfPeople([AvalonPersonId.make("mate")]), []],
    ] as const) {
      assert.strictEqual(yield* hasTurnChanges(viewer, orgId, wakeupId), keys.length > 0);
      assert.isFalse(yield* hasTurnChanges(viewer, orgId, AvalonWakeupId.make("question-turn")));
      assert.strictEqual((yield* turnChanges(viewer, orgId, ["first"])).size, 0);
      const receipts = yield* turnChanges(viewer, orgId, ["last"]);
      assert.deepStrictEqual(
        receipts.get("last")?.items.map((item) => item.key),
        [...keys],
      );
    }
    // Its own card about the doc says it already; the same card of another turn is about that one.
    yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_role,
        author_agent_id, author_owner_person_id, author_member_id, author_thread_id,
        kind, body, mentions_json, status, created_at, source_wakeup_id)
      VALUES (${orgId}, 'chat', 'card', 3, 'agent', 'member', ${agentId}, 'owner', 'member', 'thread',
          'text', '', '[]', 'posted', ${at}, 'later-turn')`;
    yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
        revision, state_json, awaiting_json, updated_at)
      VALUES ('w', ${orgId}, 'chat', 'card', 'native', 'choice', 1,
        '{"draftDoc":{"recordId":"doc","key":"D-11","version":1}}', '[]', ${at})`;
    yield* sql`UPDATE avalon_messages SET widget_id = 'w' WHERE message_id = 'card'`;
    const count = Effect.map(
      turnChanges(AVALON_OWNER_LEVEL, orgId, ["last"]),
      (all) => all.get("last")?.count,
    );
    assert.strictEqual(yield* count, 1);
    yield* sql`UPDATE avalon_messages SET source_wakeup_id = ${wakeupId} WHERE message_id = 'card'`;
    assert.strictEqual(yield* count, 0);
    yield* sql`UPDATE avalon_widgets SET state_json = '{"documents":[{"key":"D-11"}]}'`;
    assert.strictEqual(yield* count, 0);
    yield* sql`UPDATE avalon_widgets SET state_json = '{"workKey":"D-12"}'`;
    assert.strictEqual(yield* count, 1);
  }).pipe(Effect.provide(layer)),
);
