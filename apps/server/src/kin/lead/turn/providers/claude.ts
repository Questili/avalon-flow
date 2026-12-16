import type { HookCallback, HookCallbackMatcher, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

import * as ClaudeAdapterV2 from "../../../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import { ServerSettingsService } from "../../../../serverSettings.ts";
import {
  type AuthSettings,
  makeConfiner,
  modelSettingsOnly,
  sessionEnvironment,
  withConfinementHook,
} from "../../../claudeConfinement.ts";
import { claudeQueryRunner } from "../../../dreaming/DreamIsolation.ts";
import { claudePromptCache } from "./claudePromptCache.ts";
import { cacheSessionsOf } from "../../../host/cacheSessions.ts";
import { KinServer } from "../../../KinServer.ts";
import {
  COMPANY_SEAT_SERVERS,
  isT3ServerTool,
  ENDED_THREAD_MESSAGE,
  OTHER_SERVER_REFUSAL,
  GITHUB_GUARD_UNAVAILABLE_MESSAGE,
  KinEndedThread,
  type KinSessionPlan,
  KinSessions,
} from "../session.ts";
import * as SessionContext from "../sessionContext.ts";
import { OWNER_FORK_THREAD_PREFIX } from "../../sessionAudience.ts";
import { cachedOpeningPrompt } from "./claudeOpeningBlock.ts";
import { shellOutsideRead } from "../shellOutsideRead.ts";
import { HELPER_SESSION_REFUSAL } from "../../helperTurn.ts";
import { isKinUnfencedLaunch, KinUnfencedLaunch, launchInFence } from "../../../fence/scope.ts";
import { AgentFence } from "../../../fence/AgentFence.ts";
import type { KinProvider } from "./provider.ts";

const DRIVER = "claudeAgent";
/** The entries ClaudeAdapterV2 runs through node instead of its agent scope. */
const CLAUDE_SCRIPT_ENTRY = /\.(?:[cm]?js|tsx?|jsx)$/;

/** Claude Code's built-ins by what they do (`claude-agent-sdk`). */
const capabilities = {
  shell: ["Bash", "PowerShell"],
  backgroundShell: ["BashOutput", "KillShell", "KillBash", "Monitor"],
  readFiles: ["Read", "Grep", "Glob"],
  editFiles: ["Edit", "MultiEdit", "Write", "NotebookEdit"],
  webSearch: ["WebSearch"],
  webFetch: ["WebFetch"],
  viewImage: ["Read"],
  subAgents: ["Task", "Agent", "Workflow"],
} as const;

/**
 * All of them, refused by name too in a confined session: its shell would run as the server's OS
 * user, which can mint an owner session. Holds if a later wrapper widens `tools`.
 */
export const builtinTools = [...new Set(Object.values(capabilities).flat())];
/** The one built-in a confined session keeps: it runs at Anthropic and opens nothing from here. */
const CONFINED_SEARCH = "WebSearch";

/**
 * Built-ins an owner turn can't use: they wait for someone at the screen, or Kin does the job
 * itself (kin_ask, kin_defer, kin_schedule). A delegated task keeps only those T3 answers.
 */
export const OWNER_SEAT_OFF = [
  "AskUserQuestion",
  "EnterPlanMode",
  "ExitPlanMode",
  "EnterWorktree",
  "ExitWorktree",
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "PushNotification",
  "RemoteTrigger",
];

/** A delegated task's questions and plans go to T3, which answers them for its lead. */
const T3_ANSWERS: ReadonlySet<string> = new Set([
  "AskUserQuestion",
  "EnterPlanMode",
  "ExitPlanMode",
]);

export const OWNER_SEAT_NATIVE_TOOLS = ["Bash", "Read", "Edit", "Write", "WebSearch"] as const;

export const OWNER_SEAT_NO_SUBAGENTS = [
  "Agent",
  "Task",
  "Workflow",
  "ListAgents",
  "ReportFindings",
  "SendMessage",
  "TaskStop",
  "DesignSync",
  "Skill",
] as const;

/** What it posts ends with its own signature (`ghSign.ts`), not Claude Code's footer. */
const NO_PROVIDER_FOOTER = {
  attribution: { commit: "", pr: "", sessionUrl: false },
  includeCoAuthoredBy: false,
} as const;

type Options = ClaudeAdapterV2.ClaudeAgentSdkQueryOptions;

const nativeTools = (plan: KinSessionPlan) => {
  if (plan.seat === "delegated") return undefined;
  switch (plan.abilities) {
    case "shellAndFiles":
      return [...OWNER_SEAT_NATIVE_TOOLS];
    case "lookup":
      return [CONFINED_SEARCH];
    case "none":
      return [];
  }
};

const instructionHookEntries = (text: string) => {
  const entries: string[] = [];
  let start = 0;
  while (text.length - start > 4_000) {
    const end = text.lastIndexOf("\n", start + 4_000);
    if (end <= start) break; // A single over-limit line fails the rendered hook budget test.
    entries.push(text.slice(start, end));
    start = end + 1;
  }
  entries.push(text.slice(start));
  return entries;
};

const sessionContextHooks = (
  hooks: NonNullable<Options["hooks"]>,
  prepared: () => ReturnType<SessionContext.KinSessionContext["Service"]["forThread"]>,
  take: () => string | undefined,
  logCompaction: (summaryLength: number) => Promise<void>,
  leadingInstructions: string | undefined,
): NonNullable<Options["hooks"]> => {
  const append = (
    event: "SessionStart" | "UserPromptSubmit" | "PreCompact" | "PostCompact",
    ...callbacks: ReadonlyArray<HookCallback>
  ): HookCallbackMatcher[] => [
    ...(hooks[event] ?? []),
    { onFailure: "continue", hooks: [...callbacks] },
  ];
  const instructions =
    leadingInstructions === undefined ? [] : instructionHookEntries(leadingInstructions);
  const contextOutput = (additionalContext: string) => ({
    hookSpecificOutput: { hookEventName: "SessionStart" as const, additionalContext },
  });
  return {
    ...hooks,
    SessionStart: append(
      "SessionStart",
      // Compaction and /clear both drop block 0, the only place these seats hold the rules.
      ...instructions.map(
        (entry): HookCallback =>
          async (input) =>
            input.hook_event_name === "SessionStart" &&
            (input.source === "compact" || input.source === "clear")
              ? contextOutput(entry)
              : {},
      ),
      async (input) => {
        if (
          input.hook_event_name !== "SessionStart" ||
          (input.source !== "startup" && input.source !== "compact")
        )
          return {};
        const standing = prepared()?.standing;
        return standing
          ? contextOutput(
              input.source === "compact" && instructions.length > 0 ? `\n${standing}` : standing,
            )
          : {};
      },
    ),
    UserPromptSubmit: append("UserPromptSubmit", async (input) => {
      if (input.hook_event_name !== "UserPromptSubmit") return {};
      const delta = take();
      return delta
        ? { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: delta } }
        : {};
    }),
    PreCompact: append("PreCompact", async () => ({})),
    PostCompact: append("PostCompact", async (input) => {
      if (input.hook_event_name === "PostCompact")
        await logCompaction(input.compact_summary.length);
      return {};
    }),
  };
};

