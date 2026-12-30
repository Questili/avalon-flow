import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpGateway from "../../mcp/McpGateway.ts";
import { authorityLayer, startWakeupRun } from "../chat/WakeupAuthority.testkit.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { ownerOnlyWakeup } from "../lead/Audience.testkit.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { companyGateway } from "./companyGateway.ts";

const orgId = AvalonOrgId.make("org-ambermill");
const agentId = AvalonAgentId.make("chief-of-staff");
const lead = ThreadId.make(`${STORED_ID.prefix}chief-of-staff`);
const task = ThreadId.make("task-under-lead");
const dream = ThreadId.make(`${STORED_ID.dream}chief-of-staff`);
const person = ThreadId.make("person-coding-thread");

// A server the owner set up in T3's Tools settings, as T3 resolves it.
const notes = {
  name: "notes",
  transport: { type: "http", url: "https://notes.invalid/mcp", headers: [] },
};
const tools = { servers: [notes], disabledSkills: [], fingerprint: "tools" } as never;
const relay = { upstream: notes } as never;
const commands = { size: 1 } as never;
const scopeOf = (threadId: ThreadId) =>
  ({ thread: { threadId, providerSessionId: `session:${threadId}` } }) as never;

it.effect(
  "a company turn gets no outside MCP server, and its request at /mcp/up is refused and recorded; a person's own thread keeps T3's",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-gateway" });
      // The owner asked for this turn.
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at, queued_at, state, wakeup_id)
        VALUES ('asked', ${orgId}, ${agentId}, 'chat.message', 'P1',
          ${JSON.stringify({ _tag: "chat.message", provenance: { _tag: "human", personId: `${orgId}:owner` } })},
          0, 0, 'done', 'wake-gateway')`;
      const own = yield* startWakeupRun(lead, "wake-gateway");
      yield* sql`UPDATE avalon_wakeups SET thread_id = ${lead}, run_id = ${own.id}, status = 'running', audience = 'owner_only'
        WHERE wakeup_id = 'wake-gateway'`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
          parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
        VALUES ('task', ${lead}, ${own.id}, 'node', 'codex', ${task}, 'app_owned', 'running', '', '{}')`;

      const routed: Array<ThreadId> = [];
      const forgotten: Array<ThreadId> = [];
      const base = Layer.mock(McpGateway.McpGateway)({
        route: (input) =>
          Effect.sync(() => {
            routed.push(input.threadId);
            return input.tools;
          }),
        stdio: () => Effect.succeed(commands),
        upstream: () => Effect.succeed(relay),
        forgetThread: (threadId) => Effect.sync(() => void forgotten.push(threadId)),
      });
      const services = Context.make(AvalonIdentity, {
        isAgentThread: (threadId: ThreadId) => threadId === lead,
        owner: { orgId },
      } as never).pipe(Context.add(SqlClient.SqlClient, sql));
      const gateway = yield* Layer.build(
        companyGateway(base).pipe(
          Layer.provide(
            Layer.succeed(AvalonServer, {
              taskCardUpdater: Layer.empty,
              services: Option.some(services),
              subscribeForViewer: Option.none(),
            } as never),
          ),
        ),
      ).pipe(Effect.map((context) => Context.get(context, McpGateway.McpGateway)));

      const route = (threadId: ThreadId) =>
        gateway.route({
          enabled: true,
          providerInstanceId: ProviderInstanceId.make("codex"),
          threadId,
          credentialId: `session:${threadId}`,
          endpoint: "http://127.0.0.1:3773/mcp",
          authorizationHeader: "Bearer invented",
          tools,
        });
      for (const threadId of [lead, task, dream]) {
        assert.deepStrictEqual((yield* route(threadId)).servers, [], threadId);
        assert.isUndefined(yield* gateway.upstream(scopeOf(threadId), "notes"), threadId);
        assert.isUndefined(yield* gateway.stdio(threadId, `session:${threadId}`), threadId);
      }
      assert.deepStrictEqual(forgotten, [lead, task, dream]);
      assert.deepStrictEqual((yield* route(person)).servers, [notes] as never);
      assert.strictEqual(yield* gateway.upstream(scopeOf(person), "notes"), relay);
      assert.strictEqual(yield* gateway.stdio(person, `session:${person}`), commands);
      assert.deepStrictEqual(routed, [person]);

      // Each refusal lands in the gate's record as an outside tool server, against the turn, its
      // agent and the person it acted for; nothing names the server.
      const hits = yield* sql<Record<string, string | null>>`
        SELECT rule, place, attempted, agent_id AS "agentId", person_id AS "personId",
          wakeup_id AS "wakeupId" FROM avalon_gate_hits ORDER BY rowid`;
      const turnOf = { agentId, personId: `${orgId}:owner`, wakeupId: "wake-gateway" };
      assert.deepStrictEqual(hits, [
        { rule: "tool.hidden", place: "owner", attempted: "outside_server", ...turnOf },
        { rule: "tool.worker", place: "delegated", attempted: "outside_server", ...turnOf },
        {
          rule: "tool.hidden",
          place: "unknown",
          attempted: "outside_server",
          agentId: null,
          personId: null,
          wakeupId: null,
        },
      ]);
      assert.notInclude(JSON.stringify(hits), "notes");
    }).pipe(Effect.scoped, Effect.provide(authorityLayer)),
);
