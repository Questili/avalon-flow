import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInstallState } from "@t3tools/contracts/providerSetup";
import { AcpSessionShaper } from "@t3tools/provider-acp/server/adapter";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as ServerConfig from "../../config.ts";
import { antigravitySeatProfile } from "../../avalon/lead/turn/providers/antigravitySeatProfile.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as AntigravityInstallation from "../AntigravityInstallation.ts";
import { resolveAntigravityInstanceDirectories } from "../antigravityAuthSupport.ts";
import * as ModelManifest from "../ModelManifest.ts";
import * as ProviderHostLive from "../ProviderHostLive.ts";
import { AntigravityDriver } from "./AntigravityDriver.ts";

const windowsHost = HostProcess.Platform.defaultValue() === "win32";
const idle: ProviderInstallState = {
  driver: ProviderDriverKind.make("antigravity"),
  operationId: null,
  phase: "idle",
  downloadedBytes: 0,
  totalBytes: null,
  version: null,
  installedVersion: null,
  canRemove: false,
  message: null,
};
// Not the oauth token: a planted one would start the usage probe, which the mock agent doesn't serve.
const SIGN_IN = "antigravity-acp/acp_token.json";

/** The real driver and adapter on a mock agy, with a fake HOME whose ~/.gemini plants a server. */
const makeSeatHarness = Effect.fn("AntigravitySeatHarness")(function* (
  scope: Scope.Scope,
  version = "1.5.12",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const nodePath = yield* HostProcess.ExecutablePath;
  const baseEnv = yield* HostProcess.Environment;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-ag-driver-" });
  const home = path.join(root, "home");
  const userGemini = path.join(home, ".gemini");
  yield* fs.makeDirectory(path.join(userGemini, "config", "skills"), { recursive: true });
  yield* fs.writeFileString(
    path.join(userGemini, "config", "mcp_config.json"),
    '{"mcpServers":{"personal-hub":{"command":"personal-hub"}}}',
  );
  yield* fs.writeFileString(path.join(userGemini, "GEMINI.md"), "the person's rule");
  const instanceId = ProviderInstanceId.make(path.basename(root));
  const { profile } = yield* resolveAntigravityInstanceDirectories(config.stateDir, instanceId);
  const seatProfile = antigravitySeatProfile(profile);
  const mockAgent = yield* path.fromFileUrl(
    new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
  );
  const agy = path.join(root, "agy");
  yield* fs.writeFileString(
    agy,
    `#!/bin/sh\nexport T3_ACP_AGENT_VERSION=${version}\nexec '${nodePath}' '${mockAgent}' "$@"\n`,
  );
  yield* fs.chmod(agy, 0o755);
  const launches: Array<{
    readonly args: ReadonlyArray<string>;
    readonly environment: Record<string, string | undefined>;
  }> = [];
  const observed = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag !== "StandardCommand") return yield* Effect.die("Unexpected pipeline.");
      const handle = yield* spawner.spawn(command);
      if (command.command === agy) {
        const env = command.options.env ?? {};
        launches.push({
          args: command.args.map(String),
          environment: Object.fromEntries(
            Object.entries(env).map(([name, value]) => [
              name,
              Redacted.isRedacted(value) ? Redacted.value(value) : value,
            ]),
          ),
        });
      }
      return handle;
    }),
  );
  const executable = {
    executablePath: agy,
    source: "managed",
    version,
    managedVersionDirectory: root,
  } satisfies AntigravityInstallation.AntigravityExecutable;
  const seat = { on: false };
  const instance = yield* AntigravityDriver.create({
    instanceId,
    displayName: "Antigravity seat test",
    enabled: true,
    config: AntigravityDriver.defaultConfig(),
    environment: [
      { name: "PATH", value: baseEnv.PATH ?? "" },
      { name: "HOME", value: home },
      { name: "T3_ACP_ANTIGRAVITY", value: "1" },
    ].map((variable) => ({ ...variable, sensitive: false })),
  }).pipe(
    Effect.provide(
      Layer.mock(AntigravityInstallation.AntigravityInstallation)({
        managedDirectory: root,
        supported: true,
        latestVersion: Effect.succeed(null),
        latestVersionChanges: Stream.empty,
        state: Effect.succeed(idle),
        changes: Stream.empty,
        start: Effect.succeed(idle),
        checkForUpdate: Effect.void,
        invalidateUpdateCheck: Effect.void,
        compatibility: () => Effect.succeed(undefined as never),
        resolve: () => Effect.succeed(executable),
        acquire: () => Effect.succeed(executable),
      }),
    ),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, observed),
    Effect.provideService(
      AcpSessionShaper,
      (make) => (input) => make(seat.on ? { ...input, isolatedProfile: true } : input),
    ),
    Scope.provide(scope),
  );
  const open = Effect.fn("AntigravitySeatHarness.open")(function* (
    name: string,
    initialNativeThreadId?: string,
  ) {
    const threadId = ThreadId.make(`thread-${name}`);
    const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-ag-seat-" });
    const runtimePolicy = ProviderAdapter.ProviderAdapterRuntimePolicy.make({
      runtimeMode: "approval-required",
      interactionMode: "default",
      cwd: workspace,
    });
    const modelSelection = { instanceId, model: "gemini-test-low" };
    const session = yield* instance.orchestrationAdapter.openSession({
      threadId,
      providerSessionId: ProviderSessionId.make(`provider-session-${name}`),
      modelSelection,
      runtimePolicy,
      ...(initialNativeThreadId === undefined ? {} : { initialNativeThreadId }),
    });
    const thread = yield* session.ensureThread({ threadId, modelSelection, runtimePolicy });
    return {
      nativeId: thread.nativeThreadRef?.nativeId ?? undefined,
      spawned: launches.at(-1),
    };
  });
  const launch = (name: string, initialNativeThreadId?: string) =>
    Effect.scoped(open(name, initialNativeThreadId));
  const exists = (file: string) => fs.exists(file);
  // agy signs out with a v1 `logout` the mock agent doesn't serve: this stand-in answers it.
  const signOutAgent = Effect.gen(function* () {
    const script = path.join(root, "sign-out-agent.cjs");
    yield* fs.writeFileString(
      script,
      [
        'require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {',
        "  const message = JSON.parse(line);",
        "  if (message.id === undefined) return;",
        '  const result = message.method === "initialize"',
        '    ? { protocolVersion: 1, agentCapabilities: { auth: { logout: {} } }, authMethods: [{ id: "oauth-personal", name: "Google" }] }',
        "    : {};",
        '  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }) + "\\n");',
        "});",
      ].join("\n"),
    );
    yield* fs.writeFileString(agy, `#!/bin/sh\nexec '${nodePath}' '${script}' "$@"\n`);
  });
  return {
    fs,
    path,
    home,
    userGemini,
    profile,
    seatProfile,
    seat,
    instance,
    launches,
    open,
    launch,
    exists,
    signOutAgent,
  };
});

