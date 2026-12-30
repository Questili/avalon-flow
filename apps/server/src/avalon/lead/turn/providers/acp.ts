import { avalonProviderFacts } from "@t3tools/contracts/avalonProviders";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { AcpSessionShaper } from "@t3tools/provider-acp/server/adapter";
import { ACP_SESSION_MODE_OPTION_ID } from "@t3tools/provider-acp/server/sessionConfig";
import { PULL_REQUEST_LINKING_INSTRUCTIONS } from "@t3tools/provider-core/server/runtimeInstructions";
import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import { AgentScopeThreadId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Exit from "effect/Exit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Scope from "effect/Scope";
import * as AcpErrors from "effect-acp/errors";
import type { AcpRequestHandler } from "effect-acp/protocol";
import type * as AcpSchema from "effect-acp/compat";

import { antigravityAppendsSystemPrompt } from "../../../../provider/acp/AntigravityAcpSupport.ts";
import { SESSION_REFUSAL } from "../../Audience.ts";
import { normalizeWebAddress } from "../../OutsideContent.ts";
import {
  COMPANY_SEAT_SERVERS,
  isT3ServerTool,
  type AvalonSessionPlan,
  AvalonSessions,
  OTHER_SERVER_REFUSAL,
} from "../session.ts";
import {
  agentFenceProvider,
  type AvalonUnfencedLaunch,
  launchInFence,
} from "../../../fence/scope.ts";
import { agentFenceSwitchedOn } from "../../../fence/switch.ts";
import { shellOutsideRead, webHost } from "../shellOutsideRead.ts";
import { type AvalonProvider, seatVariable } from "./provider.ts";

type Runtime = AcpSessionRuntime.AcpSessionRuntime["Service"];

/** T3's own MCP server; T3's Tools settings add the user's after it on every list. */
const isT3Server = (server: object) =>
  "name" in server && typeof server.name === "string" && COMPANY_SEAT_SERVERS.has(server.name);

/** agy's mode option, by an id T3 or agy gives it or by the category agy advertises. */
const isModeOption = (configId: string, configs: ReadonlyArray<AcpSchema.SessionConfigOption>) =>
  configId === "mode" ||
  configId === ACP_SESSION_MODE_OPTION_ID ||
  configs.find((config) => config.id === configId)?.category === "mode";

/** A company seat's server lists, for a new session and a loaded, resumed or forked one. */
const companyServers = <Lists extends AcpSessionRuntime.AcpSessionActivationOptions>(
  lists: Lists,
): Lists => ({
  ...lists,
  ...(lists.mcpServers === undefined ? {} : { mcpServers: lists.mcpServers.filter(isT3Server) }),
  ...(lists.acpMcpServers === undefined
    ? {}
    : { acpMcpServers: lists.acpMcpServers.filter(isT3Server) }),
  ...(lists.httpMcpServers === undefined
    ? {}
    : { httpMcpServers: lists.httpMcpServers.filter(isT3Server) }),
});

/** agy's mode that asks before every tool another server serves, so Avalon's refusal runs. */
const ASK_FIRST = "default";

/** Why a company seat doesn't open on an agy that offers no ask-first mode. */
export const NO_ASK_FIRST_REFUSAL =
  "This Antigravity offers no mode that asks before each tool, so Avalon Flow's company work doesn't run on it.";

/**
 * A company seat however its session goes on: T3 hands a loaded, resumed or forked session its
 * servers again, and on Antigravity asks for a mode (Auto runs tools unasked) by mode or option.
 * Ask-first stays as a second line behind the seat's own profile (`isolatedProfile`).
 */
const holdSeat = (
  runtime: Runtime,
  antigravity: boolean,
  record: (why: string) => Effect.Effect<void>,
): Runtime => {
  const held: Runtime = {
    ...runtime,
    loadSession: (sessionId, options) =>
      runtime.loadSession(sessionId, options && companyServers(options)),
    resumeSession: (sessionId, options) =>
      runtime.resumeSession(sessionId, options && companyServers(options)),
    forkSession: (sessionId, options, meta) =>
      runtime.forkSession(sessionId, options && companyServers(options), meta),
  };
  // Known once the agent answers session/new, load, resume or fork.
  const askFirstOffered = () =>
    Effect.all([runtime.getModeState, runtime.getConfigOptions]).pipe(
      Effect.flatMap(([modes, configs]) =>
        modes?.availableModes.some((mode) => mode.id === ASK_FIRST) ||
        configs.some(
          (config) =>
            isModeOption(config.id, configs) &&
            config.type === "select" &&
            config.options.some((entry) =>
              "value" in entry
                ? entry.value === ASK_FIRST
                : entry.options.some((choice) => choice.value === ASK_FIRST),
            ),
        )
          ? Effect.void
          : record(NO_ASK_FIRST_REFUSAL).pipe(
              Effect.andThen(
                Effect.fail(
                  AcpErrors.AcpRequestError.invalidRequest(NO_ASK_FIRST_REFUSAL, {
                    method: "session/new",
                  }),
                ),
              ),
            ),
      ),
    );
  return {
    ...held,
    ...(antigravity
      ? {
          start: () => runtime.start().pipe(Effect.tap(askFirstOffered)),
          loadSession: (sessionId, options) =>
            held.loadSession(sessionId, options).pipe(Effect.tap(askFirstOffered)),
          resumeSession: (sessionId, options) =>
            held.resumeSession(sessionId, options).pipe(Effect.tap(askFirstOffered)),
          forkSession: (sessionId, options, meta) =>
            held.forkSession(sessionId, options, meta).pipe(Effect.tap(askFirstOffered)),
          setMode: () => runtime.setMode(ASK_FIRST),
          setConfigOption: (configId, value, options) =>
            runtime.getConfigOptions.pipe(
              Effect.flatMap((configs) =>
                runtime.setConfigOption(
                  configId,
                  isModeOption(configId, configs) ? ASK_FIRST : value,
                  options,
                ),
              ),
            ),
        }
      : {}),
  };
};

/**
 * An Antigravity ask to run a tool from another MCP server. A seat's profile has no user
 * `mcp_config.json`; refusing here still holds if one ever reaches it.
 */
const otherServerTool = (request: AcpSchema.RequestPermissionRequest) => {
  const title = request.toolCall.title?.trim() ?? "";
  const input = Predicate.isObject(request.toolCall.rawInput) ? request.toolCall.rawInput : {};
  if (/^MCP Tool /.test(title) || "ServerName" in input)
    return !isT3ServerTool(`${String(input.ServerName)}/${String(input.ToolName)}`, "", "/");
  return /^Run mcp_/.test(title) && !isT3ServerTool(title.replace(/\?$/, ""), "Run mcp_", "_");
};

const isAntigravityT3ServerTool = (request: AcpSchema.RequestPermissionRequest) => {
  const title = request.toolCall.title?.trim() ?? "";
  const input = Predicate.isObject(request.toolCall.rawInput) ? request.toolCall.rawInput : {};
  if (typeof input.CommandLine === "string") return false;
  if (/^MCP Tool /.test(title) || "ServerName" in input)
    return isT3ServerTool(`${String(input.ServerName)}/${String(input.ToolName)}`, "", "/");
  return /^Run mcp_/.test(title) && isT3ServerTool(title.replace(/\?$/, ""), "Run mcp_", "_");
};

/** T3's orchestration block ahead of the user's text; Avalon's instructions take its place. */
const T3_INSTRUCTIONS =
  /^<t3_code_(?:orchestration_)?instructions>[\s\S]*?<\/t3_code_(?:orchestration_)?instructions>\n\n/;

const withInstructions = (
  prompt: ReadonlyArray<AcpSchema.ContentBlock>,
  instructions: string,
): ReadonlyArray<AcpSchema.ContentBlock> =>
  prompt.map((block, index) => {
    if (block.type !== "text") return block;
    if (T3_INSTRUCTIONS.test(block.text))
      return { ...block, text: block.text.replace(T3_INSTRUCTIONS, () => instructions) };
    if (index === prompt.length - 1 && block.text.startsWith("<runtime_info>"))
      return { ...block, text: block.text.replace(`\n\n${PULL_REQUEST_LINKING_INSTRUCTIONS}`, "") };
    return block;
  });

const option = (request: AcpSchema.RequestPermissionRequest, kind: "allow" | "reject") =>
  request.options.find((each) => each.kind === `${kind}_once`) ??
  request.options.find((each) => each.kind.startsWith(kind));

type TerminalApproval = { sessionId: string; command: string; cwd: string };

const ACP_FETCH_URL_KEYS: ReadonlySet<string> = new Set(["url", "Url", "URL"]);
// No `prompt` or `toolSummary`: with one, the fetch's output is model-written and could repeat an
// address the agent built, which would then count as shown.
const ACP_FETCH_STRING_KEYS: ReadonlySet<string> = new Set(["format", "variant"]);
const ACP_FETCH_NUMBER_KEYS: ReadonlySet<string> = new Set([
  "timeout",
  "offset",
  "maxLength",
  "max_length",
]);

/**
 * Classifies a permission ask as a pure web fetch by allow-listing its fields: `kind: "fetch"`,
 * no command/other subject, strictly one valid http(s) address field, only read-only scalar fetch
 * options, and no non-matching file locations. Anything carrying a command, headers, body, method,
 * path, or unknown field returns `undefined` and stays on the full-refusal path.
 */
const pureAcpFetchUrl = (request: AcpSchema.RequestPermissionRequest): string | undefined => {
  if (request.toolCall.kind !== "fetch") return undefined;
  if (
    request.subject !== undefined &&
    request.subject !== null &&
    request.subject.type !== "tool_call"
  )
    return undefined;
  const rawInput = request.toolCall.rawInput;
  if (!Predicate.isObject(rawInput) || Array.isArray(rawInput)) return undefined;
  let foundUrl: string | undefined;
  for (const [key, value] of Object.entries(rawInput)) {
    if (value === undefined || value === null) continue;
    if (ACP_FETCH_URL_KEYS.has(key)) {
      if (foundUrl !== undefined || typeof value !== "string") return undefined;
      if (normalizeWebAddress(value.trim()) === undefined) return undefined;
      // As given: the exact-spelling check compares the very string the agent will fetch.
      foundUrl = value;
      continue;
    }
    if (ACP_FETCH_STRING_KEYS.has(key)) {
      if (typeof value !== "string") return undefined;
      continue;
    }
    if (ACP_FETCH_NUMBER_KEYS.has(key)) {
      if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
      continue;
    }
    return undefined;
  }
  if (foundUrl === undefined) return undefined;
  const normalized = normalizeWebAddress(foundUrl);
  if (normalized === undefined) return undefined;
  const locations = request.toolCall.locations;
  if (locations !== undefined && locations !== null) {
    for (const loc of locations) {
      if (loc.line !== undefined && loc.line !== null) return undefined;
      if (normalizeWebAddress(loc.path) !== normalized) return undefined;
    }
  }
  return foundUrl;
};

const collectOutputStrings = (
  value: unknown,
  out: Array<string>,
  budget: { remaining: number },
  depth = 0,
): void => {
  if (budget.remaining <= 0 || depth > 8 || value === null || value === undefined) return;
  if (typeof value === "string") {
    if (value !== "") {
      out.push(value);
      budget.remaining -= 1;
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (budget.remaining <= 0) return;
      collectOutputStrings(item, out, budget, depth + 1);
    }
    return;
  }
  if (Predicate.isObject(value)) {
    for (const item of Object.values(value)) {
      if (budget.remaining <= 0) return;
      collectOutputStrings(item, out, budget, depth + 1);
    }
  }
};

const extractAcpContentLinks = (
  entries: ReadonlyArray<AcpSchema.ToolCallContent>,
  urls: Array<string>,
  texts: Array<string>,
) => {
  for (const entry of entries) {
    if (entry.type !== "content") continue;
    const block = entry.content;
    if (block.type === "text") texts.push(block.text);
    else if (block.type === "resource_link") urls.push(block.uri);
    else if (block.type === "resource") {
      if ("uri" in block.resource && typeof block.resource.uri === "string")
        urls.push(block.resource.uri);
      if ("text" in block.resource && typeof block.resource.text === "string")
        texts.push(block.resource.text);
    }
  }
};

/**
 * Avalon answers the agent's asks and T3's own file and terminal service from the plan. ACP carries
 * no reason with a refusal, and can't take back tools an agent runs without asking.
 */
const shaped = (
  runtime: Runtime,
  plan: AvalonSessionPlan,
  antigravity: boolean,
  terminalCwd: string,
): Runtime => {
  let activePrompt: { approved?: TerminalApproval } | undefined;
  const approvedFetches = new Set<string>();
  const trackApprovedFetch = (toolCallId: string) => {
    approvedFetches.add(toolCallId);
  };
  const observeToolUpdate = (notification: AcpSchema.SessionNotification): Effect.Effect<void> => {
    const { update } = notification;
    if (update.sessionUpdate === "tool_call_content_chunk") {
      if (!approvedFetches.has(update.toolCallId)) return Effect.void;
      const urls: Array<string> = [];
      const texts: Array<string> = [];
      extractAcpContentLinks([update.content], urls, texts);
      return urls.length > 0 || texts.length > 0
        ? plan.recordWebLinks({ urls, texts })
        : Effect.void;
    }
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update")
      return Effect.void;
    if (!approvedFetches.has(update.toolCallId)) return Effect.void;
    const urls: Array<string> = [];
    const texts: Array<string> = [];
    if (update.content !== undefined && update.content !== null)
      extractAcpContentLinks(update.content, urls, texts);
    if (update.rawOutput !== undefined && update.rawOutput !== null)
      collectOutputStrings(update.rawOutput, texts, { remaining: 512 });
    if (update.status === "completed" || update.status === "failed")
      approvedFetches.delete(update.toolCallId);
    return urls.length > 0 || texts.length > 0 ? plan.recordWebLinks({ urls, texts }) : Effect.void;
  };
  const consumeTerminalApproval = (request: AcpSchema.CreateTerminalRequest) => {
    const approved = activePrompt?.approved;
    if (
      approved === undefined ||
      approved.sessionId !== request.sessionId ||
      approved.command !== request.command ||
      approved.cwd !== (request.cwd ?? terminalCwd) ||
      (request.args?.length ?? 0) !== 0 ||
      (request.env?.length ?? 0) !== 0
    )
      return false;
    delete activePrompt?.approved;
    return true;
  };
  const check = (outsideRead: () => ReturnType<typeof shellOutsideRead>) =>
    plan.refusal.pipe(
      Effect.flatMap((why) => {
        if (why !== undefined) return Effect.succeed(why);
        const read = outsideRead();
        return read === undefined ? Effect.undefined : plan.webRead(read.host);
      }),
    );
  const recordDenial = (attempted: string, why: string) =>
    plan.recordRefusal?.(attempted, why) ?? Effect.void;
  const guard =
    <Request, Response>(
      method: string,
      register: (handler: AcpRequestHandler<Request, Response>) => Effect.Effect<void>,
      outsideRead?: (request: Request) => ReturnType<typeof shellOutsideRead>,
      consumeApproval?: (request: Request) => boolean,
    ) =>
    (handler: AcpRequestHandler<Request, Response>) =>
      register((request, context) =>
        check(() => outsideRead?.(request)).pipe(
          Effect.flatMap((why) =>
            why === undefined || (why === SESSION_REFUSAL.outside && consumeApproval?.(request))
              ? handler(request, context)
              : recordDenial(method, why).pipe(
                  Effect.andThen(
                    Effect.fail(AcpErrors.AcpRequestError.invalidRequest(why, { method })),
                  ),
                ),
          ),
        ),
      );
  const instructions = plan.instructions?.text;
  const promptInstructions =
    instructions === undefined
      ? undefined
      : antigravity
        ? runtime
            .initialize()
            .pipe(
              Effect.map((result) =>
                antigravityAppendsSystemPrompt(result) ? "" : `${instructions}\n\n`,
              ),
            )
        : Effect.succeed(`${instructions}\n\n`);
  return {
    ...holdSeat(runtime, antigravity, (why) => recordDenial("session/new", why)),
    prompt: (payload, options) =>
      Effect.suspend(() => {
        const current: NonNullable<typeof activePrompt> = {};
        activePrompt = current;
        approvedFetches.clear();
        const send =
          promptInstructions === undefined
            ? runtime.prompt(payload, options)
            : promptInstructions.pipe(
                Effect.flatMap((text) =>
                  runtime.prompt(
                    { ...payload, prompt: withInstructions(payload.prompt, text) },
                    options,
                  ),
                ),
              );
        return send.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              if (activePrompt === current) activePrompt = undefined;
            }),
          ),
        );
      }),
    // Avalon decides every ask itself, as on every provider; no one is shown one.
    handleRequestPermission: () =>
      runtime.handleRequestPermission((request) => {
        const current = activePrompt;
        const allow = option(request, "allow");
        const { subject, toolCall, sessionId } = request;
        const input = Predicate.isObject(toolCall.rawInput) ? toolCall.rawInput : undefined;
        const command = subject?.type === "command" ? subject.command : input?.command;
        const cwd = subject?.type === "command" ? subject.cwd : input?.cwd;
        const shellRead =
          allow !== undefined && typeof command === "string"
            ? shellOutsideRead(command)
            : undefined;
        const pureFetchUrl = allow === undefined ? undefined : pureAcpFetchUrl(request);
        const refused =
          antigravity && otherServerTool(request)
            ? Effect.succeed<string | undefined>(OTHER_SERVER_REFUSAL)
            : antigravity && isAntigravityT3ServerTool(request)
              ? Effect.undefined
              : pureFetchUrl !== undefined
                ? plan
                    .providerWebFetch(pureFetchUrl, { exactSpelling: true })
                    .pipe(Effect.map((decision) => decision.refusal))
                : check(() =>
                    allow === undefined
                      ? undefined
                      : (shellRead ??
                        (toolCall.kind === "fetch"
                          ? { host: webHost(input?.url ?? input?.Url ?? input?.URL) }
                          : undefined)),
                  );
        return refused.pipe(
          Effect.tap((why) =>
            why === undefined ? Effect.void : recordDenial("session/request_permission", why),
          ),
          Effect.map((why) => {
            const chosen = why === undefined ? allow : option(request, "reject");
            if (why === undefined && pureFetchUrl !== undefined)
              trackApprovedFetch(toolCall.toolCallId);
            if (
              why === undefined &&
              shellRead !== undefined &&
              typeof command === "string" &&
              current !== undefined &&
              current === activePrompt &&
              (cwd == null || typeof cwd === "string") &&
              (input?.args === undefined ||
                (Array.isArray(input.args) && input.args.length === 0)) &&
              (input?.env === undefined || (Array.isArray(input.env) && input.env.length === 0))
            ) {
              current.approved = { sessionId, command, cwd: cwd ?? terminalCwd };
            }
            return {
              outcome:
                chosen === undefined
                  ? { outcome: "cancelled" as const }
                  : { outcome: "selected" as const, optionId: chosen.optionId },
            };
          }),
        );
      }),
    handleSessionUpdate: (handler) =>
      runtime.handleSessionUpdate((notification) =>
        observeToolUpdate(notification).pipe(Effect.andThen(handler(notification))),
      ),
    handleReadTextFile: guard("fs/read_text_file", runtime.handleReadTextFile),
    handleWriteTextFile: guard("fs/write_text_file", runtime.handleWriteTextFile),
    handleCreateTerminal: guard(
      "terminal/create",
      runtime.handleCreateTerminal,
      (request) => {
        const args = request.args ?? [];
        const env = request.env ?? [];
        const argvRead = shellOutsideRead([
          ...env.map(({ name, value }) => `${name}=${value}`),
          request.command,
          ...args,
        ]);
        if (argvRead !== undefined || args.length !== 0) return argvRead;
        const assignments = env
          .filter(({ name }) => /^[a-z_][a-z0-9_]*$/i.test(name))
          .map(({ name, value }) => `${name}='${value.replaceAll("'", "'\\''")}'`);
        return shellOutsideRead([...assignments, request.command].join(" "));
      },
      consumeTerminalApproval,
    ),
  };
};

