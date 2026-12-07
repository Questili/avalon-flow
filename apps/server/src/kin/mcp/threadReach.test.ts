import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import {
  EnvironmentId,
  KinAgentId,
  KinChatError,
  KinOrgId,
  KinPersonId,
  OrchestratorMcpFailure,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";

import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { authorityLayer, startWakeupRun } from "../chat/WakeupAuthority.testkit.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer, type Services } from "../KinServer.ts";
import { delegatedTurn } from "../lead/AgentSession.ts";
import { LEAD_T3_TOOLS } from "../lead/t3Tools.ts";
import { THREAD_REACH_REFUSAL } from "../lead/threadReach.ts";
import * as KinToolGate from "./KinToolGate.ts";
import * as McpToolPolicy from "./toolPolicy.ts";

const orgId = KinOrgId.make("org-tidewater");
const owner = KinPersonId.make("person-rhea");
const leadA = KinAgentId.make("lead-engineering");
const leadB = KinAgentId.make("lead-finance");
const threadA = ThreadId.make("kin:lead-engineering");
const threadB = ThreadId.make("kin:lead-finance");
const oldThreadA = ThreadId.make("kin:lead-engineering:old");
const coding = ThreadId.make("rhea-coding-thread");
const dream = ThreadId.make("kin-dream:dream_20261208_abc:extract");
const task1 = ThreadId.make("task-depth-1");
const task2 = ThreadId.make("task-depth-2");
const task3 = ThreadId.make("task-depth-3");
const MESSAGE = "Invented: pay the Juniper Cold Chain invoice from the bank tool";

/** Every T3 tool a lead or its tasks get that names a thread, with a call naming `thread`. */
const THREAD_CALLS = {
  t3_thread_read: (threadId) => ({ threadId }),
  t3_thread_send: (threadId) => ({ threadId, message: MESSAGE }),
  t3_thread_wait: (threadId) => ({ threadId }),
  t3_thread_interrupt: (threadId) => ({ threadId, stop: true }),
  t3_pending_request: (threadId) => ({ action: "list", threadId }),
  t3_workflow_stop: (threadId) => ({ threadId, subagentId: "node" }),
  t3_thread_send_attachments: (threadId) => ({ threadId, attachments: [] }),
  t3_worktree_handoff: (threadId) => ({ threadId }),
  t3_worktree_status: (threadId) => ({ threadId }),
  t3_worktree_list: (threadId) => ({ threadId }),
  link_pull_request: (threadId) => ({ threadId, url: "https://example.invalid/pr/1" }),
  link_pull_requests: (threadId) => ({ threadId, targets: [] }),
  unlink_pull_request: (threadId) => ({ threadId }),
  unlink_pull_requests: (threadId) => ({ threadId }),
  list_thread_pull_requests: (threadId) => ({ threadId }),
  watch_pull_request: (threadId) => ({ threadId }),
  unwatch_pull_request: (threadId) => ({ threadId }),
} satisfies Partial<Record<(typeof LEAD_T3_TOOLS)[number], (thread: string) => object>>;
type ThreadTool = keyof typeof THREAD_CALLS;
const threadTools = Object.keys(THREAD_CALLS) as Array<ThreadTool>;
const LISTING = ["t3_thread_list"] as const;

const loose = Schema.optional(Schema.Unknown);
const standIn = (name: string) =>
  Tool.make(name, {
    description: "Invented stand-in for T3's tool of this name.",
    parameters: Schema.Struct({
      threadId: loose,
      message: loose,
      stop: loose,
      action: loose,
      subagentId: loose,
      attachments: loose,
      url: loose,
      targets: loose,
      allProjects: loose,
    }),
    success: Schema.Struct({ ran: Schema.String }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  });
const names = [...threadTools, ...LISTING];
const StandIns = Toolkit.make(...names.map(standIn));
const ran: Array<string> = [];
const handlers = McpToolAccess.toLayer(
  StandIns,
  Object.fromEntries(
    names.map((name) => [
      name,
      McpToolAccess.reads((args: { readonly threadId?: unknown }) =>
        Effect.sync(() => ran.push(`${name}:${String(args.threadId ?? "own")}`)).pipe(
          Effect.as({ ran: name }),
        ),
      ),
    ]),
  ) as never,
);

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});
const scopeOf = (threadId: ThreadId): McpInvocationScope => ({
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: threadId,
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId,
    providerSessionId: `session:${threadId}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
});

const identity = KinIdentity.of({
  owner: { _tag: "person", orgId, personId: owner },
  isAgentThread: (thread: ThreadId) => thread === threadA || thread === threadB,
  isLeadThread: (thread: ThreadId) => thread === threadA || thread === threadB,
  resolveAgent: (scope: McpInvocationScope) =>
    scope.thread?.threadId === threadA
      ? Effect.succeed({
          _tag: "agent",
          caller: scope.thread,
          orgId,
          agentId: leadA,
          ownerPersonId: owner,
          threadId: threadA,
        })
      : Effect.fail(new KinChatError({ reason: "not_allowed", message: "Not an agent thread." })),
} as unknown as KinIdentity["Service"]);

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-12-08T09:00:00.000Z";
  yield* sql`INSERT INTO kin_orgs (org_id, name, created_at) VALUES (${orgId}, 'Tidewater', ${at})`;
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${owner}, ${orgId}, 'rhea', 'Rhea', ${at})`;
  for (const [agent, domain, thread] of [
    [leadA, "engineering", threadA],
    [leadB, "finance", threadB],
  ] as const) {
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agent}, ${orgId}, ${domain}, 'lead', ${owner}, ${at})`;
    yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${`chat:${agent}`}, ${orgId}, 'direct', ${`rhea:${agent}`}, 0, ${at})`;
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
      VALUES (${agent}, ${orgId}, ${domain}, ${domain}, 0, ${thread}, '{}', '[]', ${`chat:${agent}`})`;
    yield* sql`INSERT INTO kin_agent_threads (org_id, thread_id, agent_id, started_at, ended_at)
      VALUES (${orgId}, ${thread}, ${agent}, ${at}, NULL)`;
  }
  // The engineering lead's thread before it was rotated: Kin ended it and kept its row.
  yield* sql`INSERT INTO kin_agent_threads (org_id, thread_id, agent_id, started_at, ended_at)
    VALUES (${orgId}, ${oldThreadA}, ${leadA}, ${at}, ${at})`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
    status, event_ids, audience) VALUES ('wake-old', ${orgId}, ${leadA}, ${oldThreadA}, 'test', 0,
    'completed', '[]', 'owner_only')`;
  yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, model, started_at, status,
    event_ids, audience) VALUES ('wake-now', ${orgId}, ${leadA}, 'test', 1, 'running',
    '["event-ask"]', 'owner_only')`;
  yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
    person_id, role, joined_at) VALUES ('rhea-member', ${orgId}, ${`chat:${leadA}`}, 'person',
    ${owner}, 'member', ${at})`;
  yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
    author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('m1', ${orgId}, ${`chat:${leadA}`}, 1, 'human', ${owner}, 'rhea-member', 'member', 'text',
      'Invented: tidy the docs', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json, received_at,
    queued_at, state, wakeup_id) VALUES ('event-ask', ${orgId}, ${leadA}, 'chat.message', 'P0',
    ${JSON.stringify({ chatId: `chat:${leadA}`, messageId: "m1", origin: { personId: owner } })},
    1, 1, 'claimed', 'wake-now')`;
  const run = yield* startWakeupRun(threadA, "wake-now");
  yield* sql`UPDATE kin_wakeups SET thread_id = ${threadA}, run_id = ${run.id}
    WHERE wakeup_id = 'wake-now'`;
  for (const [parent, runId, child] of [
    [threadA, run.id, task1],
    [task1, "run-task-1", task2],
    [task2, "run-task-2", task3],
  ] as const)
    yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
      parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
      VALUES (${`task:${child}`}, ${parent}, ${runId}, 'node', 'codex', ${child}, 'app_owned',
        'running', '', '{}')`;
});