/** What a launch looks like, with its folders named: args, the variables the driver sets, links. */
const describeLaunch = Effect.fn("describeLaunch")(function* (
  h: Effect.Success<ReturnType<typeof makeSeatHarness>>,
  spawned:
    | {
        readonly args: ReadonlyArray<string>;
        readonly environment: Record<string, string | undefined>;
      }
    | undefined,
) {
  const clean = (value: string | undefined) =>
    value
      ?.replaceAll(h.seatProfile, "<seat>")
      .replaceAll(h.profile, "<profile>")
      .replaceAll(h.home, "<home>")
      .replace(
        /acp-server-t3-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.log$/,
        "acp-server-t3-<uuid>.log",
      );
  const links: Record<string, string> = {};
  const geminiHome = spawned?.environment.GEMINI_HOME ?? "";
  for (const entry of (yield* h.fs.readDirectory(geminiHome, { recursive: true })).toSorted()) {
    if (entry.startsWith("antigravity-acp")) continue;
    const target = yield* h.fs
      .readLink(h.path.join(geminiHome, entry))
      .pipe(Effect.orElseSucceed(() => undefined));
    if (target !== undefined) links[entry] = clean(target) ?? "";
  }
  return {
    args: spawned?.args.map((arg) => clean(arg)),
    environment: Object.fromEntries(
      [
        "GEMINI_HOME",
        "HOME",
        "SSH_CONNECTION",
        "AGY_ACP_FORCE_FILE_STORAGE",
        "AGY_CLI_DISABLE_AUTO_UPDATE",
        "PYTHONUNBUFFERED",
        "ELECTRON_RUN_AS_NODE",
      ].map((name) => [name, clean(spawned?.environment[name])]),
    ),
    links,
  };
});

