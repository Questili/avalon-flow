import { dormantLeadDependencies } from "./lead/layer.testkit.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as AvalonTriggerSink from "./triggers/AvalonTriggerSink.ts";
import { expectTypeOf } from "vite-plus/test";
import { layerWsRpc } from "../ws.ts";
import { assert, it } from "@effect/vitest";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonAgentId, AvalonChatRpcs, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonPushToken } from "@t3tools/contracts/avalonPush";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AuthSessionId,
  CommandId,
  ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RpcScopeAuthorization, WsRpcGroup, WS_METHODS } from "@t3tools/contracts/rpc";
import * as Context from "effect/Context";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Avalon from "./layer.ts";
import { layerServerSettings } from "../server.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as NodeEvents from "node:events";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { ServerConfig } from "../config.ts";
import { beforeServing, exitOnSecondSignal, registry } from "./serverLayers.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { AvalonIdentity } from "./chat/AvalonIdentity.ts";
import { AvalonChatRepository } from "./chat/AvalonChatRepository.ts";
import { AvalonChatService } from "./chat/AvalonChatService.ts";
import { runAvalonMigrations } from "./persistence/AvalonMigrations.ts";
import * as Logger from "effect/Logger";
import { makeAvalonChatHandlers } from "./chat/rpcHandlers.ts";
import { makeAvalonPushHandlers } from "./push/rpcHandlers.ts";

const session = {
  sessionId: AuthSessionId.make("owner"),
  subject: "browser",
  method: "browser-session-cookie" as const,
  scopes: AuthStandardClientScopes,
};
const probe = WsRpcGroup.omit(
  ...[...WsRpcGroup.requests.keys()].filter(
    (
      tag,
    ): tag is Exclude<RpcGroup.Rpcs<typeof WsRpcGroup>["_tag"], typeof WS_METHODS.serverProbe> =>
      tag !== WS_METHODS.serverProbe,
  ),
);
// Each case is about Avalon's own "Avalon disabled" line; other services log at startup too.
const avalonDisabled = (logs: ReadonlyArray<unknown>) =>
  logs.filter(
    (message) =>
      Array.isArray(message) &&
      typeof message[0] === "string" &&
      message[0].startsWith("Avalon disabled"),
  );
const group = RpcGroup.make(...AvalonChatRpcs, ...probe.requests.values()).middleware(
  RpcScopeAuthorization,
);

it.effect.each(["identity", "defect", "unconfigured"] as const)(
  "contains %s startup and leaves non-Avalon RPCs working",
  (mode) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      if (mode === "identity") {
        yield* runAvalonMigrations();
        yield* sql`INSERT INTO avalon_orgs VALUES ('unrecoverable', 'Other', '1970-01-01T00:00:00.000Z')`;
      }
      const broken = new Proxy(sql, {
        apply() {
          throw new Error("private SQL defect");
        },
      });
      const logs: Array<unknown> = [];
      const avalon = yield* Avalon.AvalonServer.pipe(
        Effect.provide(
          Avalon.layer.pipe(
            Layer.provide(dormantLeadDependencies),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({ AVALON_ENABLED: mode !== "unconfigured" }),
              ),
            ),
            Layer.provide(Layer.succeed(SqlClient.SqlClient, mode === "identity" ? sql : broken)),
            Layer.provide(
              Logger.layer([
                Logger.make((entry) => {
                  logs.push(entry.message);
                }),
              ]),
            ),
          ),
        ),
      );
      assert.strictEqual(avalonDisabled(logs).length, mode === "unconfigured" ? 0 : 1);
      if (mode === "identity")
        assert.include(JSON.stringify(avalonDisabled(logs)), "restore the reserved identity");
      if (mode === "defect")
        assert.include(JSON.stringify(avalonDisabled(logs)), "private SQL defect");
      assert.isTrue(Option.isNone(avalon.services));
      const handlers = yield* makeAvalonChatHandlers(session).pipe(
        Effect.provideService(Avalon.AvalonServer, avalon),
      );
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.merge(
            group.toLayer({ ...handlers, "server.probe": () => Effect.succeed({}) }),
            RpcAuthorization.layer(AuthStandardClientScopes),
          ),
        ),
      );
      assert.deepStrictEqual(yield* client["server.probe"]({}), {});
      assert.include(yield* client["avalon.orgs.list"]({}).pipe(Effect.flip), {
        reason: "disabled",
        message: "Avalon Flow is not running on this host.",
      });
      const push = yield* makeAvalonPushHandlers(session).pipe(
        Effect.provideService(Avalon.AvalonServer, avalon),
      );
      const device = { orgId: AvalonOrgId.make("org"), token: "a".repeat(64) as AvalonPushToken };
      assert.include(yield* push["avalon.push.unregisterDevice"](device).pipe(Effect.flip), {
        reason: "disabled",
      });
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it("retains concrete WS handler layer requirements with Avalon RPCs", () => {
  expectTypeOf<
    0 extends 1 & Layer.Services<ReturnType<typeof layerWsRpc>> ? true : false
  >().toEqualTypeOf<false>();
  expectTypeOf<
    Extract<Layer.Services<ReturnType<typeof layerWsRpc>>, Avalon.AvalonServer>
  >().toEqualTypeOf<never>();
});

