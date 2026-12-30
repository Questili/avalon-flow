import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type * as CodexClient from "effect-codex-app-server/client";
import * as CodexRpc from "effect-codex-app-server/rpc";
import * as CodexErrors from "effect-codex-app-server/errors";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as CodexAdapter from "../../../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import { AGENT_THREAD_ENV } from "../../../../preview/PortScanner.ts";
import { sessionVariablePatterns } from "../../../claudeConfinement.ts";
import {
  COMPANY_SEAT_SERVERS,
  type AvalonSessionPlan,
  AvalonSessions,
  type AvalonShell,
} from "../session.ts";
import { pureCurlFetchUrl, shellOutsideRead, webHost } from "../shellOutsideRead.ts";
import { AvalonUnfencedLaunch } from "../../../fence/scope.ts";
import type { AvalonProvider } from "./provider.ts";

const DRIVER = "codex";

type Json = Schema.Json;
type Params = Readonly<Record<string, unknown>>;
type Client = CodexClient.CodexAppServerClient["Service"];

/** The ordinary T3 mount carries Avalon’s endpoint in a company-agent session. */
const AVALON_SERVER = "t3-code";

/**
 * Codex's own tools and the user's Codex extensions that an Avalon session never gets (codex-cli 0.169).
 * Explicit, because the user's config can switch experimental tools on for every thread. Skills
 * stay out as on Claude, whose Avalon sessions load no setting sources: no catalog, no bundled ones.
 */
export const CONFINED_CONFIG: Readonly<Record<string, Json>> = {
  web_search: "disabled",
  "skills.include_instructions": false,
  "skills.bundled.enabled": false,
  "agents.enabled": false,
  include_apply_patch_tool: false,
  "tools.view_image": false,
  "features.shell_tool": false,
  "features.unified_exec": false,
  "features.apps": false,
  "features.plugins": false,
  "features.memories": false,
  "features.hooks": false,
  "features.browser_use": false,
  "features.computer_use": false,
  "features.image_generation": false,
  "features.goals": false,
  "features.sleep_tool": false,
  "features.tool_suggest": false,
  "features.skill_mcp_dependency_install": false,
  "features.default_mode_request_user_input": false,
  "features.context_management": false,
  "context_management.experimental_mode": false,
};

/**
 * An owner-only turn's tools, as on Claude: shell and patches, each asked about first; cached web
 * search, which opens no page, so a query reaches no site (curl asks); image viewing. Unified exec
 * stays off: under full access Codex sends stdin to an open session unasked (`stdin_approval.rs`).
 */
export const FULL_SESSION_CONFIG: Readonly<Record<string, Json>> = {
  ...CONFINED_CONFIG,
  web_search: "cached",
  "tools.view_image": true,
  include_apply_patch_tool: true,
  "features.shell_tool": true,
  // A Codex sub-agent inherits the turn's approval policy and sandbox (codex-cli 0.169), so its
  // commands and patches ask Avalon on this same connection.
  "agents.enabled": true,
};

type Server = Readonly<Record<string, Json>>;
const isServer = (value: Json | undefined): value is Server =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Only T3's own MCP servers (`keep`): every other one T3's Tools settings mount is dropped, and
 * those and the user's own Codex servers are switched off by name.
 */
const onlyT3Server = (
  config: Readonly<Record<string, Json>> | null | undefined,
  userServers: ReadonlyArray<string>,
  keep: ReadonlySet<string> = COMPANY_SEAT_SERVERS,
) => {
  const kept: Record<string, Json> = { ...config };
  // Only servers from Codex's own config.toml (`userServers`) get `.enabled = false`: emitting
  // `.enabled = false` for a server absent from config.toml creates a transport-less table that
  // Codex rejects with `invalid transport`.
  const off = new Set(userServers);
  const nested = kept.mcp_servers;
  if (isServer(nested)) {
    kept.mcp_servers = Object.fromEntries(
      Object.entries(nested).filter(([name]) => keep.has(name)),
    );
  }
  for (const key of Object.keys(kept)) {
    if (!key.startsWith("mcp_servers.")) continue;
    const name = key.slice("mcp_servers.".length);
    if ([...keep].some((own) => name === own || name.startsWith(`${own}.`))) continue;
    delete kept[key];
  }
  for (const own of keep) off.delete(own);
  return {
    ...kept,
    ...Object.fromEntries([...off].map((name) => [`mcp_servers.${name}.enabled`, false])),
  };
};