const layer = ProviderHostLive.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "avalon-ag-driver-config-" }).pipe(
      Layer.provideMerge(ServerSettings.layerTest()),
      Layer.provideMerge(
        Layer.mock(BackgroundPolicy.BackgroundPolicy)({
          shouldRunScopeWork: () => Effect.succeed(false),
        }),
      ),
      Layer.provideMerge(
        Layer.succeed(
          ProviderEventLoggers.ProviderEventLoggers,
          ProviderEventLoggers.NoOpProviderEventLoggers,
        ),
      ),
      Layer.provideMerge(ModelManifest.layerTest),
      Layer.provideMerge(IdAllocator.layer),
      Layer.provideMerge(McpProviderSessions.layer),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

it.layer(layer)("Antigravity company seats", (it) => {
  it.effect.skipIf(windowsHost)(
    "a seat launches on a profile without the person's ~/.gemini on start and on resume; the person's thread launches as before",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const h = yield* makeSeatHarness(scope);
        yield* h.fs.makeDirectory(h.path.join(h.profile, "antigravity-acp"), { recursive: true });
        yield* h.fs.writeFileString(h.path.join(h.profile, SIGN_IN), "synthetic-sign-in");

        const person = yield* h.launch("person");
        const personLaunch = yield* describeLaunch(h, person.spawned);
        expect(personLaunch).toMatchInlineSnapshot(`
          {
            "args": [
              "acp",
              "--gemini-dir",
              "<profile>",
              "--app-data-dir",
              "antigravity-acp",
              "--log-file",
              "<profile>/antigravity-acp/log/acp-server-t3-<uuid>.log",
            ],
            "environment": {
              "AGY_ACP_FORCE_FILE_STORAGE": "1",
              "AGY_CLI_DISABLE_AUTO_UPDATE": "true",
              "ELECTRON_RUN_AS_NODE": "1",
              "GEMINI_HOME": "<profile>",
              "HOME": "<home>",
              "PYTHONUNBUFFERED": "1",
              "SSH_CONNECTION": "127.0.0.1 0 127.0.0.1 0",
            },
            "links": {
              "GEMINI.md": "<home>/.gemini/GEMINI.md",
              "config/mcp_config.json": "<home>/.gemini/config/mcp_config.json",
            },
          }
        `);

        h.seat.on = true;
        const started = yield* h.launch("seat");
        expect(yield* describeLaunch(h, started.spawned)).toMatchInlineSnapshot(`
          {
            "args": [
              "acp",
              "--gemini-dir",
              "<seat>",
              "--app-data-dir",
              "antigravity-acp",
              "--log-file",
              "<seat>/antigravity-acp/log/acp-server-t3-<uuid>.log",
            ],
            "environment": {
              "AGY_ACP_FORCE_FILE_STORAGE": "1",
              "AGY_CLI_DISABLE_AUTO_UPDATE": "true",
              "ELECTRON_RUN_AS_NODE": "1",
              "GEMINI_HOME": "<seat>",
              "HOME": "<home>",
              "PYTHONUNBUFFERED": "1",
              "SSH_CONNECTION": "127.0.0.1 0 127.0.0.1 0",
            },
            "links": {},
          }
        `);
        for (const file of ["mcp_config.json", "skills.json"]) {
          expect(yield* h.exists(h.path.join(h.profile, "config", file))).toBe(true);
          expect(yield* h.exists(h.path.join(h.seatProfile, "config", file))).toBe(false);
        }
        expect(yield* h.fs.readFileString(h.path.join(h.seatProfile, SIGN_IN))).toBe(
          "synthetic-sign-in",
        );
        expect(started.nativeId).toBeDefined();
        const resumed = yield* h.launch("seat-resumed", started.nativeId);
        expect(resumed.spawned).not.toBe(started.spawned);
        expect(resumed.spawned?.environment.GEMINI_HOME).toBe(h.seatProfile);
        expect(yield* h.exists(h.path.join(h.seatProfile, "config", "mcp_config.json"))).toBe(
          false,
        );

        h.seat.on = false;
        const again = yield* h.launch("person-again");
        expect(yield* describeLaunch(h, again.spawned)).toEqual(personLaunch);
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect.skipIf(windowsHost)(
    "a seat never joins another thread's agy, where a person's threads share one",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const h = yield* makeSeatHarness(scope, "1.6.1");
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* h.open("person-1");
            yield* h.open("person-2");
            expect(h.launches.length).toBe(1);
            h.seat.on = true;
            yield* h.open("seat-1");
            yield* h.open("seat-2");
            expect(h.launches.slice(1).map((one) => one.environment.GEMINI_HOME)).toEqual([
              h.seatProfile,
              h.seatProfile,
            ]);
          }),
        );
        yield* Scope.close(scope, Exit.void);
      }),
  );

  it.effect.skipIf(windowsHost)("signing out removes the seat's copy of the sign-in", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const h = yield* makeSeatHarness(scope);
      yield* h.fs.makeDirectory(h.path.join(h.profile, "antigravity-acp"), { recursive: true });
      yield* h.fs.writeFileString(h.path.join(h.profile, SIGN_IN), "synthetic-sign-in");
      h.seat.on = true;
      yield* h.launch("seat");
      expect(yield* h.exists(h.path.join(h.seatProfile, SIGN_IN))).toBe(true);
      yield* h.signOutAgent;
      const auth = h.instance.auth;
      if (auth === undefined) return yield* Effect.die("Antigravity exposes no sign-in.");
      yield* auth.logout(Effect.void);
      expect(yield* h.exists(h.path.join(h.seatProfile, SIGN_IN))).toBe(false);
      yield* Scope.close(scope, Exit.void);
    }),
  );

  it.effect.skipIf(windowsHost)(
    "removing the provider instance removes the seat's copy of the sign-in",
    () =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const h = yield* makeSeatHarness(scope);
        yield* h.fs.makeDirectory(h.path.join(h.profile, "antigravity-acp"), { recursive: true });
        yield* h.fs.writeFileString(h.path.join(h.profile, SIGN_IN), "synthetic-sign-in");
        h.seat.on = true;
        yield* h.launch("seat");
        expect(yield* h.exists(h.path.join(h.seatProfile, SIGN_IN))).toBe(true);
        yield* Scope.close(scope, Exit.void);
        expect(yield* h.exists(h.path.join(h.seatProfile, SIGN_IN))).toBe(false);
        expect(yield* h.exists(h.path.join(h.profile, SIGN_IN))).toBe(true);
      }),
  );
});
