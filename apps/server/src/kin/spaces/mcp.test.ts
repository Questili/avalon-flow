// Loaded first: the chat and trigger modules import each other.
import "../chat/KinChatService.ts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  KinAgentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  KinSpaceId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import * as KinEventQueue from "../lead/KinEventQueue.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { KinLevelGate } from "../lead/LevelGate.ts";
import { sharedToolAllowed } from "../lead/SharedTools.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Deals from "../work/deals.ts";
import * as KinRecords from "../work/KinRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as RecordReads from "../work/recordReads.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import * as SpaceTools from "./mcp.ts";

// Invented company, people, prospects and deals only.
const orgId = KinOrgId.make("org");
const rhea = KinPersonId.make("rhea");
const zoya = KinPersonId.make("zoya");
const dev = KinPersonId.make("dev");
const lead = KinAgentId.make("chief");
const at = "2026-12-01T00:00:00.000Z";
const owner = { _tag: "person" as const, orgId, personId: rhea };
const turn = { orgId, agentId: lead, wakeupId: "wake" };
const space = KinSpaceId.make("prospects");
const isChatError = Schema.is(KinChatError);

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("lead-thread"),
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
};
const identity = Layer.mock(KinIdentity)({
  owner,
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: lead,
      ownerPersonId: rhea,
      threadId: ThreadId.make("lead-thread"),
    }),
});
const gate = Layer.mock(KinLevelGate)({
  ask: () => Effect.fail(new KinChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = Layer.mergeAll(KinRecords.layer, identity, gate).pipe(
  Layer.provideMerge(KinEventQueue.layer),
  Layer.provideMerge(KinPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ KIN_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "kin-space-tools-" })),
  Layer.provideMerge(NodeServices.layer),
);

/**
 * Rhea owns; Zoya sells with Clients on; Dev has no places. Chief of staff's turn answers one
 * person's message in their own direct chat with it, Rhea's until a case moves it. Rhea looks
 * after a private deal; Zoya one of her own.
 */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      (${dev}, ${orgId}, 'dev', 'Dev', ${at}, 'member')`;
  yield* sql`UPDATE kin_people SET sees_clients = 1 WHERE person_id = ${zoya}`;
  yield* sql`UPDATE kin_people SET sees_clients = 0, sees_docs = 0 WHERE person_id = ${dev}`;
  yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at)
    VALUES (${lead}, ${orgId}, 'Chief of staff', 'lead', ${rhea}, ${at}, NULL)`;
  yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('own-chat', ${orgId}, 'direct', ${directKey(rhea, lead)}, 1, ${at})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('own-chat-person', ${orgId}, 'own-chat', 'person', ${rhea}, 'owner', ${at})`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('own-chat-lead', ${orgId}, 'own-chat', 'agent', ${lead}, 'member', ${at})`;
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Chief of staff', 'general', 0, 'lead-thread', '{}', '[]', 'own-chat')`;
  yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('ask', ${orgId}, 'own-chat', 1, 'human', ${rhea}, 'own-chat-person', 'owner',
      'text', 'Show my pipeline as a table.', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
      event_ids, audience)
    VALUES ('wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running', '["ask-event"]', 'owner_only')`;
  const event = {
    _tag: "chat.message",
    orgId,
    agentId: lead,
    eventId: "ask-event",
    receivedAt: at,
    dedupeKey: null,
    provenance: { _tag: "human", personId: rhea, memberId: "own-chat-person" },
    chatId: "own-chat",
    messageId: "ask",
  };
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state, wakeup_id)
    VALUES ('ask-event', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(event)}, 0, 0,
      'claimed', 'wake')`;
  const party = (yield* Clients.createParty([owner], {
    orgId,
    name: "Invented Kestrel Yoga",
    clientRequestId: "kestrel",
    prospect: true,
  })).key;
  const deal = (title: string, minor: number, by: KinPersonId, sensitive = false) =>
    Deals.create([owner], {
      orgId,
      party,
      title,
      clientRequestId: title,
      value: { minor, currency: "EUR" },
      owner: { _tag: "person", personId: by },
      ...(sensitive ? { sensitive: true } : {}),
    });
  yield* deal("Invented stealth merger", 900_000, rhea, true);
  yield* deal("Invented studio site", 100_000, zoya);
});