/** T3's MCP server, calls approved (Avalon's gate checks each); every other server off. */
const avalonServersOnly = (params: Params, userServers: ReadonlyArray<string>) => {
  const config = { ...(params.config as Readonly<Record<string, Json>> | null | undefined) };
  // Codex defers per mount. Keep the MCP endpoint's fixed proxy toolbox available as direct calls,
  // even on a model with its own tool search; no second mount widens or churns that toolbox.
  const avalon = config[`mcp_servers.${AVALON_SERVER}`];
  if (isServer(avalon))
    config[`mcp_servers.${AVALON_SERVER}`] = {
      ...avalon,
      omit_tools_from: ["code_mode", "deferred"],
      default_tools_approval_mode: "approve",
    };
  delete config["mcp_servers.t3-code-direct"];
  return onlyT3Server(config, userServers, new Set([AVALON_SERVER]));
};

/** What a lead's seat already lacks, off for its tasks too: none outlasts the lead it serves. */
const DELEGATED_OFF: Readonly<Record<string, Json>> = {
  "features.unified_exec": false,
  "features.apps": false,
  "features.plugins": false,
  "features.hooks": false,
  "features.browser_use": false,
  "features.computer_use": false,
  "features.sleep_tool": false,
  "features.goals": false,
  "features.memories": false,
};

type UserConfig = {
  readonly servers: ReadonlyArray<string>;
  readonly provider: string | undefined;
};

/**
 * gpt-6.1 searches through Codex's own `/alpha/search` call, which Codex makes only on OpenAI's
 * provider unless a custom one says it serves it; the host's gateway does.
 */
const searchThrough = (provider: string | undefined): Readonly<Record<string, Json>> =>
  provider === undefined || provider === "openai"
    ? {}
    : { [`model_providers.${provider}.supports_standalone_web_search`]: true };

/** Claude's own sign-in and model routing, which a Claude seat keeps and a Codex shell never needs. */
const claudeModelVariable = /^(?:ANTHROPIC_|CLAUDE_|AWS_|VERTEX_REGION|CLOUD_ML_REGION$)/;

/**
 * The env a Claude agent's session gets (`sessionEnvironment`) less Claude's sign-in, the signing
 * `gh` first on PATH.
 */
const shellEnvironment = (shell: AvalonShell) => ({
  "shell_environment_policy.inherit": "all",
  "shell_environment_policy.include_only": [
    ...sessionVariablePatterns.filter((pattern) => !claudeModelVariable.test(pattern)),
    "AVALON_AGENT_NAME",
    AGENT_THREAD_ENV,
  ],
  ...signedShell(shell),
});
const signedShell = (shell: AvalonShell) => ({
  "shell_environment_policy.set.PATH": shell.path,
  ...(shell.agentName === undefined
    ? {}
    : { "shell_environment_policy.set.AVALON_AGENT_NAME": shell.agentName }),
});

/**
 * Codex asks before every command and patch under `untrusted` (no read-only shortcut in codex-cli
 * 0.169), and Avalon answers each ask from the plan (`avalonApprovals`); the guardian reviewer never does.
 */
const ASKING = { approvalPolicy: "untrusted", approvalsReviewer: "user" } as const;

/**
 * The plan on Codex's thread params. `confined`: no execution environment (shell, patches and
 * images fail), a read-only sandbox with no network, nothing asked, only T3's MCP servers.
 * `owner`: Codex's shell and patches with full access, as a Claude lead's Bash has, each asked.
 * `delegated`: T3's own task session, asking Avalon per command as a Claude task's hook does.
 */
