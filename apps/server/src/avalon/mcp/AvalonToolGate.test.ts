import * as NodeUtil from "node:util";
import { assert, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as TestClock from "effect/testing/TestClock";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";

import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import * as Avalon from "../layer.ts";
import { AvalonDocumentToolkit } from "../gendocs/mcp.ts";
import { TURN_EVENT_TOOLS } from "../lead/eventIds.ts";
import { AvalonLeadToolkit } from "../lead/mcp/tools.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { AvalonPulseToolkit } from "../pulse/mcp.ts";
import { TurnEvent } from "../lead/eventIds.ts";
import { sourceOf } from "../work/leadWork.ts";
import { AvalonDocsToolkit } from "../docs/mcp/docTools.ts";
import { AvalonBillToolkit } from "../bills/mcp/billTools.ts";
import { AvalonCompanyToolkit } from "../lead/mcp/companyTools.ts";
import * as AvalonToolGate from "./AvalonToolGate.ts";
import { registerToolkit } from "./registerToolkit.ts";
import { McpProvidersOffered } from "./toolPolicy.ts";

it("fills and hides the event of every Avalon tool that takes one, and of no other", () => {
  const tools = [
    AvalonLeadToolkit,
    AvalonCompanyToolkit,
    AvalonDocsToolkit,
    AvalonBillToolkit,
    AvalonDocumentToolkit,
    AvalonPulseToolkit,
  ].flatMap((toolkit) => Object.values(toolkit.tools) as Array<Tool.Any>);
  const takes = tools.flatMap((tool) =>
    Predicate.hasProperty(Tool.getJsonSchema(tool).properties ?? {}, "sourceEventId")
      ? [tool.name]
      : [],
  );
  assert.isDefined(Avalon.layer);
  assert.deepStrictEqual([...TURN_EVENT_TOOLS].toSorted(), takes.toSorted());
  for (const tool of tools)
    assert.notProperty(
      advertisedJsonSchema(tool, { avalon: true }).properties ?? {},
      "sourceEventId",
      tool.name,
    );
});

const Invented = Toolkit.make(
  ...["invented_read", "invented_write"].map((name) =>
    Tool.make(name, {
      description: "Invented: a tool an agent calls.",
      success: Schema.Struct({ ran: Schema.String }),
      failure: OrchestratorMcpFailure,
      failureMode: "return",
    }),
  ),
);
const inventedHandlers = McpToolAccess.toLayer(Invented, {
  invented_read: McpToolAccess.reads(() => Effect.succeed({ ran: "read" })),
  invented_write: McpToolAccess.reads(() => Effect.succeed({ ran: "write" })),
});

const caller: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment"),
  requestNamespace: "lead",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("lead-thread"),
    providerSessionId: "lead",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
};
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