/** The same turn, now answering `person` in their own direct chat with Chief of staff. */
const ownChatOf = (person: KinPersonId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE kin_chats SET direct_key = ${directKey(person, lead)} WHERE chat_id = 'own-chat'`;
    yield* sql`UPDATE kin_chat_members SET person_id = ${person}, role = 'member'
      WHERE member_id = 'own-chat-person'`;
    yield* sql`UPDATE kin_messages SET author_person_id = ${person}, author_role = 'member'
      WHERE message_id = 'ask'`;
    yield* sql`UPDATE kin_events SET json = json_set(json, '$.provenance.personId', ${person})
      WHERE event_id = 'ask-event'`;
    yield* recordAudience(turn, yield* turnAudience(turn));
  });

const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (isChatError(error) ? error.reason : String(error))),
  );

it.effect(
  "the space tools act only for the one person in their own direct chat, never in a chat others read",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Rhea's own chat: her layout, her catalogue.
      const mine = yield* SpaceTools.read(scope, { space });
      assert.strictEqual(mine.rev, 0);
      assert.isTrue(yield* sharedToolAllowed(turn, "space_read", {}));

      // Dev joins her chat and the turn is read by two: nothing of hers reaches it, and nothing
      // of hers changes from it.
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-dev', ${orgId}, 'own-chat', 'person', ${dev}, 'member', ${at})`;
      yield* sql`UPDATE kin_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = 'own-chat'`;
      yield* recordAudience(turn, yield* turnAudience(turn));
      for (const tool of ["space_read", "space_shape", "space_catalogue"])
        assert.isFalse(yield* sharedToolAllowed(turn, tool, { space }), tool);
      assert.strictEqual(
        yield* refused(SpaceTools.read(scope, { space, behind: "open-value" })),
        "not_allowed",
      );
      assert.strictEqual(yield* refused(SpaceTools.catalogue(scope, {})), "not_allowed");
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Not hers to rename" }] }),
        ),
        "not_allowed",
      );
      const [{ shapes } = { shapes: -1 }] = yield* sql<{ shapes: number }>`SELECT COUNT(*) AS shapes
        FROM kin_space_shapes`;
      assert.strictEqual(shapes, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect("a removed person's own turn reads and changes nothing of the space", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    yield* ownChatOf(zoya);
    assert.strictEqual((yield* SpaceTools.read(scope, { space })).rev, 0);
    // What removing her stores: her places reset and the moment she left.
    yield* sql`UPDATE kin_people SET removed_at = 1, sees_clients = 1 WHERE person_id = ${zoya}`;
    assert.strictEqual(yield* refused(SpaceTools.read(scope, { space })), "not_allowed");
    assert.strictEqual(yield* refused(SpaceTools.catalogue(scope, {})), "not_allowed");
    assert.strictEqual(
      yield* refused(SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Gone" }] })),
      "not_allowed",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a read or change whose page counted a private deal marks the turn", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    assert.isFalse(yield* turnSensitive(orgId, "wake"));
    yield* SpaceTools.read(scope, { space });
    assert.isTrue(yield* turnSensitive(orgId, "wake"));
    yield* sql`DELETE FROM kin_wakeup_sensitive_reads`;
    const changed = yield* SpaceTools.shape(scope, {
      space,
      ops: [{ op: "name", name: "Prospects and deals" }],
    });
    assert.isTrue(changed.ok);
    assert.isTrue(yield* turnSensitive(orgId, "wake"));
    // Zoya's page counts no private deal: her turn stays unmarked.
    yield* sql`DELETE FROM kin_wakeup_sensitive_reads`;
    yield* ownChatOf(zoya);
    yield* SpaceTools.read(scope, { space });
    assert.isFalse(yield* turnSensitive(orgId, "wake"));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a member reads a teammate's deal without its value or its value's changes: by key, in a list, in the client's history",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const party = (yield* Clients.parties([owner], { orgId })).parties[0]!.key;
      const theirs = yield* Deals.create([owner], {
        orgId,
        party,
        title: "Invented open retreat",
        clientRequestId: "retreat",
        value: { minor: 300_000, currency: "EUR" },
      });
      // Its value changes after it was made: neither value reaches her, nor does the change.
      yield* Deals.update([owner], {
        orgId,
        key: theirs.deal.key,
        rev: theirs.deal.rev,
        value: { minor: 555_500, currency: "EUR" },
      });
      yield* ownChatOf(zoya);
      const sheet = yield* RecordReads.get(scope, { key: theirs.deal.key });
      assert.strictEqual(sheet.title, "Invented open retreat");
      for (const amount of ["3,000", "300000", "5,555", "555500"])
        assert.notInclude(JSON.stringify(sheet), amount);
      // The client's History tab, as she opens it.
      const history = JSON.stringify(
        yield* Clients.history([{ _tag: "person", orgId, personId: zoya }], { orgId, key: party }),
      );
      assert.include(history, "Invented open retreat");
      for (const amount of ["3,000", "5,555"]) assert.notInclude(history, amount);
      assert.include(history, "1,000");
      const listed = yield* RecordReads.query(scope, { list: "deals" });
      const shown = JSON.stringify(listed);
      assert.include(shown, "Invented open retreat");
      assert.notInclude(shown, "3,000");
      assert.notInclude(shown, "300000");
      // Her own deal keeps its value.
      assert.include(shown, "1,000");
    }).pipe(Effect.provide(layer)),
);