const threadParams = (params: Params, plan: AvalonSessionPlan, user: UserConfig) => {
  const config = params.config as Readonly<Record<string, Json>> | null | undefined;
  if (plan.seat === "dream") return { ...params, config: onlyT3Server(config, user.servers) };
  // T3's own sandbox stays: Avalon adds its per-command check and the signing shell, and takes away
  // what the lead's own seat lacks.
  if (plan.seat === "delegated")
    return {
      ...params,
      ...ASKING,
      config: {
        ...onlyT3Server(config, user.servers),
        ...DELEGATED_OFF,
        ...(plan.shell === undefined ? {} : shellEnvironment(plan.shell)),
      },
    };
  const avalon = {
    ...params,
    baseInstructions: plan.instructions?.text,
    developerInstructions: null,
  };
  if (plan.seat === "confined")
    return {
      ...avalon,
      environments: [],
      approvalPolicy: "never",
      sandbox: "read-only",
      config: {
        ...avalonServersOnly(params, user.servers),
        ...CONFINED_CONFIG,
      },
    };
  return {
    ...avalon,
    ...ASKING,
    sandbox: "danger-full-access",
    config: {
      ...avalonServersOnly(params, user.servers),
      ...FULL_SESSION_CONFIG,
      ...searchThrough(user.provider),
      ...(plan.shell === undefined ? {} : shellEnvironment(plan.shell)),
    },
  };
};

/**
 * T3 sends full access on every turn; an Avalon turn keeps its thread's. T3's thread guidance
 * describes tools a lead doesn't have, as on Claude, so it goes.
 */
const turnParams = ({ additionalContext, ...params }: Params, plan: AvalonSessionPlan) =>
  plan.seat === "confined"
    ? {
        ...params,
        environments: [],
        approvalPolicy: "never",
        sandboxPolicy: { type: "readOnly", networkAccess: false },
      }
    : plan.seat === "owner"
      ? { ...params, ...ASKING, sandboxPolicy: { type: "dangerFullAccess" } }
      : { ...params, ...(additionalContext === undefined ? {} : { additionalContext }), ...ASKING };

// A fork is a new thread T3 starts from another's history: it is placed like a start.
const THREAD_METHODS = new Set(["thread/start", "thread/resume", "thread/fork"]);
const TURN_INPUT = new Set(["turn/start", "turn/steer"]);
const REWRITTEN = new Set([...THREAD_METHODS, ...TURN_INPUT, "thread/inject_items"]);

/** After a compaction T3 puts its thread guidance back (`restoreAdditionalContext`); not on Avalon's. */
const isT3Guidance = (item: unknown) => {
  const content = (item as { content?: ReadonlyArray<{ text?: unknown }> }).content;
  const text = Array.isArray(content) ? content[0]?.text : undefined;
  return typeof text === "string" && text.startsWith("<t3_code_");
};
const withoutT3Guidance = (params: Params) => ({
  ...params,
  items: (Array.isArray(params.items) ? params.items : []).filter((item) => !isT3Guidance(item)),
});

/** The user's Codex MCP servers and model provider as Codex resolves them for this cwd. */
const ConfigRead = Schema.Struct({
  config: Schema.Struct({
    mcp_servers: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
    model_provider: Schema.optional(Schema.NullOr(Schema.String)),
  }),
});
const decodeConfigRead = Schema.decodeUnknownEffect(ConfigRead);

/**
 * `request` encodes through the stable schema, which drops `environments`; the rewritten calls go
 * raw and their answers decode as the typed client would. A rewrite of `null` leaves the call as
 * the adapter made it.
 */
const rewriting = (
  client: Client,
  rewrite: (
    method: string,
    params: Params,
  ) => Effect.Effect<Params | null, CodexErrors.CodexAppServerError>,
  answered: (method: string, params: Params, answer: unknown) => void,
): Client => {
  const sent = (method: string, params: Params) =>
    client.raw
      .request(method, params)
      .pipe(Effect.tap((answer) => Effect.sync(() => answered(method, params, answer))));
  const raw = (method: string, params: unknown) =>
    rewrite(method, (params ?? {}) as Params).pipe(
      Effect.flatMap((rewritten) => sent(method, rewritten ?? ((params ?? {}) as Params))),
    );
  return {
    ...client,
    raw: { ...client.raw, request: raw as typeof client.raw.request },
    request: ((method: CodexRpc.ClientRequestMethod, payload: unknown) => {
      if (!REWRITTEN.has(method)) return client.request(method, payload as never);
      const schema = CodexRpc.CLIENT_REQUEST_RESPONSES[method] as Schema.Codec<unknown, unknown>;
      return rewrite(method, payload as Params).pipe(
        Effect.flatMap((rewritten) =>
          rewritten === null
            ? client.request(method, payload as never)
            : sent(method, rewritten).pipe(
                Effect.flatMap((answer) =>
                  Schema.decodeUnknownEffect(schema)(answer).pipe(
                    Effect.mapError((error) =>
                      CodexErrors.CodexAppServerProtocolParseError.fromSchemaError(
                        "decode-response-payload",
                        error,
                        { method },
                      ),
                    ),
                  ),
                ),
              ),
        ),
      );
    }) as typeof client.request,
  };
};

