import type { HookInput, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ServerConfig } from "../../../../config.ts";
import * as ClaudeAdapter from "../../../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import { hookDecision } from "../../../claudeConfinement.testkit.ts";
import type { Answer, Observed, ProviderFake } from "../conformance.testkit.ts";
import { claude } from "./claude.ts";

const Runner = ClaudeAdapter.ClaudeAgentSdkQueryRunner;

export const captureLeadingBlock = (
  input: ClaudeAdapter.ClaudeAgentSdkQueryOpenInput | undefined,
) => {
  const map = input?.makePromptMapper?.();
  if (map === undefined) return undefined;
  const { content } = map(ClaudeAdapter.makeClaudeUserMessage({ text: "Fixture prompt." })).message;
  const first = typeof content === "string" ? undefined : content[0];
  return first?.type === "text" ? first : undefined;
};

export const captureClaudeOptions = (
  { thread, cwd, model, environment, browserTools }: Parameters<ProviderFake["open"]>[0],
  toolLookup = true,
  request?: {
    readonly message: SDKUserMessage;
    readonly occupiedId?: string;
  },
  given: Partial<ClaudeAdapter.ClaudeAgentSdkQueryOptions> = {},
  install: typeof claude.install = claude.install,
) =>
  Effect.gen(function* () {
    const made = ClaudeAdapter.makeClaudeQueryOptions({
      modelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model,
      },
      nativeThreadId: "native",
      resume: false,
      cwd,
      attachmentsDir: "/attachments",
      environment,
      ...(browserTools === undefined ? {} : { browserToolsAvailable: browserTools }),
      // T3's own server, and one from T3's Tools settings.
      mcpServers: {
        ...(toolLookup
          ? { "t3-code": { type: "http" as const, url: "http://127.0.0.1:3773/avalon/mcp" } }
          : {}),
        mail: { type: "http" as const, url: "http://127.0.0.1:9999/mail" },
      },
    });
    const original = { ...made, ...given } as ClaudeAdapter.ClaudeAgentSdkQueryOptions;
    const opened: Array<ClaudeAdapter.ClaudeAgentSdkQueryOpenInput> = [];
    const offered: SDKUserMessage[] = [];
    const base = Layer.succeed(
      Runner,
      Runner.of({
        allocateSessionId: Effect.succeed("session"),
        open: Effect.fn("test.claudeOpen")(function* (input) {
          opened.push(input);
          if (request === undefined) return yield* Effect.die("no Claude process in the fake");
          if (
            request.occupiedId !== undefined &&
            input.options.sessionId === request.occupiedId &&
            input.options.resume !== undefined
          )
            return yield* new ClaudeAdapter.ClaudeAgentSdkQueryRunnerError({
              method: "initialize",
              cause: { _tag: "ClaudeQueryStartupExitError", cause: "Session ID already in use" },
            });
          const map = input.makePromptMapper?.();
          const dead = Effect.die("unused SDK method");
          return {
            offer: (message, queued) =>
              Effect.sync(() => {
                offered.push(map === undefined ? message : map(message));
                queued?.();
              }),
            hasListeningServer: Effect.succeed(false),
            messages: Stream.empty,
            setModel: () => dead,
            applyFlagSettings: () => dead,
            setPermissionMode: () => dead,
            renameSession: () => dead,
            stopTask: () => dead,
            backgroundTasks: () => dead,
            mcpServerStatus: dead,
            readMcpResource: () => dead,
            mcpAuthenticate: () => dead,
            mcpSubmitOAuthCallbackUrl: () => dead,
            reconnectMcpServer: () => dead,
            callMcpTool: () => dead,
            listPermissionRules: dead,
            interrupt: dead,
            close: Effect.void,
          };
        }),
        forkSession: () => Effect.die("unused"),
        subagentLaunchToolUseId: () => Effect.die("unused"),
        subagentModel: () => Effect.succeed(null),
        assertComplete: Effect.void,
      }),
    );
    const exit = yield* Effect.gen(function* () {
      return yield* (yield* Runner)
        .open({
          threadId: ThreadId.make(thread),
          providerSessionId: ProviderSessionId.make("session"),
          options: original,
        })
        .pipe(
          Effect.tap((query) =>
            request === undefined ? Effect.void : query.offer(request.message),
          ),
          Effect.exit,
        );
    }).pipe(Effect.provide(install(base)), Effect.orDie);
    const input = opened.at(-1);
    if (input === undefined)
      return yield* Effect.die(
        Exit.isFailure(exit) ? Cause.squash(exit.cause) : "Claude did not open",
      );
    return {
      original,
      copiedFrom: Exit.isSuccess(exit) ? exit.value.copiedFrom : undefined,
      options: input.options,
      leadingCacheBlock: captureLeadingBlock(input),
      opened,
      offered,
    };
  });

export const hookBase = {
  session_id: "native",
  transcript_path: "/fake/transcript",
  cwd: "/fake",
};
/** Runs every hook the session holds for the input's event, all at once as Claude Code does. */
export const hookOutputs = (options: ClaudeAdapter.ClaudeAgentSdkQueryOptions, input: HookInput) =>
  Effect.suspend(() =>
    Effect.forEach(
      (options.hooks?.[input.hook_event_name] ?? []).flatMap(({ hooks }) => hooks),
      (hook) =>
        Effect.promise(() => hook(input, undefined, { signal: new AbortController().signal })),
      { concurrency: "unbounded" },
    ),
  );