/**
 * What any company seat loads of the options T3 made: only T3's own servers (narrow, never widen:
 * a dream's `[]` stays `[]`), no plugin, no settings file, of `--settings` only the model's keys,
 * and of the launch arguments only the thinking display. Each of the rest can mount the person's
 * servers, plugins, hooks or env.
 */
const companySeat = (options: Options): Options => {
  const thinking = options.extraArgs?.["thinking-display"];
  // Narrowed in place, so every other option keeps its position (the seat snapshots are bytes).
  const {
    plugins: _plugins,
    pluginDelivery: _pluginDelivery,
    ...seat
  } = {
    ...options,
    ...(options.mcpServers === undefined
      ? {}
      : {
          mcpServers: Object.fromEntries(
            Object.entries(options.mcpServers).filter(([name]) => COMPANY_SEAT_SERVERS.has(name)),
          ),
        }),
    ...(options.extraArgs === undefined
      ? {}
      : { extraArgs: thinking === undefined ? {} : { "thinking-display": thinking } }),
    ...(options.settings === undefined
      ? {}
      : { settings: modelSettingsOnly(options.settings) as NonNullable<Options["settings"]> }),
  };
  return seat;
};

const t3ServerTool = (tool: string) => isT3ServerTool(tool, "mcp__", "__");