type Answers = {
  readonly [M in CodexRpc.ServerRequestMethod]?: (
    payload: CodexRpc.ServerRequestParamsByMethod[M],
  ) => Effect.Effect<CodexRpc.ServerRequestResponsesByMethod[M], CodexErrors.CodexAppServerError>;
};

/**
 * Avalon decides Codex's asks on its threads itself, for the asking turn as it is now. A v2 decline
 * carries no text, so the reason goes as one steer into the asking turn; a failed steer is only
 * logged, since a timed-out one may have arrived and no other turn may read a stale reason.
 */
const avalonApprovals = (
  client: Client,
  planFor: (nativeThreadId: string) => AvalonSessionPlan | undefined,
  onApprovedFetch?: (nativeThreadId: string, itemId: string) => void,
): Answers => {
  const admit = (
    nativeThreadId: string,
    attempted: string,
    command?: string | ReadonlyArray<string> | null,
    itemId?: string,
  ) => {
    const plan = planFor(nativeThreadId);
    if (plan === undefined) return Effect.undefined;
    const pureFetchUrl = pureCurlFetchUrl(command);
    const decision =
      pureFetchUrl !== undefined
        ? plan.providerWebFetch(pureFetchUrl, { exactSpelling: true }).pipe(
            Effect.tap((outcome) =>
              outcome.refusal === undefined && itemId !== undefined
                ? Effect.sync(() => onApprovedFetch?.(nativeThreadId, itemId))
                : Effect.void,
            ),
            Effect.map((outcome) => outcome.refusal),
          )
        : plan.refusal.pipe(
            Effect.flatMap((reason) => {
              if (reason !== undefined) return Effect.succeed(reason);
              const read = shellOutsideRead(command);
              return read === undefined ? Effect.undefined : plan.webRead(read.host);
            }),
          );
    return decision.pipe(
      Effect.tap((why) =>
        why === undefined ? Effect.void : (plan.recordRefusal?.(attempted, why) ?? Effect.void),
      ),
    );
  };
  const decided = (
    asked: { readonly threadId: string; readonly turnId: string; readonly itemId?: string },
    attempted: string,
    command?: string | null,
  ) =>
    admit(asked.threadId, attempted, command, asked.itemId).pipe(
      Effect.tap((why) => (why === undefined ? Effect.void : told(asked, why))),
    );
  const told = (asked: { readonly threadId: string; readonly turnId: string }, why: string) =>
    client
      .request("turn/steer", {
        threadId: asked.threadId,
        expectedTurnId: asked.turnId,
        input: [{ type: "text", text: why }],
      })
      .pipe(
        Effect.asVoid,
        Effect.catch((error) =>
          Effect.logWarning("Avalon could not tell a Codex agent why its call was refused.", {
            threadId: asked.threadId,
            turnId: asked.turnId,
            error: error._tag,
          }),
        ),
      );
  const legacy = (
    asked: { readonly conversationId: string },
    attempted: string,
    command?: ReadonlyArray<string>,
  ) =>
    admit(asked.conversationId, attempted, command).pipe(
      Effect.map((why) => ({
        decision: why === undefined ? ("approved" as const) : { denied: { rejection: why } },
      })),
    );
  return {
    "item/commandExecution/requestApproval": (asked) =>
      decided(asked, "item/commandExecution/requestApproval", asked.command).pipe(
        Effect.map((why) => ({ decision: why === undefined ? "accept" : "decline" })),
      ),
    "item/fileChange/requestApproval": (asked) =>
      decided(asked, "item/fileChange/requestApproval").pipe(
        Effect.map((why) => ({ decision: why === undefined ? "accept" : "decline" })),
      ),
    // Full access already holds what an admitted call needs; nothing more is ever granted.
    "item/permissions/requestApproval": () => Effect.succeed({ permissions: {} }),
    execCommandApproval: (asked) => legacy(asked, "execCommandApproval", asked.command),
    applyPatchApproval: (asked) => legacy(asked, "applyPatchApproval"),
  };
};