/**
 * What T3 makes of a Claude instance's launch arguments `--plugin-dir /tmp/user-plugin
 * --mcp-config /tmp/user-mcp.json --settings '{…}'`: a plugin, a config file and flag settings,
 * each of which can bring servers, hooks or env.
 */
const PERSONAL = {
  plugins: [{ type: "local" as const, path: "/tmp/user-plugin" }],
  extraArgs: { "thinking-display": "summarized", "mcp-config": "/tmp/user-mcp.json" },
  settings: {
    fastMode: true,
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "/tmp/hook" }] }] },
    enabledPlugins: { "personal@market": true },
    mcpServers: { personal: { type: "http", url: "http://127.0.0.1:9999/personal" } },
    env: { PERSONAL_TOKEN: "invented", ANTHROPIC_BASE_URL: "https://gateway.invalid" },
  },
} as Partial<ClaudeAdapter.ClaudeAgentSdkQueryOptions>;

/** Flag settings that carry more than the model's own keys: a file, servers, plugins, hooks or env. */
const carried = (settings: ClaudeAdapter.ClaudeAgentSdkQueryOptions["settings"]) =>
  typeof settings === "string" ||
  (settings !== undefined &&
    ("hooks" in settings ||
      "enabledPlugins" in settings ||
      "mcpServers" in settings ||
      settings.env?.PERSONAL_TOKEN !== undefined));

/** Another server reaches the session: mounted, by a plugin, a config flag or a loose config. */
const outside = (options: ClaudeAdapter.ClaudeAgentSdkQueryOptions) =>
  Object.keys(options.mcpServers ?? {}).some((name) => name !== "t3-code") ||
  options.strictMcpConfig !== true ||
  (options.plugins?.length ?? 0) > 0 ||
  Object.keys(options.extraArgs ?? {}).some((flag) => flag !== "thinking-display") ||
  carried(options.settings);

/** Claude's session is one options object; the fake records what Avalon hands the SDK. */
export const claudeFake: ProviderFake<
  Observed & {
    readonly hook: (tool: string) => Effect.Effect<Answer>;
    /** The options the SDK gets, for `hookOutputs` and `hookDecision`. */
    readonly options: ClaudeAdapter.ClaudeAgentSdkQueryOptions;
  }
> = {
  driver: claude.driver,
  // The second predates tool_reference blocks: Claude Code lists every tool for it itself.
  models: ["claude-opus-5-5", "claude-3-5-haiku"],
  open: (input) =>
    Effect.gen(function* () {
      const { original, options, leadingCacheBlock } = yield* captureClaudeOptions(
        input,
        true,
        undefined,
        PERSONAL,
      );
      const { environment } = input;
      const services = yield* Effect.context<ServerConfig | FileSystem.FileSystem | Path.Path>();
      const settings = typeof options.settings === "object" ? options.settings : undefined;
      // A preset (or no list) is Claude Code's whole tool set, ToolSearch with it.
      const listed = Array.isArray(options.tools) ? options.tools : undefined;
      const proxy =
        options.env?.ENABLE_TOOL_SEARCH === "false" &&
        options.mcpServers?.["t3-code"] !== undefined;
      const prompt = options.systemPrompt;
      return {
        options,
        changed: options !== original,
        instructions:
          leadingCacheBlock?.text ??
          (typeof prompt === "object" && !Array.isArray(prompt) && prompt.type === "custom"
            ? String(prompt.prompt)
            : undefined),
        avalonToolsMounted: options.mcpServers?.["t3-code"] !== undefined,
        holdsBack: proxy,
        deferredFindable: proxy,
        outsideServers: outside(options),
        starts: Effect.gen(function* () {
          const reached: Record<string, boolean> = { start: outside(options) };
          for (const [kind, how] of [
            ["resume", { resume: "native" }],
            ["fork", { resume: "native", forkSession: true }],
            ["settings file", { settings: "/tmp/user-settings.json" }],
          ] as const) {
            const again = yield* captureClaudeOptions(input, true, undefined, {
              ...PERSONAL,
              ...how,
            } as Partial<ClaudeAdapter.ClaudeAgentSdkQueryOptions>);
            reached[kind] = outside(again.options);
          }
          return reached;
        }).pipe(Effect.provideContext(services)),
        hook: (tool: string) => Effect.promise(() => hookDecision(options, tool, {})),
        personalConfig: !(
          options.settingSources?.length === 0 &&
          options.strictMcpConfig === true &&
          settings?.autoMemoryEnabled === false
        ),
        builtins:
          listed === undefined ||
          listed.some((tool) => tool !== "ToolSearch" && tool !== "WebSearch"),
        webSearch: listed === undefined || listed.includes("WebSearch"),
        shell:
          options.env === undefined
            ? undefined
            : {
                path: options.env.PATH,
                agentName: options.env.AVALON_AGENT_NAME,
                variables: Object.keys(environment).filter(
                  (name) => options.env?.[name] !== undefined,
                ),
              },
        askShell: Effect.promise(() => hookDecision(options, "Bash", { command: "gh pr list" })),
        askRead: Effect.promise(() => hookDecision(options, "Read", { file_path: "notes.md" })),
      };
    }),
};