it.effect.each(["disabled", "invalid", "failed"] as const)(
  "keeps the runtime contained when Avalon is %s",
  (mode) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const input: ThreadLaunch.ThreadLaunchInput = {
        commandId: CommandId.make("scheduled-task:task:webhook:delivery"),
        projectId: ProjectId.make("project"),
        title: "Scheduled",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          scheduledTaskId: ScheduledTaskId.make("task"),
          text: "Run",
          attachments: [],
        },
        createdBy: "system",
        creationSource: "server",
      };
      const rejected = new ThreadLaunch.ThreadLaunchError({
        operation: "dispatch-message",
        commandId: input.commandId,
        projectId: input.projectId,
        cause: new Error("inner launcher"),
      });
      const seen: ThreadLaunch.ThreadLaunchInput[] = [];
      const launch = (request: ThreadLaunch.ThreadLaunchInput) => {
        seen.push(request);
        return Effect.fail(rejected);
      };
      const sendToThread = () => Effect.die("management should not be called");
      const logs: Array<unknown> = [];
      const broken = new Proxy(sql, {
        apply() {
          throw new Error("Avalon Flow migration defect");
        },
      });
      const runtime = Layer.mergeAll(
        Avalon.layer.pipe(Layer.provide(dormantLeadDependencies)),
        AvalonTriggerSink.wrapTaskDispatch(
          Layer.mock(ThreadLaunch.ThreadLaunchService)({ launch }),
          Layer.mock(ThreadManagement.ThreadManagementService)({ sendToThread }),
        ),
      ).pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown(
              mode === "failed"
                ? { AVALON_ENABLED: true }
                : mode === "invalid"
                  ? { AVALON_ENABLED: "maybe" }
                  : {},
            ),
          ),
        ),
        Layer.provide(Layer.succeed(SqlClient.SqlClient, mode === "failed" ? broken : sql)),
        Layer.provide(
          Logger.layer([
            Logger.make((entry) => {
              logs.push(entry.message);
            }),
          ]),
        ),
      );
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* sql`SELECT name FROM sqlite_master WHERE name GLOB 'avalon_*' ORDER BY name`,
          [],
        );
        assert.isTrue(Option.isNone((yield* Avalon.AvalonServer).services));
        const launcher = yield* ThreadLaunch.ThreadLaunchService;
        const management = yield* ThreadManagement.ThreadManagementService;
        // Avalon off or failed still wraps dispatch, but only to refuse Avalon's own tasks.
        assert.strictEqual(yield* launcher.launch(input).pipe(Effect.flip), rejected);
        const avalonTask = ScheduledTaskId.make(
          `scheduled-task:${STORED_ID.prefix}schedule:org:sch-${mode}`,
        );
        const refused = yield* launcher
          .launch({
            ...input,
            commandId: CommandId.make(`scheduled-task:${avalonTask}:1:manual`),
            initialMessage: { ...input.initialMessage!, scheduledTaskId: avalonTask },
          })
          .pipe(Effect.flip);
        assert.include(String(refused.cause), "Avalon Flow scheduled task refused");
        assert.isDefined(management.sendToThread);
      }).pipe(Effect.provide(runtime));
      assert.deepStrictEqual(seen, [input]);
      assert.strictEqual(avalonDisabled(logs).length, mode === "disabled" ? 0 : 1);
      if (mode === "invalid")
        assert.include(JSON.stringify(avalonDisabled(logs)), "invalid AVALON_ENABLED");
      if (mode === "failed")
        assert.include(JSON.stringify(avalonDisabled(logs)), "Avalon Flow migration defect");
      assert.deepStrictEqual(
        yield* sql`SELECT name FROM sqlite_master WHERE name GLOB 'avalon_*' ORDER BY name`,
        [],
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("carries the running server's saved progress setting in a chat backlog", () =>
  Effect.gen(function* () {
    const { services } = yield* Avalon.AvalonServer;
    assert(Option.isSome(services));
    const { owner } = Context.get(services.value, AvalonIdentity);
    const repository = Context.get(services.value, AvalonChatRepository);
    const chats = Context.get(services.value, AvalonChatService);
    const agentId = AvalonAgentId.make("lead");
    yield* repository.insertAgent({
      orgId: owner.orgId,
      agentId,
      ownerPersonId: owner.personId,
      displayName: "Lead",
      role: "lead",
      createdAt: "1970-01-01T00:00:00.000Z",
    });
    const { chatId } = yield* chats.createDirect(owner, { orgId: owner.orgId, agentId });
    const settings = yield* ServerSettingsService;
    yield* settings.updateSettings({ avalonClearUpdatesAfterReply: true });

    const opened = yield* Stream.runHead(chats.subscribe(owner, { chatId }));
    assert(Option.isSome(opened));
    assert.strictEqual(opened.value._tag, "backlog");
    assert.propertyVal(opened.value, "clearUpdates", true);
  }).pipe(
    Effect.provide(
      Layer.merge(registry(layerServerSettings), layerServerSettings).pipe(
        Layer.provide(
          ServerEnvironment.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(layerServerSettings),
          ),
        ),
        Layer.provide(
          Layer.mock(HttpServer.HttpServer)({
            address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 43123),
          }),
        ),
        Layer.provide(dormantLeadDependencies),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
      ),
    ),
  ),
);