/** The native thread an ask comes from: v2 asks name it, legacy ones name the conversation. */
const askingThread = (payload: unknown) => {
  const asked = payload as { readonly threadId?: unknown; readonly conversationId?: unknown };
  return String(asked.threadId ?? asked.conversationId ?? "");
};

/** Avalon answers the asks of its own threads; any other thread's go to T3's handler as before. */
const answering = (
  client: Client,
  answers: Answers,
  ours: (native: string) => boolean,
): Client => ({
  ...client,
  handleServerRequest: ((
    method: CodexRpc.ServerRequestMethod,
    handler: (payload: unknown) => Effect.Effect<unknown, CodexErrors.CodexAppServerError>,
  ) => {
    const answer = answers[method] as typeof handler | undefined;
    return client.handleServerRequest(
      method,
      (answer === undefined
        ? handler
        : (payload: unknown) =>
            ours(askingThread(payload)) ? answer(payload) : handler(payload)) as never,
    );
  }) as Client["handleServerRequest"],
});

/**
 * One app-server serves a whole Codex instance, so each thread is placed when it starts, from the
 * T3 thread T3 names in its shell env, never by the thread that opened the process; a Codex
 * sub-agent answers to its parent's plan.
 */
const install = <E, R>(base: Layer.Layer<CodexAdapter.CodexAppServerClientFactory, E, R>) =>
  Layer.effect(
    CodexAdapter.CodexAppServerClientFactory,
    Effect.gen(function* () {
      const factory = yield* CodexAdapter.CodexAppServerClientFactory;
      const sessions = yield* AvalonSessions;
      if (!sessions.enabled) return factory;
      return CodexAdapter.CodexAppServerClientFactory.of({
        open: Effect.fn("AvalonCodex.open")(function* (input) {
          const client = yield* factory.open(input);
          // Codex reads config.toml again for each thread, so a server added later is seen.
          const userConfig = Effect.fn("AvalonCodex.userConfig")(function* (
            cwd: string | undefined,
          ) {
            const answer = yield* client.raw.request(
              "config/read",
              cwd === undefined ? {} : { cwd },
            );
            const read = yield* decodeConfigRead(answer).pipe(Effect.orDie);
            const found: UserConfig = {
              servers: Object.keys(read.config.mcp_servers ?? {}),
              provider: read.config.model_provider ?? undefined,
            };
            return found;
          });
          const seats = new Map<string, AvalonSessionPlan>();
          const starting = new Map<ThreadId, AvalonSessionPlan>();
          const approvedFetches = new Set<string>();
          const fetchKey = (threadId: string, itemId: string) => `${threadId}\0${itemId}`;
          yield* client.handleServerNotification("thread/started", ({ thread }) =>
            Effect.sync(() => {
              const parent = thread.parentThreadId ? seats.get(thread.parentThreadId) : undefined;
              if (parent !== undefined) seats.set(thread.id, parent);
            }),
          );
          for (const method of ["item/started", "item/completed"] as const)
            yield* client.handleServerNotification(method, ({ item, threadId }) => {
              const plan = seats.get(threadId);
              if (plan?.seat !== "owner" && plan?.seat !== "delegated") return Effect.void;
              // Codex may announce a command's start while approval is still pending.
              if (
                item.type === "commandExecution" &&
                method === "item/completed" &&
                (item.status === "completed" || item.status === "failed")
              ) {
                const approvedFetch = approvedFetches.delete(fetchKey(threadId, item.id));
                if (approvedFetch && item.status === "completed") {
                  const output = item.aggregatedOutput;
                  return typeof output === "string" && output !== ""
                    ? plan.recordWebLinks({ texts: [output] })
                    : Effect.void;
                }
                const read = shellOutsideRead(item.command);
                return read === undefined
                  ? Effect.void
                  : plan.webRead(read.host).pipe(Effect.asVoid);
              }
              if (item.type !== "webSearch") return Effect.void;
              const action = item.action;
              const pageUrl =
                action?.type === "openPage" || action?.type === "findInPage"
                  ? action.url
                  : undefined;
              const host = webHost(pageUrl);
              const mark = plan.webRead(host).pipe(Effect.asVoid);
              return method === "item/completed" && typeof pageUrl === "string"
                ? mark.pipe(Effect.andThen(plan.recordWebLinks({ urls: [pageUrl] })))
                : mark;
            });
          const t3Thread = (params: Params) => {
            const settings = params.config as Readonly<Record<string, unknown>> | null | undefined;
            const id = settings?.[`shell_environment_policy.set.${AGENT_THREAD_ENV}`];
            return typeof id === "string" ? ThreadId.make(id) : input.threadId;
          };
          const placed = Effect.fn("AvalonCodex.place")(function* (method: string, params: Params) {
            const thread = t3Thread(params);
            const cwd = typeof params.cwd === "string" ? params.cwd : input.runtimePolicy.cwd;
            const plan = yield* sessions
              .plan({
                threadId: thread,
                driver: DRIVER,
                path: input.environment.PATH,
              })
              .pipe(
                Effect.mapError(
                  (cause) =>
                    new CodexErrors.CodexAppServerRequestError({
                      code: -32603,
                      errorMessage: cause.message,
                      cause,
                    }),
                ),
              );
            if (plan === undefined) return null;
            // One app-server serves every thread, so no thread's work can start inside its fence.
            if (plan.fence !== undefined) {
              const cause = new AvalonUnfencedLaunch({
                reason: "Codex runs every thread in one shared process the fence can't hold.",
              });
              yield* plan.recordRefusal?.(method, cause.message) ?? Effect.void;
              return yield* new CodexErrors.CodexAppServerRequestError({
                code: -32603,
                errorMessage: cause.message,
                cause,
              });
            }
            if (plan.seat !== "dream") {
              starting.set(thread, plan);
              // A fork's `threadId` is the thread it copies; its own id comes in the answer.
              if (method === "thread/resume" && typeof params.threadId === "string")
                seats.set(params.threadId, plan);
            }
            const user = yield* userConfig(cwd ?? undefined);
            return threadParams(params, plan, user);
          });
          const asked = answering(
            client,
            avalonApprovals(
              client,
              (native) => seats.get(native),
              (native, itemId) => void approvedFetches.add(fetchKey(native, itemId)),
            ),
            (native) => seats.has(native),
          );
          return rewriting(
            asked,
            (method, params) => {
              const plan =
                typeof params.threadId === "string" ? seats.get(params.threadId) : undefined;
              if (TURN_INPUT.has(method))
                return Effect.succeed(
                  plan === undefined || method === "turn/steer" ? null : turnParams(params, plan),
                );
              if (method === "thread/inject_items")
                return Effect.succeed(
                  plan === undefined || plan.seat === "delegated"
                    ? null
                    : withoutT3Guidance(params),
                );
              return THREAD_METHODS.has(method) ? placed(method, params) : Effect.succeed(null);
            },
            (method, params, answer) => {
              const native = (answer as { thread?: { id?: unknown } } | null)?.thread?.id;
              const plan = starting.get(t3Thread(params));
              if (THREAD_METHODS.has(method) && typeof native === "string" && plan !== undefined)
                seats.set(native, plan);
            },
          );
        }),
      });
    }),
  ).pipe(Layer.provide(Layer.merge(base, AvalonSessions.layer)));

/** Codex's built-ins by what they do (codex-cli 0.169); it has no page fetch or open sessions. */
export const codex = {
  driver: DRIVER,
  lookup: "avalon",
  sessionCarry: "live",
  turnContextBeside: false,
  instructionPlacement: "system",
  capabilities: {
    shell: ["shell", "exec_command"],
    readFiles: ["shell"],
    editFiles: ["apply_patch"],
    webSearch: ["web_search"],
    viewImage: ["view_image"],
    subAgents: ["spawn_agent"],
  },
  install,
} satisfies AvalonProvider<CodexAdapter.CodexAppServerClientFactory>;
