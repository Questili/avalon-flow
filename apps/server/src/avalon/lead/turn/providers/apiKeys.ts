import {
  type AVALON_API_KEY_DRIVERS,
  supportsAvalonApiKey,
  AVALON_PROVIDER_KEY,
  AVALON_PROVIDER_URL,
  validProviderBaseUrl,
} from "@t3tools/contracts/avalonProviders";
import { TextGenerationError } from "@t3tools/contracts/git";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderSetupError } from "@t3tools/contracts/providerSetup";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  AnyProviderDriver,
  ProviderDriverCreateInput,
  ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import { ProviderAdapterOpenSessionError } from "@t3tools/provider-core/server/ProviderAdapter";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { withVendorCliInstallPath } from "@t3tools/provider-core/server/instanceEnvironment";
import { vendorCliSupported } from "@t3tools/shared/vendorCliInstall";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { agentFenceSwitchedOn } from "../../../fence/switch.ts";
import * as ServerConfig from "../../../../config.ts";

const native = {
  claudeAgent: ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"],
  codex: ["OPENAI_API_KEY", "OPENAI_BASE_URL"],
  antigravity: ["GEMINI_API_KEY", "GOOGLE_GEMINI_BASE_URL"],
  opencode: ["OPENCODE_API_KEY", "OPENCODE_BASE_URL"],
} satisfies Record<(typeof AVALON_API_KEY_DRIVERS)[number], readonly [string, string]>;

export const needsKey = "Avalon Flow uses API keys only. Add an API key in AI accounts.";
const filtered =
  /^(?:ANTHROPIC_|CLAUDE_|CODEX_|OPENAI_|GOOGLE_|GEMINI_|AGY_|OPENCODE_|T3CODE_CODEX_|AVALON_PROVIDER_|XDG_(?:CONFIG|DATA|CACHE|STATE)_HOME$)/i;
const clean = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(env).filter(([name]) => !filtered.test(name)));

export function providerThreadEnvironment(base: NodeJS.ProcessEnv, thread: NodeJS.ProcessEnv) {
  return { ...base, ...(base.AVALON_PROVIDER_KEY_MODE === "1" ? clean(thread) : thread) };
}

export function openCodeKeyEnvironment(key: string, baseUrl: string) {
  return {
    OPENCODE_API_KEY: key,
    OPENCODE_BASE_URL: baseUrl || "https://opencode.ai/zen/v1",
    OPENCODE_DISABLE_PROJECT_CONFIG: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      enabled_providers: ["opencode"],
      provider: {
        opencode: {
          options: {
            apiKey: "{env:OPENCODE_API_KEY}",
            baseURL: "{env:OPENCODE_BASE_URL}",
          },
        },
      },
    }),
  };
}

// No secret in argv. A named provider forces app-server and exec to use the key even if
// a user has logged in with ChatGPT or set a different default in config.toml.
function codexArgs(baseUrl: string) {
  return [
    'model_provider="avalon_api"',
    'model_providers.avalon_api={name="OpenAI",wire_api="responses",requires_openai_auth=false,env_key="OPENAI_API_KEY",base_url=' +
      JSON.stringify(baseUrl || "https://api.openai.com/v1") +
      "}",
    'cli_auth_credentials_store="file"',
  ]
    .map((value) => "-c " + JSON.stringify(value))
    .join(" ");
}