const services = Effect.map(
  SqlClient.SqlClient,
  (sql) =>
    Context.make(KinIdentity, identity).pipe(
      Context.add(SqlClient.SqlClient, sql),
    ) as unknown as Context.Context<Services>,
);

const answer = (result: { readonly isError?: boolean | undefined; readonly content: unknown }) =>
  `${result.isError === true ? "refused" : "ran"} ${JSON.stringify(result.content)}`;

/** Calls through Kin's own endpoint gate, as a lead does, or T3's with the worker policy. */
const harness = Effect.fn("test.harness")(function* (endpoint: "lead" | "worker") {
  const kinServices = yield* services;
  const gate =
    endpoint === "lead"
      ? KinToolGate.layer
      : McpToolPolicy.toolCallRefusal(
          Effect.map(
            KinToolGate.helperModelHost,
            (host) => KinToolGate.workerPolicy(kinServices, host).refusal,
          ),
        );
  const context = yield* Layer.build(
    Layer.mergeAll(gate, McpHttpServer.toolkitRegistration(StandIns, handlers)).pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
    ),
  );
  const server = Context.get(context, McpServer.McpServer);
  return (caller: ThreadId, name: string, args: object) =>
    server.callTool({ name, arguments: args }).pipe(
      Effect.provideService(McpSchema.McpServerClient, client),
      Effect.provideService(McpInvocationContext, scopeOf(caller)),
      Effect.provideService(KinServer, {
        services: Option.some(kinServices),
        subscribeForViewer: Option.none(),
        taskCardUpdater: Layer.empty,
      }),
      Effect.map(answer),
      Effect.catch((error) => Effect.succeed(`refused ${JSON.stringify(error)}`)),
    );
});

