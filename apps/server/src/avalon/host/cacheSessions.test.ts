import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonOrgId, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { ClaudeAgentSdkQuerySession } from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonCacheSessions } from "./cacheSessions.ts";
import type { CachePart } from "./cacheParts.ts";

const orgId = AvalonOrgId.make("tidewater");
const agentId = AvalonAgentId.make("zoya");
const threadId = ThreadId.make(`${STORED_ID.prefix}tidewater`);
const model = "claude-haiku-5-5";
const headers = { Authorization: "Bearer invented-fixture" };

const layer = Layer.merge(AvalonCacheSessions.layer, makeMigratedSqliteLayer());

it.effect.each([
  [
    "keeps the normal queue acknowledgement, live observations and selected model distinct",
    threadId,
  ],
  [
    "a fork turn records no keep-warm template",
    ThreadId.make(`${STORED_ID.prefix}owner-fork:tidewater`),
  ],
] as const)("%s", ([, threadId]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const cache = yield* AvalonCacheSessions;
    const at = "1970-01-01T00:00:00.000Z";
    const disposable = threadId.startsWith(`${STORED_ID.prefix}owner-fork:`);
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, access, created_at)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', 'owner', ${at})`;
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${orgId}, 'Zoya', 'lead', 'rhea', ${at})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('rhea-zoya', ${orgId}, 'direct', 'rhea-zoya', 0, ${at})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, 'Zoya', 0, '{}', '[]', 'rhea-zoya')`;

    const message = {
      type: "stream_event",
      event: {
        type: "message_start",
        message: { usage: { input_tokens: 1, cache_read_input_tokens: 31_000 } },
      },
      session_id: "native",
      parent_tool_use_id: null,
    } as SDKMessage;
    const unused = Effect.die("not used by this test");
    const open = Effect.fn("CacheSessionsTest.open")(function* (
      threadId: ThreadId,
      ttl: "5m" | "1h",
    ) {
      const query = yield* cache.observeQuery(
        {
          options: {
            sessionId: "native",
            ...(disposable ? { resume: "clean", forkSession: true as const } : {}),
            model,
            permissionMode: "default",
            tools: [],
            mcpServers: {
              "t3-code": { type: "http", url: "http://127.0.0.1/avalon/mcp", headers },
            },
          },
          threadId,
          seat: "owner",
          block: {
            type: "text",
            text: "Fixture instructions",
            cache_control: { type: "ephemeral", ttl },
          },
        },
        DEFAULT_SERVER_SETTINGS,
        {
          offer: (_message, queued) => Effect.sync(() => queued?.()),
          hasListeningServer: Effect.succeed(false),
          messages: Stream.make(
            { ...message, event: { type: "message_start" } } as SDKMessage,
            message,
          ),
          setModel: () => Effect.void,
          applyFlagSettings: () => unused,
          setPermissionMode: () => unused,
          renameSession: () => unused,
          stopTask: () => unused,
          backgroundTasks: () => unused,
          mcpServerStatus: unused,
          readMcpResource: () => unused,
          mcpAuthenticate: () => unused,
          mcpSubmitOAuthCallbackUrl: () => unused,
          reconnectMcpServer: () => unused,
          callMcpTool: () => unused,
          listPermissionRules: unused,
          interrupt: unused,
          close: unused,
        } satisfies ClaudeAgentSdkQuerySession,
      );
      yield* cache.observeList(
        {
          environmentId: EnvironmentId.make("tidewater"),
          requestNamespace: "fixture",
          issuedAt: 0,
          client: undefined,
          capabilities: new Set(),
          thread: {
            threadId,
            providerSessionId: "provider-fixture",
            providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          },
        },
        headers.Authorization,
        "fixture-roster",
      );
      const request = Effect.fn("CacheSessionsTest.offer")(function* (wakeupId: AvalonWakeupId) {
        const timestamp = yield* Clock.currentTimeMillis;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, ended_at, status, event_ids, thread_id)
        VALUES (${wakeupId}, ${orgId}, ${agentId}, ${model}, ${timestamp}, ${timestamp}, 'completed', '[]', ${threadId})`;
        let queued = false;
        yield* query.offer(
          {
            type: "user",
            message: { role: "user", content: "Ready?" },
            session_id: "native",
            parent_tool_use_id: null,
          },
          () => {
            queued = true;
          },
        );
        yield* Stream.runDrain(query.messages);
        const firstRead = yield* cache.recordTurn({
          orgId,
          agentId,
          wakeupId,
          threadId,
          lastRequestAt: timestamp,
        });
        assert.strictEqual(firstRead, disposable ? 31_000 : undefined);
        return queued;
      });
      return { query, request };
    });
    const { query, request } = yield* open(threadId, "1h");
    assert.isTrue(yield* request(AvalonWakeupId.make("first")));
    if (disposable) {
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_cache_parts`, []);
      return;
    }
    yield* TestClock.adjust("50 minutes");
    yield* request(AvalonWakeupId.make("second"));
    yield* TestClock.adjust("15 minutes");
    cache.prune(yield* Clock.currentTimeMillis);
    yield* request(AvalonWakeupId.make("third"));
    const [part] = yield* sql<
      CachePart & { at: number }
    >`SELECT fingerprint, org_id AS "orgId", agent_id AS "agentId",
      model, seat, last_request_at AS at FROM avalon_cache_parts`;
    assert.isDefined(part);
    assert.equal(part!.at, yield* Clock.currentTimeMillis);
    assert.isDefined(cache.current(part!, "{}", DEFAULT_SERVER_SETTINGS));
    yield* query.setModel("another-claude-model");
    assert.isUndefined(cache.current(part!, "{}", DEFAULT_SERVER_SETTINGS));
    yield* request(AvalonWakeupId.make("different-model"));
    const rows = yield* sql<{ model: string }>`SELECT model FROM avalon_cache_parts ORDER BY model`;
    assert.deepEqual(
      rows.map((row) => row.model),
      ["another-claude-model", model],
    );

    // One-off work on the short store, seen first, must not stand in for the chat's own session.
    yield* TestClock.adjust("2 hours");
    const oneOff = yield* open(ThreadId.make(`${STORED_ID.prefix}tidewater-mail`), "5m");
    yield* oneOff.request(AvalonWakeupId.make("one-off"));
    const chat = yield* open(threadId, "1h");
    yield* chat.request(AvalonWakeupId.make("chat"));
    const kept = cache.current(
      { ...part!, fingerprint: "no-exact-match" },
      "{}",
      DEFAULT_SERVER_SETTINGS,
    );
    assert.equal(kept?.block.cache_control.ttl, "1h");
  }).pipe(Effect.provide(layer)),
);