/**
 * One Kin session on Claude: no settings file (memory might carry a `CLAUDE.md`, `.mcp.json` or
 * hooks; the user's settings carry plugins and env), only the owner's model credentials, and a
 * PreToolUse hook that asks the plan per call.
 */
const apply = (
  options: Options,
  plan: KinSessionPlan,
  session: {
    readonly hook: HookCallbackMatcher | undefined;
    readonly postToolHook: HookCallbackMatcher | undefined;
    readonly auth: AuthSettings;
    readonly environment: NodeJS.ProcessEnv;
    readonly context: SessionContext.KinSessionContext["Service"] | undefined;
    readonly logCompaction: (summaryLength: number) => Promise<void>;
    readonly leadingInstructions: string | undefined;
    readonly forkShortCache: boolean;
  },
): Options => {
  const seat = companySeat(options);
  if (plan.seat === "dream") return { ...seat, settingSources: [], strictMcpConfig: true };
  const fenced = plan.fence !== undefined;
  const settings = modelSettingsOnly(seat.settings);
  const { env: settingsEnvRecord, ...modelSettings } = settings;
  const settingsEnv = Predicate.isObject(settingsEnvRecord)
    ? Object.fromEntries(
        Object.entries(settingsEnvRecord).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      )
    : undefined;
  const { env } = options;
  const environment = sessionEnvironment(env ?? session.environment);
  const tools = nativeTools(plan);
  // Claude's native search can change the advertised toolbox after lookup; Kin's HTTP
  // endpoint uses the fixed T3 proxy instead. A delegated thread still uses T3's own mode.
  const kinSearch = {
    ENABLE_TOOL_SEARCH:
      plan.seat === "delegated" && options.mcpServers !== undefined ? "true" : "false",
  };
  const confined = plan.seat === "confined";
  const owner = plan.seat === "owner";
  const conversational = owner || (confined && plan.abilities === "lookup");
  const baseHooks =
    session.hook === undefined ? undefined : withConfinementHook(options.hooks, session.hook);
  const hooks =
    baseHooks === undefined || session.postToolHook === undefined
      ? baseHooks
      : {
          ...baseHooks,
          PostToolUse: [...(baseHooks.PostToolUse ?? []), session.postToolHook],
        };
  return {
    ...seat,
    settingSources: [],
    ...(plan.instructions === undefined
      ? {}
      : {
          systemPrompt: {
            type: "custom" as const,
            // Empty custom text suppresses T3's default append without adding a Kin system block.
            prompt: session.leadingInstructions === undefined ? plan.instructions.text : "",
          },
        }),
    ...(tools === undefined ? {} : { tools }),
    ...(confined
      ? {
          disallowedTools: [
            ...new Set([
              ...(options.disallowedTools ?? []),
              ...builtinTools.filter((name) => !plan.nativeSearch || name !== CONFINED_SEARCH),
            ]),
          ],
        }
      : {
          disallowedTools: [
            ...new Set([
              ...(options.disallowedTools ?? []),
              ...(owner ? OWNER_SEAT_OFF : OWNER_SEAT_OFF.filter((name) => !T3_ANSWERS.has(name))),
              ...OWNER_SEAT_NO_SUBAGENTS,
            ]),
          ],
        }),
    // The person's own MCP servers and plugins could hand a lead a shell again.
    strictMcpConfig: true,
    ...(hooks === undefined
      ? {}
      : {
          hooks:
            owner || session.leadingInstructions !== undefined
              ? sessionContextHooks(
                  hooks,
                  () => (owner ? session.context?.forThread(plan.thread) : undefined),
                  () => (owner ? session.context?.take(plan.thread) : undefined),
                  session.logCompaction,
                  session.leadingInstructions,
                )
              : hooks,
        }),
    settings: {
      // Fenced runs pass provider credentials through env so AgentFence's credential proxy
      // replaces them with decoys; never leak real keys or host apiKeyHelper in --settings.
      ...(fenced ? {} : session.auth),
      ...(fenced ? modelSettings : settings),
      ...(confined ? {} : NO_PROVIDER_FOOTER),
      ...(confined
        ? {}
        : { disableBundledSkills: true, disableWorkflows: true, disableAgentView: true }),
      // Its folder is named after the host's account: a lead never sees it (G07).
      autoMemoryEnabled: false,
      autoDreamEnabled: false,
      ...(plan.seat === "owner" ? { idleCompaction: false } : {}),
      env: fenced
        ? { ...kinSearch }
        : { ...session.auth.env, ...(settings.env as object | undefined), ...kinSearch },
    },
    env: {
      ...environment,
      ...(fenced ? session.auth.env : undefined),
      ...(fenced ? settingsEnv : undefined),
      ...(plan.shell === undefined
        ? {}
        : {
            PATH: plan.shell.path,
            ...(plan.shell.agentName === undefined ? {} : { KIN_AGENT_NAME: plan.shell.agentName }),
          }),
      ...kinSearch,
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      ...(session.forkShortCache && plan.thread.startsWith(OWNER_FORK_THREAD_PREFIX)
        ? { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" }
        : conversational && environment.CLAUDE_CODE_PROMPT_CACHE_TTL === undefined
          ? { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" }
          : {}),
      // Wait for Kin's tools before the first request; a different tool block misses the cache.
      ...(plan.seat === "delegated" ? {} : { MCP_CONNECTION_NONBLOCKING: "0" }),
    },
  };
};

const refused = (reason?: string) => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse" as const,
    permissionDecision: "deny" as const,
    ...(reason === undefined ? {} : { permissionDecisionReason: reason }),
  },
});