it.effect(
  "fills an omitted source with the latest message and a review's pull request, resolves old message IDs, and refuses unknown IDs",
  () => {
    const threadId = ThreadId.make("lead-thread");
    const orgId = AvalonOrgId.make("org_tidewater_freight");
    const agentId = AvalonAgentId.make("agent_chief_of_staff");
    const ownerPersonId = AvalonPersonId.make("person_rhea");
    const wakeupId = "wake_record_source";
    const agent = { _tag: "agent" as const, orgId, agentId, ownerPersonId, threadId };
    const recordTool = <Name extends "doc_create" | "doc_edit">(name: Name) =>
      Tool.make(name, {
        parameters: Schema.Struct({ sourceEventId: TurnEvent }),
        success: Schema.Struct({ sourceEventId: Schema.String }),
        failure: AvalonChatError,
        failureMode: "return",
        dependencies: [SqlClient.SqlClient],
      }).annotateMerge(AvalonCompanyToolkit.tools.company_profile.annotations);
    const pull = { repo: "invented-org/app", number: 7 };
    const Pull = Schema.Struct({ repo: Schema.String, number: Schema.Int });
    const review = Tool.make("avalon_github_review", {
      parameters: Schema.Struct({ ...Pull.fields, sourceEventId: TurnEvent }),
      success: Pull,
    }).annotateMerge(AvalonCompanyToolkit.tools.company_profile.annotations);
    const Records = Toolkit.make(recordTool("doc_create"), recordTool("doc_edit"), review);
    const filled = ({ sourceEventId }: { readonly sourceEventId: string }) =>
      sourceOf({ ...agent, wakeupId, startedAt: 0 }, sourceEventId).pipe(
        Effect.catchTags({ SqlError: Effect.die }),
        Effect.as({ sourceEventId }),
      );
    const handlers = McpToolAccess.toLayer(Records, {
      doc_create: McpToolAccess.reads(filled),
      doc_edit: McpToolAccess.reads(filled),
      avalon_github_review: McpToolAccess.reads(({ repo, number }) =>
        Effect.succeed({ repo, number }),
      ),
    });
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const server = yield* McpServer.McpServer;
      const identity = yield* AvalonIdentity;
      const services = Context.make(AvalonIdentity, identity).pipe(
        Context.add(SqlClient.SqlClient, sql),
      ) as unknown as Context.Context<Services>;
      const at = "2026-11-27T09:00:00.000Z";
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES (${ownerPersonId}, ${orgId}, 'rhea', 'Rhea', ${at})`;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agentId}, ${orgId}, 'Chief of staff', 'lead', ${ownerPersonId}, ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('chat_rhea_chief', ${orgId}, 'direct', 'rhea:chief', 2, ${at})`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', 'chat_rhea_chief')`;
      const messages = [
        ["event_first_message", "message_first", 1],
        ["event_latest_message", "message_latest", 2],
      ] as const;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
      status, event_ids, audience) VALUES (${wakeupId}, ${orgId}, ${agentId}, ${threadId}, 'test',
        0, 'running', ${JSON.stringify(messages.map(([eventId]) => eventId))}, 'shared')`;
      for (const [eventId, messageId, receivedAt] of messages) {
        const payload = JSON.stringify({ chatId: "chat_rhea_chief", messageId });
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
        VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P0', ${payload},
          ${receivedAt}, ${receivedAt}, 'claimed', ${wakeupId})`;
      }

      const call = (name: string, args: Record<string, unknown>) =>
        server.callTool({ name, arguments: args }).pipe(
          Effect.provideService(McpSchema.McpServerClient, client),
          Effect.provideService(McpInvocationContext, caller),
          Effect.provideService(AvalonServer, {
            services: Option.some(services),
            subscribeForViewer: Option.none(),
            taskCardUpdater: Layer.empty,
          }),
        );
      for (const name of ["doc_create", "doc_edit"] as const) {
        for (const [args, sourceEventId] of [
          [{}, "event_latest_message"],
          [{ sourceEventId: "message_first" }, "event_first_message"],
          [{ sourceEventId: "event_first_message" }, "event_first_message"],
        ] as const) {
          const result = yield* call(name, args);
          assert.deepStrictEqual(result.structuredContent, { sourceEventId }, name);
        }
        const refused = yield* call(name, { sourceEventId: "event_unknown" });
        assert.isTrue(refused.isError, name);
        assert.include(
          JSON.stringify(refused.content),
          "sourceEventId must be one of this turn's events. Nothing was written.",
        );
      }
      const trigger = {
        kind: "review",
        inside: false,
        number: pull.number,
        key: "review:invented-org/app#7",
      };
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
        VALUES ('event_review', ${orgId}, ${agentId}, 'github', 'P1',
          ${JSON.stringify({ repo: pull.repo, trigger })}, 3, 3, 'claimed', ${wakeupId})`;
      const reviewed = yield* call("avalon_github_review", {});
      assert.deepStrictEqual(reviewed.structuredContent, pull, "the one this turn reviews");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          AvalonToolGate.layer,
          McpHttpServer.toolkitRegistration(Records, handlers, { avalon: true }),
        ).pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(
            Layer.mock(AvalonIdentity)({
              owner: { _tag: "person", orgId, personId: ownerPersonId },
              isAgentThread: (thread) => thread === threadId,
              isLeadThread: (thread) => thread === threadId,
              resolveAgent: () => Effect.succeed(agent),
            }),
          ),
          Layer.provideMerge(AvalonPersistence.layer),
          Layer.provideMerge(makeMigratedSqliteLayer()),
        ),
      ),
    );
  },
);

it.effect("counts each tool's calls in memory and logs them in one line an hour", () => {
  const lines: Array<string> = [];
  return Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const call = (name: string) =>
      server
        .callTool({ name, arguments: {} })
        .pipe(
          Effect.provideService(McpSchema.McpServerClient, client),
          Effect.provideService(McpInvocationContext, caller),
        );
    yield* call("invented_read");
    yield* call("invented_read");
    yield* call("invented_write");
    assert.deepStrictEqual(lines, []);
    yield* TestClock.adjust("1 hour");
    assert.lengthOf(lines, 1);
    assert.include(lines[0], "Avalon tool calls");
    assert.include(lines[0], "invented_read: 2");
    assert.include(lines[0], "invented_write: 1");
    // A quiet hour logs nothing; the next hour counts afresh.
    yield* TestClock.adjust("1 hour");
    yield* call("invented_write");
    yield* TestClock.adjust("1 hour");
    assert.lengthOf(lines, 2);
    assert.notInclude(lines[1], "invented_read");
    assert.include(lines[1], "invented_write: 1");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        AvalonToolGate.callCounts,
        McpHttpServer.toolkitRegistration(Invented, inventedHandlers),
      ).pipe(
        Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        Layer.provideMerge(
          Logger.layer(
            [
              Logger.make(
                (options) => void lines.push(NodeUtil.inspect(options.message, { depth: 8 })),
              ),
            ],
            { mergeWithExisting: false },
          ),
        ),
      ),
    ),
  );
});

const inventedProvider = (instanceId: string, driver: string, slugs: ReadonlyArray<string>) =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver,
    enabled: true,
    installed: true,
    models: slugs.map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      ...(slug === "invented-quill" ? { aliases: ["quill"] } : {}),
    })),
  }) as unknown as ServerProvider;
/** Stand-ins for T3's two tools, reading what Avalon's gate leaves them. */
const Delegation = Toolkit.make(
  Tool.make("delegate_task", {
    description: "Invented: starts a task.",
    parameters: Schema.Struct({ task: Schema.String, target: Schema.optional(Schema.Unknown) }),
    success: Schema.Struct({ ran: Schema.String }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  }),
  Tool.make("orchestrator_capabilities", {
    description: "Invented: lists models.",
    success: Schema.Struct({ models: Schema.Array(Schema.String) }),
    failure: OrchestratorMcpFailure,
    failureMode: "return",
  }),
);

it.effect.each([
  ["an Avalon agent", true],
  ["plain T3 Code", false],
] as const)(
  "%s: a helper task starts only on a model agents may run on, and is offered only those",
  ([_who, avalon]) => {
    const started: Array<unknown> = [];
    let settings: Parameters<Effect.Success<typeof McpProvidersOffered>>[0];
    const providers = [
      inventedProvider("claudeAgent", "claudeAgent", ["invented-quill", "invented-moth"]),
      inventedProvider("codex", "codex", ["invented-lark"]),
      inventedProvider("cursor", "cursor", ["invented-finch"]),
    ];
    const handlers = McpToolAccess.toLayer(Delegation, {
      delegate_task: McpToolAccess.reads(({ target }) =>
        Effect.sync(() => started.push(target ?? null)).pipe(Effect.as({ ran: "started" })),
      ),
      orchestrator_capabilities: McpToolAccess.reads(() =>
        Effect.gen(function* () {
          const offered = yield* (yield* McpProvidersOffered)(settings, providers);
          return { models: offered.flatMap((one) => one.models.map((model) => model.slug)) };
        }),
      ),
    });
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      settings = yield* (yield* ServerSettings.ServerSettingsService).getSettings;
      const call = (name: string, args: object) =>
        server.callTool({ name, arguments: args }).pipe(
          Effect.provideService(McpSchema.McpServerClient, client),
          Effect.provideService(McpInvocationContext, {
            ...caller,
            thread: {
              ...caller.thread!,
              providerInstanceId: ProviderInstanceId.make("claudeAgent"),
            },
          }),
          Effect.map((result) => JSON.stringify(result)),
          Effect.catch((error) => Effect.succeed(JSON.stringify(error))),
        );
      const refused = [
        { model: "invented-sparrow" },
        { model: "invented-moth" },
        { providerInstanceId: "codex", model: "invented-sparrow" },
        { providerInstanceId: "cursor", model: "invented-finch" },
      ];
      const admitted = [
        undefined,
        { model: "quill" },
        { providerInstanceId: "claudeAgent" },
        { providerInstanceId: "codex", model: "invented-lark" },
      ];
      for (const target of refused) {
        const answer = yield* call("delegate_task", { task: "Invented: review", target });
        if (avalon)
          assert.include(answer, "Avalon Flow didn't start this task", JSON.stringify(target));
        else assert.include(answer, "started");
      }
      // Nothing started for a refused call: no thread, card or run follows a handler never run.
      assert.lengthOf(started, avalon ? 0 : refused.length);
      for (const target of admitted)
        assert.include(
          yield* call("delegate_task", { task: "Invented: review", ...(target ? { target } : {}) }),
          "started",
        );
      assert.include(
        yield* call("orchestrator_capabilities", {}),
        avalon
          ? JSON.stringify({ models: ["invented-quill", "invented-lark"] })
          : JSON.stringify({
              models: ["invented-quill", "invented-moth", "invented-lark", "invented-finch"],
            }),
      );
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          McpHttpServer.toolkitRegistration(Delegation, handlers),
          avalon ? AvalonToolGate.helperModels : Layer.empty,
        ).pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(
            ServerSettings.layerTest({
              providerModelPreferences: { claudeAgent: { hiddenModels: ["invented-moth"] } },
            } as never),
          ),
          Layer.provideMerge(
            Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed(providers) }),
          ),
        ),
      ),
    );
  },
);

it.effect(
  "registerToolkit drops undefined keys inside untyped results while leaving typed fields and class instances alone",
  () => {
    const UntypedTools = Toolkit.make(
      Tool.make("untyped_result", {
        description: "Invented: returns nested undefined keys inside untyped fields.",
        success: Schema.Struct({
          typed: Schema.optional(Schema.String),
          when: Schema.DateTimeUtc,
          payload: Schema.optional(Schema.Unknown),
          record: Schema.Record(Schema.String, Schema.Unknown),
        }),
        failure: OrchestratorMcpFailure,
        failureMode: "return",
      }),
      Tool.make("untyped_instance", {
        description: "Invented: returns a class instance inside an untyped field.",
        success: Schema.Struct({ payload: Schema.Unknown }),
        failure: OrchestratorMcpFailure,
        failureMode: "return",
      }),
    );
    class OpaqueBox {
      readonly kept = 1;
      readonly dropped = undefined;
    }
    const untypedHandlers = McpToolAccess.toLayer(UntypedTools, {
      untyped_result: McpToolAccess.reads(() =>
        Effect.succeed({
          typed: undefined,
          when: DateTime.makeUnsafe("2026-12-15T00:00:00Z"),
          payload: {
            kept: "ok",
            dropped: undefined,
            zero: 0,
            empty: "",
            no: false,
            nothing: null,
            items: [
              { id: "a", latest: undefined },
              { id: "b", latest: "ran" },
            ],
          },
          record: {
            name: "Invented Co",
            missing: undefined,
            nested: { a: 1, b: undefined },
          },
        }),
      ),
      untyped_instance: McpToolAccess.reads(() =>
        Effect.succeed({ payload: { box: new OpaqueBox() } }),
      ),
    });
    return Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const call = (name: string) =>
        server
          .callTool({ name, arguments: {} })
          .pipe(
            Effect.provideService(McpSchema.McpServerClient, client),
            Effect.provideService(McpInvocationContext, caller),
          );

      const ok = yield* call("untyped_result");
      assert.isFalse(ok.isError, JSON.stringify(ok.content));
      const body = ok.structuredContent as {
        typed: unknown;
        when: unknown;
        payload: Record<string, unknown> & { items: Array<Record<string, unknown>> };
        record: Record<string, unknown> & { nested: Record<string, unknown> };
      };
      assert.strictEqual(body.typed, null);
      assert.strictEqual(body.when, "2026-12-15T00:00:00.000Z");
      assert.deepStrictEqual(body.payload, {
        kept: "ok",
        zero: 0,
        empty: "",
        no: false,
        nothing: null,
        items: [{ id: "a" }, { id: "b", latest: "ran" }],
      });
      assert.isFalse(Object.hasOwn(body.payload, "dropped"));
      assert.isFalse(Object.hasOwn(body.payload.items[0]!, "latest"));
      assert.deepStrictEqual(body.record, { name: "Invented Co", nested: { a: 1 } });
      assert.isFalse(Object.hasOwn(body.record, "missing"));
      assert.isFalse(Object.hasOwn(body.record.nested, "b"));

      const instance = yield* call("untyped_instance");
      assert.isTrue(instance.isError);
    }).pipe(
      Effect.provide(
        registerToolkit(UntypedTools, untypedHandlers).pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
        ),
      ),
    );
  },
);