type Shaper = (typeof AcpSessionShaper)["Service"];

const reachesNetwork = (key: string) =>
  /^(?:(?:HTTPS?|NO|ALL)_PROXY|NODE_EXTRA_CA_CERTS|SSL_CERT_(?:FILE|DIR)|XDG_.*)$/i.test(key);

/**
 * Host variables a harness keeps beyond `seatVariable`: its own sign-in, data folders and network.
 * A driver not listed (a registry agent, whose keys can't be known) keeps the host's environment.
 */
const harnessVariable = new Map<string, (key: string) => boolean>([
  ["antigravity", (key) => key === "GOOGLE_GEMINI_BASE_URL"],
  ["kiro", (key) => key.startsWith("KIRO_") || reachesNetwork(key)],
  ["fx", (key) => key.startsWith("FX_") || reachesNetwork(key)],
]);

/** `AcpSessionShaper` is a reference with a default, so a layer never lists it as provided. */
const install = <E, R>(base: Layer.Layer<never, E, R>) =>
  Layer.effect(
    AcpSessionShaper,
    Effect.gen(function* () {
      const before = yield* AcpSessionShaper;
      const sessions = yield* AvalonSessions;
      if (!sessions.enabled) return before;
      const environment = yield* HostProcess.Environment;
      const cwd = yield* HostProcess.WorkingDirectory;
      return (inner, driver): ReturnType<Shaper> => {
        const make = before(inner, driver);
        const isAntigravity = driver === "antigravity";
        const keeps = harnessVariable.get(driver);
        return (input) =>
          Effect.gen(function* () {
            const thread = yield* AgentScopeThreadId;
            const plan =
              thread === undefined
                ? undefined
                : yield* sessions
                    .plan({
                      threadId: ThreadId.make(thread),
                      driver: avalonProviderFacts(driver)?.driver ?? "acpRegistry",
                      path: input.processEnvironment?.PATH ?? environment.PATH,
                    })
                    .pipe(
                      Effect.mapError((cause) =>
                        AcpErrors.AcpRequestError.invalidRequest(cause.message, {
                          method: "session/new",
                        }),
                      ),
                    );
            if (plan === undefined) return yield* make(input);
            const confined = plan.seat === "confined";
            const confinedOrShared = confined || (yield* plan.refusal) === SESSION_REFUSAL.shared;
            const fenced = agentFenceSwitchedOn(environment);
            // Ask-first cannot mediate native tools this driver runs without asking: only an OS
            // fence with no network isolates confined and shared seats.
            if (isAntigravity && confinedOrShared && !fenced) {
              yield* plan.recordRefusal?.("session/new", SESSION_REFUSAL.shared) ?? Effect.void;
              return yield* AcpErrors.AcpRequestError.invalidRequest(
                `${SESSION_REFUSAL.shared} Enable the agent fence to run confined or shared turns on this provider.`,
                { method: "session/new" },
              );
            }
            const unfenced = Effect.fn("AvalonAcp.unfenced")(function* (
              cause: AvalonUnfencedLaunch,
            ) {
              yield* plan.recordRefusal?.("session/new", cause.message) ?? Effect.void;
              return yield* AcpErrors.AcpRequestError.invalidRequest(cause.message, {
                method: "session/new",
              });
            });
            // Any seat on a driver that keeps the user's own servers, rules and skills runs without them.
            const seat = { ...companyServers(input), isolatedProfile: true };
            if (plan.seat === "dream")
              return holdSeat(
                yield* make(seat),
                isAntigravity,
                (why) => plan.recordRefusal?.("session/new", why) ?? Effect.void,
              );
            const restrictClient = confined || (isAntigravity && confinedOrShared);
            const launchFence =
              isAntigravity && confinedOrShared
                ? {
                    thread: plan.thread,
                    run: plan.thread,
                    provider: agentFenceProvider("antigravity"),
                    internet: { mode: "none" as const, trusted: [] },
                  }
                : plan.fence;
            const opened = make({
              ...seat,
              ...(isAntigravity && plan.instructions !== undefined
                ? { sessionSystemPromptAppend: plan.instructions.text }
                : {}),
              processEnvironment: {
                // The driver merges thread variables over the host's environment before spawn.
                ...(keeps === undefined
                  ? {}
                  : Object.fromEntries(
                      Object.keys(environment)
                        .filter((key) => !seatVariable(key) && !keeps(key))
                        .map((key) => [key, undefined]),
                    )),
                ...input.processEnvironment,
                ...(plan.shell === undefined
                  ? {}
                  : {
                      PATH: plan.shell.path,
                      ...(plan.shell.agentName === undefined
                        ? {}
                        : { AVALON_AGENT_NAME: plan.shell.agentName }),
                    }),
              },
              clientCapabilities: restrictClient
                ? {
                    ...input.clientCapabilities,
                    fs: { readTextFile: false, writeTextFile: false },
                    terminal: false,
                  }
                : input.clientCapabilities,
            });
            // Its own scope, so a launch that went around the fence (a cgroup-contained or shell
            // launch skips the agent scope) is stopped before it is refused.
            const launched = yield* Scope.fork(yield* Scope.Scope);
            const runtime = yield* launchInFence(
              launchFence,
              opened.pipe(Effect.provideService(Scope.Scope, launched)),
              () => Scope.close(launched, Exit.void),
            ).pipe(Effect.catchTags({ AvalonUnfencedLaunch: unfenced }));
            return shaped(runtime, plan, isAntigravity, input.runtimePolicy.cwd ?? cwd);
          });
      };
    }),
  ).pipe(Layer.provide(Layer.merge(base, AvalonSessions.layer)));

/** ACP agents bring their own tools; Avalon reaches only what they ask for and what T3 serves them. */
export const acp = {
  driver: "acpRegistry",
  // ACP cannot refresh most harnesses’ tool lists mid-turn; the server proxy leaves it fixed.
  lookup: "avalon",
  sessionCarry: false,
  turnContextBeside: false,
  instructionPlacement: "system",
  capabilities: {},
  install,
} satisfies AvalonProvider<never>;

// The ACP shaper is already installed by the registry descriptor.
export const antigravity = {
  ...acp,
  driver: "antigravity",
  sessionCarry: "live",
  install: (base) => base,
} satisfies AvalonProvider<never>;