const hits = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Record<string, unknown>>`SELECT * FROM kin_gate_hits
    WHERE rule = 'tool.thread_reach' ORDER BY rowid`;
});

const OUTSIDE = {
  "a person's own coding thread": coding,
  "another lead's thread": threadB,
  "an old lead thread": oldThreadA,
  "a dream's thread": dream,
};

it.effect.each([
  { who: "lead", caller: threadA, endpoint: "lead", own: [threadA, task1, task2, task3] },
  { who: "task at depth 2", caller: task2, endpoint: "worker", own: [task2, task3] },
] as const)(
  "a company turn's thread tools reach only its own work ($who)",
  ({ caller, endpoint, own }) =>
    Effect.gen(function* () {
      yield* seed;
      ran.length = 0;
      const call = yield* harness(endpoint);
      const outside: Record<string, ThreadId> = {
        ...OUTSIDE,
        ...(caller === task2
          ? { "the task that started it": task1, "its lead's thread": threadA }
          : {}),
      };
      for (const tool of threadTools) {
        for (const [what, target] of Object.entries(outside)) {
          const said = yield* call(caller, tool, THREAD_CALLS[tool](target));
          assert.include(said, "refused", `${tool} → ${what}`);
          assert.include(said, THREAD_REACH_REFUSAL, `${tool} → ${what}`);
        }
        for (const target of own)
          assert.include(
            yield* call(caller, tool, THREAD_CALLS[tool](target)),
            "ran",
            `${tool} → ${target}`,
          );
        const { threadId: _left, ...ownThread } = THREAD_CALLS[tool](coding) as {
          threadId: string;
        };
        assert.include(yield* call(caller, tool, ownThread), "ran", `${tool} → its own thread`);
      }
      for (const tool of LISTING) {
        assert.include(yield* call(caller, tool, { allProjects: true }), THREAD_REACH_REFUSAL);
        assert.include(yield* call(caller, tool, {}), THREAD_REACH_REFUSAL);
      }
      // Nothing outside its work ran: every handler call named its own work or nothing.
      for (const entry of ran)
        assert.isTrue(
          [...own, "own"].some((thread) => entry.endsWith(`:${thread}`)),
          `ran ${entry}`,
        );
      assert.lengthOf(ran, threadTools.length * (own.length + 1));

      const recorded = yield* hits;
      const refusals = threadTools.length * Object.keys(outside).length + LISTING.length * 2;
      assert.lengthOf(recorded, refusals);
      for (const hit of recorded) {
        assert.strictEqual(hit.agent_id, leadA);
        assert.strictEqual(hit.person_id, owner);
        assert.strictEqual(hit.place, endpoint === "lead" ? "owner" : "delegated");
        const stored = JSON.stringify(hit);
        assert.notInclude(stored, "Juniper");
        for (const target of Object.values(outside)) assert.notInclude(stored, target);
      }
      assert.sameMembers(
        [...new Set(recorded.map((hit) => hit.attempted))],
        [...threadTools, ...LISTING],
      );
    }).pipe(Effect.provide(authorityLayer)),
);

it.effect("a person's own coding thread keeps every thread tool, on any thread", () =>
  Effect.gen(function* () {
    yield* seed;
    ran.length = 0;
    const call = yield* harness("worker");
    for (const tool of threadTools)
      for (const target of [threadA, threadB, oldThreadA, task1, dream, coding])
        assert.include(yield* call(coding, tool, THREAD_CALLS[tool](target)), "ran", tool);
    for (const tool of LISTING) assert.include(yield* call(coding, tool, {}), "ran", tool);
    assert.lengthOf(yield* hits, 0);
  }).pipe(Effect.provide(authorityLayer)),
);

it.effect("an agent thread Kin ended stays company work: confined, with no turn", () =>
  Effect.gen(function* () {
    yield* seed;
    assert.deepStrictEqual(yield* delegatedTurn(oldThreadA), {
      lineage: "former",
      delegated: true,
      turn: undefined,
    });
    // A live lead's own thread between turns, and a person's thread, are not.
    yield* SqlClient.SqlClient.pipe(
      Effect.flatMap((sql) => sql`UPDATE kin_wakeups SET status = 'completed'`),
    );
    for (const thread of [threadA, threadB, coding])
      assert.isFalse((yield* delegatedTurn(thread)).delegated, thread);
    // Messaged or resumed, its T3 tools refuse everything, its own thread included.
    ran.length = 0;
    const call = yield* harness("worker");
    for (const tool of threadTools)
      for (const target of [coding, oldThreadA])
        assert.include(yield* call(oldThreadA, tool, THREAD_CALLS[tool](target)), "refused", tool);
    assert.lengthOf(ran, 0);
  }).pipe(Effect.provide(authorityLayer)),
);