it.effect("the first stop signal leaves the clean stop running; a second exits at once", () =>
  Effect.gen(function* () {
    const hostOf = () => {
      const signals = new NodeEvents.EventEmitter();
      const exits: Array<number> = [];
      const clock = { now: 0 };
      const host = {
        on: (event: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void) =>
          signals.on(event, listener),
        off: (event: "SIGINT" | "SIGTERM", listener: (signal: NodeJS.Signals) => void) =>
          signals.off(event, listener),
        exit: (code: number) => void exits.push(code),
        now: () => clock.now,
      };
      return { signals, exits, clock, host };
    };
    const stopped = hostOf();
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Layer.build(exitOnSecondSignal(stopped.host));
        stopped.clock.now = 1_000;
        stopped.signals.emit("SIGTERM", "SIGTERM");
        assert.deepEqual(stopped.exits, []);
        // A reflex double Ctrl-C, or the same signal sent to the group, keeps the clean stop.
        stopped.clock.now = 1_300;
        stopped.signals.emit("SIGINT", "SIGINT");
        assert.deepEqual(stopped.exits, []);
        stopped.clock.now = 1_600;
        stopped.signals.emit("SIGINT", "SIGINT");
        assert.deepEqual(stopped.exits, [130]);
      }),
    );
    // Released, after a signal or without one, it leaves nothing listening.
    assert.deepEqual(stopped.signals.eventNames(), []);
    const ended = hostOf();
    yield* Effect.scoped(Layer.build(exitOnSecondSignal(ended.host)));
    assert.deepEqual(ended.signals.eventNames(), []);
  }),
);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeJson = Schema.decodeSync(Schema.fromJsonString(Schema.Unknown));

it.effect(
  "the first start after the rename, or after going back to before it, moves the app's own files",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { settingsPath, keybindingsConfigPath, stateDir } = yield* ServerConfig;
      const daily = (name: string) => path.join(stateDir, `${name}-cache-daily`);
      const accounts = {
        kinVerifyScript: { driver: "claude", kinSessionCarry: "theirs" },
      };
      yield* fs.writeFileString(
        settingsPath,
        encodeJson({
          kinSessionCarry: false,
          kinBackgroundModelSelection: { instanceId: "kinVerifyScript", model: "haiku" },
          kinSomethingElse: 1,
          providerInstances: accounts,
        }),
      );
      yield* fs.writeFileString(
        keybindingsConfigPath,
        '[{"key":"mod+j","command":"kin.switchList"},{"key":"mod+k","command":"script.kin.run"}]',
      );
      yield* Effect.scoped(Layer.build(beforeServing(Layer.empty)));
      assert.deepStrictEqual(decodeJson(yield* fs.readFileString(settingsPath)), {
        avalonSessionCarry: false,
        avalonBackgroundModelSelection: { instanceId: "kinVerifyScript", model: "haiku" },
        kinSomethingElse: 1,
        providerInstances: accounts,
      });
      assert.strictEqual(
        yield* fs.readFileString(keybindingsConfigPath),
        '[{"key":"mod+j","command":"avalon.switchList"},{"key":"mod+k","command":"script.kin.run"}]',
      );
      // Going back runs the old version, which makes its folder again beside today's.
      for (const [name, day] of [
        ["avalon", "2026-12-20"],
        ["kin", "2026-12-22"],
      ] as const) {
        yield* fs.makeDirectory(daily(name), { recursive: true });
        yield* fs.writeFileString(path.join(daily(name), "org"), day);
      }
      yield* Effect.scoped(Layer.build(beforeServing(Layer.empty)));
      assert.isFalse(yield* fs.exists(daily("kin")));
      assert.strictEqual(yield* fs.readFileString(path.join(daily("avalon"), "org")), "2026-12-22");
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest("/private/tmp", { prefix: "avalon-kin-settings-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);

it.effect("refuses an old replay database before starting live workers", () =>
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig;
    let starts = 0;
    const start = Effect.scoped(
      Layer.build(
        beforeServing(
          Layer.effectDiscard(
            Effect.sync(() => {
              starts++;
            }),
          ),
        ),
      ),
    );
    yield* start;
    // The second name is a copy's from before the rename.
    for (const seal of ["avalon_replay_seal", "kin_replay_seal"]) {
      yield* SqlClient.SqlClient.use(
        (sql) => sql`CREATE TABLE ${sql(seal)} (taken_at INTEGER)`,
      ).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })));
      assert.strictEqual((yield* Effect.flip(start))._tag, "RetiredSnapshot");
      yield* SqlClient.SqlClient.use((sql) => sql`DROP TABLE ${sql(seal)}`).pipe(
        Effect.provide(NodeSqliteClient.layer({ filename: dbPath })),
      );
    }
    assert.strictEqual(starts, 1);
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest("/private/tmp", { prefix: "avalon-host-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);