const extractClaudeWebLinks = (toolName: string, response: unknown) => {
  const urls: Array<string> = [];
  const texts: Array<string> = [];
  // Model-written text (a bare string response, search commentary, a fetch's processed result) can
  // repeat an address the agent itself put in its query or prompt, so it never counts as shown.
  if (typeof response === "string") return { urls, texts };
  if (!Predicate.isObject(response) || Array.isArray(response)) return { urls, texts };
  const record = response as Record<string, unknown>;
  if (toolName === "WebSearch") {
    // Only the search hits themselves: never `query`, never the string entries (model commentary).
    if (Array.isArray(record.results)) {
      for (const entry of record.results) {
        if (Predicate.isObject(entry) && Array.isArray((entry as { content?: unknown }).content)) {
          for (const hit of (entry as { content: ReadonlyArray<unknown> }).content) {
            if (!Predicate.isObject(hit)) continue;
            const item = hit as Record<string, unknown>;
            if (typeof item.url === "string") urls.push(item.url);
            if (typeof item.title === "string") texts.push(item.title);
            if (typeof item.snippet === "string") texts.push(item.snippet);
          }
        }
      }
    }
    return { urls, texts };
  }
  if (toolName === "WebFetch") {
    if (typeof record.url === "string") urls.push(record.url);
  }
  return { urls, texts };
};

/** Records links shown by Claude's `WebSearch` and `WebFetch` results so later fetches can follow them. */
const webLinksHook = (plan: KinSessionPlan): HookCallbackMatcher => ({
  onFailure: "continue",
  hooks: [
    async (input) => {
      if (
        input.hook_event_name !== "PostToolUse" ||
        (input.tool_name !== "WebSearch" && input.tool_name !== "WebFetch")
      )
        return {};
      const extracted = extractClaudeWebLinks(input.tool_name, input.tool_response);
      if (extracted.urls.length > 0 || extracted.texts.length > 0)
        await Effect.runPromise(plan.recordWebLinks(extracted));
      return {};
    },
  ],
});