type Input = ProviderDriverCreateInput<Readonly<Record<string, unknown>>>;
function keyLaunch(
  driver: string,
  input: Input,
  host: NodeJS.ProcessEnv,
  home: string,
  only: boolean,
) {
  if (!supportsAvalonApiKey(driver)) return;
  const [keyName, urlName] = native[driver];
  const instance = Object.fromEntries(input.environment.map(({ name, value }) => [name, value]));
  const saved = instance[AVALON_PROVIDER_KEY]?.trim();
  if (!only && !saved) return;
  const config = input.config;
  const nativeKey =
    driver === "antigravity" &&
    config.authMethod === "gemini-api-key" &&
    typeof config.apiKey === "string"
      ? config.apiKey
      : undefined;
  const endpoint =
    (saved ? instance[AVALON_PROVIDER_URL] : (instance[urlName] ?? host[urlName]))?.trim() ?? "";
  const issue = !validProviderBaseUrl(endpoint)
    ? "Use an HTTPS base URL without credentials, query or fragment."
    : !validProviderBaseUrl(endpoint, agentFenceSwitchedOn(host))
      ? "The agent fence requires an HTTPS URL with a public domain name on port 443."
      : undefined;
  // A host can enable the fence after a key was saved. Keep its editor available,
  // but never send the key to the default endpoint in place of its original one.
  const key = issue
    ? ""
    : ((saved || nativeKey || (instance[keyName] ?? host[keyName]))?.trim() ?? "");
  const url = issue ? "" : endpoint;
  const base = { ...clean(host), ...clean(instance), AVALON_PROVIDER_KEY_MODE: "1" };
  const env = {
    ...base,
    ...(key ? { [keyName]: key } : {}),
    ...(url ? { [urlName]: url } : {}),
  };
  switch (driver) {
    case "claudeAgent":
      return {
        key,
        issue,
        config: { ...config, homePath: home, launchArgs: "" },
        env: { ...env, CLAUDE_CONFIG_DIR: home, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
      };
    case "codex":
      return {
        key,
        issue,
        config: {
          ...config,
          setupMode: "existing",
          homePath: home,
          shadowHomePath: "",
          launchArgs: codexArgs(url),
        },
        env: {
          // Some CLI helpers overlay the parent environment. Explicit deletions survive that merge.
          ...Object.fromEntries(
            Object.keys(host)
              .filter((name) => filtered.test(name))
              .map((name) => [name, undefined]),
          ),
          ...env,
          CODEX_HOME: home,
        },
      };
    case "antigravity":
      return {
        key,
        issue,
        config: {
          ...config,
          authMethod: "gemini-api-key",
          apiKey: key,
          gcpProject: "",
          gcpLocation: "",
        },
        env: { ...env, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" },
      };
    case "opencode":
      return {
        key,
        issue,
        config: { ...config, serverUrl: "", serverPassword: "" },
        env: {
          ...base,
          HOME: home,
          USERPROFILE: home,
          XDG_CONFIG_HOME: home,
          XDG_DATA_HOME: home,
          XDG_CACHE_HOME: home,
          XDG_STATE_HOME: home,
          ...openCodeKeyEnvironment(key, url),
        },
      };
  }
}

function keyAuth(instanceId: ProviderInstanceId, only: boolean): ProviderAuthController {
  const refuse = () =>
    Effect.fail(
      new ProviderSetupError({
        instanceId,
        operation: "start",
        detail: only ? needsKey : "Remove the API key before signing in.",
      }),
    );
  return {
    start: refuse,
    complete: refuse,
    respond: refuse,
    cancel: refuse,
    logout: refuse,
    importProfile: refuse,
    reconnectProfile: refuse,
    subscribe: () =>
      Stream.succeed({
        instanceId,
        phase: "idle",
        flowId: null,
        authorizationUrl: null,
        expiresAt: null,
        message: null,
        methods: [],
      }),
  };
}

function account(
  instance: ProviderInstance,
  mode: NonNullable<NonNullable<ServerProvider["setup"]>["apiKey"]>,
  canInstall: boolean,
  only: boolean,
  fenced: boolean,
  refusal = needsKey,
): ProviderInstance {
  const { snapshot, snapshotForCwd, driverKind, instanceId } = instance;
  const keyMode = mode !== "optional";
  const missing = mode === "required";
  const denied = (value: ServerProvider) =>
    missing ||
    (keyMode &&
      (value.auth.subscriptionSharing ||
        (value.auth.email !== undefined && value.auth.type !== "gemini-api-key") ||
        (value.auth.type !== undefined &&
          !["apiKey", "customEndpoint", "gemini-api-key"].includes(value.auth.type))));
  const stamp = <S extends ServerProvider>(value: S): S => ({
    ...value,
    setup: {
      ...value.setup,
      apiKey: mode,
      ...(fenced ? { fenced: true } : {}),
      canAuthenticate: !keyMode && !!instance.auth,
      canInstall: canInstall && (value.setup?.canInstall ?? driverKind === "opencode"),
    },
    ...(keyMode
      ? {
          auth: {
            status: denied(value)
              ? "unauthenticated"
              : value.status === "ready"
                ? "authenticated"
                : value.auth.status,
            type: "apiKey",
            canLogout: false,
          },
          usageLimits: undefined,
        }
      : {}),
    ...(denied(value) && value.enabled && value.installed
      ? { status: "warning", message: refusal, models: [], supportsTextGeneration: false }
      : {}),
  });
  const permitted = Effect.map(snapshot.getSnapshot, (value) => !denied(value));
  const generation = instance.textGeneration;
  const guarded = <A>(run: () => Effect.Effect<A, TextGenerationError>) =>
    Effect.flatMap(permitted, (ok) =>
      ok
        ? run()
        : Effect.fail(new TextGenerationError({ operation: "authenticate", detail: refusal })),
    );
  return {
    ...instance,
    ...(keyMode || !instance.auth ? { auth: keyAuth(instanceId, only) } : {}),
    ...(keyMode
      ? {
          orchestrationAdapter: {
            ...instance.orchestrationAdapter,
            openSession: (input) =>
              Effect.flatMap(permitted, (ok) =>
                ok
                  ? instance.orchestrationAdapter.openSession(input)
                  : Effect.fail(
                      new ProviderAdapterOpenSessionError({
                        driver: driverKind,
                        providerSessionId: input.providerSessionId,
                        requiresSignIn: true,
                        cause: refusal,
                      }),
                    ),
              ),
          },
          textGeneration: {
            ...(generation.generateStructuredText
              ? {
                  generateStructuredText: (input) =>
                    guarded(() => generation.generateStructuredText!(input)),
                }
              : {}),
            generateCommitMessage: (input) =>
              guarded(() => generation.generateCommitMessage(input)),
            generatePrContent: (input) => guarded(() => generation.generatePrContent(input)),
            generateThreadTitle: (input) => guarded(() => generation.generateThreadTitle(input)),
            generateReviewGuide: (input) => guarded(() => generation.generateReviewGuide(input)),
            generateBranchName: (input) => guarded(() => generation.generateBranchName(input)),
            generateTranscriptionPostProcessing: (input) =>
              guarded(() => generation.generateTranscriptionPostProcessing(input)),
          },
        }
      : {}),
    snapshot: {
      ...snapshot,
      getSnapshot: Effect.map(snapshot.getSnapshot, stamp),
      refresh: Effect.map(snapshot.refresh, stamp),
      streamChanges: Stream.map(snapshot.streamChanges, stamp),
    },
    ...(snapshotForCwd
      ? { snapshotForCwd: (cwd: string) => Effect.map(snapshotForCwd(cwd), stamp) }
      : {}),
  };
}

// Apply before the driver captures its environment. Probes, lazy adapters and background
// generation must all see the same isolated profile and the same credential.
export function withProviderAccounts<R>(
  drivers: readonly AnyProviderDriver<R>[],
  only: boolean,
): readonly AnyProviderDriver<R | Path.Path | FileSystem.FileSystem | ServerConfig.ServerConfig>[] {
  return drivers.map((driver) => {
    const kind = driver.driverKind;
    if (!supportsAvalonApiKey(kind)) return driver;
    return {
      ...driver,
      create: Effect.fn("AvalonProviderAccount.create")(function* (input: Input) {
        const platform = yield* HostProcess.Platform;
        const arch = yield* HostProcess.Architecture;
        const supported = vendorCliSupported(platform, arch);
        const binary = String(input.config.binaryPath ?? "").trim();
        const canInstall =
          supported &&
          (kind !== "opencode" || ((!binary || binary === "opencode") && !input.config.serverUrl));
        const host = yield* withVendorCliInstallPath(
          yield* HostProcess.Environment,
          undefined,
          kind === "opencode",
        );
        const fenced = agentFenceSwitchedOn(host);
        const path = yield* Path.Path;
        const home = path.join(
          (yield* ServerConfig.ServerConfig).stateDir,
          "provider-keys",
          kind,
          Buffer.from(input.instanceId).toString("hex"),
        );
        const launch = keyLaunch(kind, input, host, home, only);
        if (!launch) {
          const instance = yield* driver
            .create(input)
            .pipe(Effect.provideService(HostProcess.Environment, host));
          return account(instance, "optional", canInstall, only, fenced);
        }
        const failed = (detail: string) =>
          new ProviderDriverError({ driver: kind, instanceId: input.instanceId, detail });
        yield* (yield* FileSystem.FileSystem)
          .makeDirectory(home, { recursive: true, mode: 0o700 })
          .pipe(Effect.mapError(() => failed("Could not prepare the private API key profile.")));
        const instance = yield* driver
          .create({
            ...input,
            environment: [],
            config: launch.config,
            usageAccess: Effect.succeed(false),
          })
          .pipe(Effect.provideService(HostProcess.Environment, launch.env));
        return account(
          instance,
          launch.key ? "configured" : "required",
          canInstall,
          only,
          fenced,
          launch.issue,
        );
      }),
    };
  });
}
