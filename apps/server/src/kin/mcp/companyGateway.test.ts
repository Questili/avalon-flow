import { KinAgentId, KinOrgId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import * as McpGateway from "../../mcp/McpGateway.ts";
import { authorityLayer, startWakeupRun } from "../chat/WakeupAuthority.testkit.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { ownerOnlyWakeup } from "../lead/Audience.testkit.ts";
import { KinServer } from "../KinServer.ts";
import { companyGateway } from "./companyGateway.ts";

const orgId = KinOrgId.make("org-ambermill");
const agentId = KinAgentId.make("chief-of-staff");
const lead = ThreadId.make("kin:chief-of-staff");
const task = ThreadId.make("task-under-lead");
const dream = ThreadId.make("kin-dream:chief-of-staff");
const person = ThreadId.make("person-coding-thread");

// A server the owner set up in T3's Tools settings, as T3 resolves it.
const notes = {
  name: "notes",
  transport: { type: "http", url: "https://notes.invalid/mcp", headers: [] },
};
const tools = { servers: [notes], disabledSkills: [], fingerprint: "tools" } as never;
const relay = { upstream: notes } as never;
const scopeOf = (threadId: ThreadId) =>
  ({ thread: { threadId, providerSessionId: `session:${threadId}` } }) as never;

it.effect(
  "a company turn gets no outside MCP server, and its request at /mcp/up is refused and recorded; a person's own thread keeps T3's",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* ownerOnlyWakeup({ orgId, agentId, wakeupId: "wake-gateway" });
      const own = yield* startWakeupRun(lead, "wake-gateway");
      yield* sql`UPDATE kin_wakeups SET thread_id = ${lead}, run_id = ${own.id}, status = 'running'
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
        upstream: () => Effect.succeed(relay),
        forgetThread: (threadId) => Effect.sync(() => void forgotten.push(threadId)),
      });
      const services = Context.make(KinIdentity, {
        isAgentThread: (threadId: ThreadId) => threadId === lead,
        owner: { orgId },
      } as never).pipe(Context.add(SqlClient.SqlClient, sql));
      const gateway = yield* Layer.build(
        companyGateway(base).pipe(
          Layer.provide(
            Layer.succeed(KinServer, {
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
      }
      assert.deepStrictEqual(forgotten, [lead, task, dream]);
      assert.deepStrictEqual((yield* route(person)).servers, [notes] as never);
      assert.strictEqual(yield* gateway.upstream(scopeOf(person), "notes"), relay);
      assert.deepStrictEqual(routed, [person]);

      // Each refusal lands in the gate's record, against the turn it came from when there is one.
      const hits = yield* sql<{ rule: string; place: string; wakeupId: string | null }>`
        SELECT rule, place, wakeup_id AS "wakeupId" FROM kin_gate_hits ORDER BY rowid`;
      assert.deepStrictEqual(hits, [
        { rule: "tool.hidden", place: "unknown", wakeupId: "wake-gateway" },
        { rule: "tool.worker", place: "delegated", wakeupId: "wake-gateway" },
        { rule: "tool.hidden", place: "unknown", wakeupId: null },
      ]);
    }).pipe(Effect.scoped, Effect.provide(authorityLayer)),
);