/**
 * The plan's decision as a PreToolUse hook. It runs in this process before Claude Code's
 * permission modes, so its deny holds under bypassPermissions too; `block` refuses the call if the
 * hook throws or times out. Kin's own tools answer to Kin's gates, except in a delegated task, whose
 * MCP tools are T3's (a research helper's are Kin's again).
 */
const decisionHook = (plan: KinSessionPlan): HookCallbackMatcher => ({
  onFailure: "block",
  hooks: [
    async (input) => {
      if (input.hook_event_name !== "PreToolUse") return {};
      const deny = async (reason?: string) => {
        const attempted = builtinTools.some((tool) => tool === input.tool_name)
          ? input.tool_name
          : "other_tool";
        await Effect.runPromise(plan.recordRefusal?.(attempted, reason) ?? Effect.void);
        return refused(reason);
      };
      if (input.tool_name.startsWith("mcp__") && !t3ServerTool(input.tool_name))
        return deny(OTHER_SERVER_REFUSAL);
      const kinTool = t3ServerTool(input.tool_name) || input.tool_name === "ToolSearch";
      if (plan.seat === "confined") {
        if (kinTool) return {};
        if (input.tool_name !== CONFINED_SEARCH) return deny();
        const reason = await Effect.runPromise(plan.webSearch);
        return reason === undefined ? {} : deny(reason);
      }
      // A helper's Kin calls answer to the endpoint, which admits only its reads, by the turn's gates.
      if (kinTool && (plan.seat !== "delegated" || plan.helper === true)) return {};
      const toolInput = input.tool_input as { command?: unknown; url?: unknown } | undefined;
      if (input.tool_name === "WebSearch") {
        const marked = await Effect.runPromise(plan.providerWebSearch);
        return marked === undefined ? {} : deny(marked);
      }
      if (input.tool_name === "WebFetch") {
        const decision = await Effect.runPromise(plan.providerWebFetch(toolInput?.url));
        if (decision.refusal !== undefined) return deny(decision.refusal);
        if (
          decision.url !== undefined &&
          decision.url !== toolInput?.url &&
          Predicate.isObject(input.tool_input)
        )
          return {
            hookSpecificOutput: {
              hookEventName: "PreToolUse" as const,
              updatedInput: { ...(input.tool_input as Record<string, unknown>), url: decision.url },
            },
          };
        return {};
      }
      const reason = await Effect.runPromise(plan.refusal);
      // A research helper's session holds only Kin's endpoint, which admits just its reads.
      if (kinTool && reason === HELPER_SESSION_REFUSAL) return {};
      if (reason !== undefined) return deny(reason);
      if (input.tool_name === "Read" && plan.fileRead !== undefined) {
        const file = (input.tool_input as { file_path?: unknown } | undefined)?.file_path;
        const marked = await Effect.runPromise(plan.fileRead(file));
        return marked === undefined ? {} : deny(marked);
      }
      const shellRead =
        (input.tool_name === "Monitor" ||
          capabilities.shell.some((tool) => tool === input.tool_name)) &&
        typeof toolInput?.command === "string"
          ? shellOutsideRead(toolInput.command)
          : undefined;
      if (shellRead === undefined) return {};
      const marked = await Effect.runPromise(plan.webRead(shellRead.host));
      return marked === undefined ? {} : deny(marked);
    },
  ],
});

/** Kin wouldn't open the session: its own words, not the SDK's generic failure. */
class ClaudeKinSessionRefused extends ClaudeAdapterV2.ClaudeAgentSdkQueryRunnerError {
  override get message() {
    if (isKinUnfencedLaunch(this.cause)) return this.cause.message;
    return Predicate.isTagged(this.cause, "KinEndedThread")
      ? ENDED_THREAD_MESSAGE
      : GITHUB_GUARD_UNAVAILABLE_MESSAGE;
  }
}

const install = <E, R>(base: Layer.Layer<ClaudeAdapterV2.ClaudeAgentSdkQueryRunner, E, R>) =>
  Layer.effect(
    ClaudeAdapterV2.ClaudeAgentSdkQueryRunner,
    Effect.gen(function* () {
      const runner = yield* ClaudeAdapterV2.ClaudeAgentSdkQueryRunner;
      const sessions = yield* KinSessions;
      if (!sessions.enabled) return runner;
      const confiner = yield* makeConfiner();
      const path = yield* Path.Path;
      const context = Option.getOrUndefined(
        yield* Effect.serviceOption(SessionContext.KinSessionContext),
      );
      const settings = yield* Effect.serviceOption(ServerSettingsService);
      const kin = Option.getOrUndefined(yield* Effect.serviceOption(KinServer));
      const cache = cacheSessionsOf(kin);
      const fence =
        kin === undefined
          ? undefined
          : Option.getOrUndefined(
              Option.flatMap(kin.services, (services) => Context.getOption(services, AgentFence)),
            );
      let reportedMissingContext = false;
      const runHook = Effect.runPromiseWith(yield* Effect.context<never>());
      return ClaudeAdapterV2.ClaudeAgentSdkQueryRunner.of({
        ...runner,
        open: Effect.fn("KinClaude.open")(function* (input) {
          const forkThread = input.threadId.startsWith(OWNER_FORK_THREAD_PREFIX);
          const disposable = forkThread ? context?.disposable(input.threadId) : undefined;
          const environment = yield* HostProcess.Environment;
          const plan = yield* sessions
            .plan({
              threadId: input.threadId,
              driver: DRIVER,
              path: (input.options.env ?? environment).PATH,
            })
            .pipe(
              Effect.mapError((cause) => new ClaudeKinSessionRefused({ method: "open", cause })),
            );
          // A fork lives for one wake; outside it, it is read like any ended agent thread.
          if (forkThread && (disposable === undefined || plan?.seat !== "owner"))
            return yield* new ClaudeKinSessionRefused({
              method: "open",
              cause: new KinEndedThread(),
            });
          if (plan === undefined) return yield* runner.open(input);
          if (
            plan.seat === "owner" &&
            context === undefined &&
            !reportedMissingContext &&
            Option.isSome(settings)
          ) {
            const carryEnabled = yield* settings.value.getSettings.pipe(
              Effect.map(({ kinSessionCarry }) => kinSessionCarry),
              Effect.orElseSucceed(() => false),
            );
            if (carryEnabled && !reportedMissingContext) {
              reportedMissingContext = true;
              yield* Effect.logError("Kin Claude owner seat is missing KinSessionContext");
            }
          }
          const leadingInstructions =
            plan.instructions?.placement === "leadingBlock" ? plan.instructions.text : undefined;
          const host =
            forkThread && Option.isSome(settings)
              ? yield* settings.value.getSettings.pipe(Effect.option)
              : Option.none();
          const forkSource =
            forkThread && plan.seat === "owner" && input.options.sessionId !== undefined
              ? context?.takeForkSource(input.threadId)
              : undefined;
          const chosenId = input.options.sessionId;
          const options = apply(input.options, plan, {
            hook: decisionHook(plan),
            postToolHook:
              plan.seat === "owner" || plan.seat === "delegated" ? webLinksHook(plan) : undefined,
            auth: yield* confiner.ownerAuth(input.options.env),
            environment,
            context,
            leadingInstructions,
            forkShortCache: Option.exists(host, (settings) => settings.kinForkShortCache),
            logCompaction: (summaryLength) =>
              runHook(
                Effect.logDebug("kin.claude.compact_summary", {
                  threadId: plan.thread,
                  summaryLength,
                }),
              ),
          });
          if (
            (plan.seat === "owner" || (plan.seat === "confined" && plan.abilities === "lookup")) &&
            context !== undefined
          ) {
            const fenced = plan.fence;
            // A fenced run's sessions stay in its thread's own fence folder, which only the fence reads.
            if (fenced !== undefined && fence !== undefined)
              context.trackFence(plan.thread, (id) => fence.keptSession(fenced.thread, id));
            const home = options.env?.HOME ?? (yield* HostProcess.HomeDirectory);
            const configured = options.env?.CLAUDE_CONFIG_DIR?.trim();
            const root = configured
              ? path.resolve(options.cwd ?? ".", configured)
              : path.join(home, ".claude");
            if (fenced === undefined) context.trackConfig(plan.thread, path.join(root, "projects"));
          }
          const ttl = options.env?.CLAUDE_CODE_PROMPT_CACHE_TTL;
          const block =
            leadingInstructions === undefined
              ? undefined
              : {
                  type: "text" as const,
                  text: leadingInstructions,
                  cache_control: {
                    type: "ephemeral" as const,
                    ...(ttl === "5m" || ttl === "1h" ? { ttl } : {}),
                  },
                };
          // The adapter scopes only a native binary; a script entry or the SDK's own would run unfenced.
          const binary = options.pathToClaudeCodeExecutable;
          if (
            plan.fence !== undefined &&
            (binary === undefined || CLAUDE_SCRIPT_ENTRY.test(binary))
          )
            return yield* new ClaudeKinSessionRefused({
              method: "open",
              cause: new KinUnfencedLaunch({
                reason: "Claude Code isn't set up as an installed program the fence can start.",
              }),
            });
          const open = (options: Options) => {
            const makePromptMapper = cachedOpeningPrompt(block, options.resume);
            return launchInFence(
              plan.fence,
              runner.open({
                ...input,
                options,
                ...(makePromptMapper === undefined ? {} : { makePromptMapper }),
              }),
              (query) => query.close.pipe(Effect.ignore),
            ).pipe(
              Effect.mapError((cause) =>
                isKinUnfencedLaunch(cause)
                  ? new ClaudeKinSessionRefused({ method: "open", cause })
                  : cause,
              ),
              Effect.map((query) => ({ query, options })),
            );
          };
          // Opened again for the same turn, a copy resumes the session it made, so the turn goes as
          // it would to the owner chat's warm session; it is never re-sent as a fresh briefing.
          const resumeCopy = (copy: string) => {
            const { sessionId: _sessionId, forkSession: _forkSession, ...rest } = options;
            return open({ ...rest, resume: copy });
          };
          const opened = yield* chosenId !== undefined && disposable?.forked === true
            ? forkSource === undefined || forkSource === chosenId
              ? resumeCopy(chosenId)
              : open({
                  ...options,
                  sessionId: chosenId,
                  resume: forkSource,
                  forkSession: true,
                }).pipe(
                  Effect.catchIf(
                    (error) => Predicate.isTagged(error.cause, "ClaudeQueryStartupExitError"),
                    () => resumeCopy(chosenId),
                  ),
                )
            : open(options);
          const { query } = opened;
          if (
            cache === undefined ||
            (block === undefined && !forkThread) ||
            (plan.seat !== "owner" && plan.seat !== "confined") ||
            Option.isNone(settings)
          )
            return query;
          const current = forkThread ? host : yield* settings.value.getSettings.pipe(Effect.option);
          if (Option.isNone(current)) return query;
          return yield* cache.observeQuery(
            {
              options: opened.options,
              block,
              threadId: plan.thread,
              seat: plan.seat,
            },
            current.value,
            query,
          );
        }),
      });
    }),
  ).pipe(Layer.provide(Layer.merge(base, KinSessions.layer)));

export const claude = {
  driver: DRIVER,
  lookup: "kin",
  turnContextBeside: true,
  instructionPlacement: "leadingBlock",
  backgroundRun: claudeQueryRunner,
  promptCache: claudePromptCache,
  capabilities,
  install,
} satisfies KinProvider<ClaudeAdapterV2.ClaudeAgentSdkQueryRunner, SDKMessage>;
