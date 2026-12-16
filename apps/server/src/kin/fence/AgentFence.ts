// oxlint-disable effecttsgo/node-builtin-import -- UUIDs and executable path resolution come from Node.
import * as NodeCrypto from "node:crypto";

import {
  agentFenceFolderId,
  agentFenceLabel,
  type AgentFenceBackend,
  type AgentFenceProviderId,
  type AgentFenceInternetPolicy,
  type AgentFenceRequest,
  type AgentFenceStatus,
  isAgentFenceProviderId,
  type AgentScopeCommand,
  type AgentScopeShape,
} from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { agentFenceSwitchedOn, agentFenceToggle } from "./switch.ts";
import { KEPT_CLAUDE_PROJECTS, SAFE_ID_PATTERN } from "../../../../../ops/kin/agent/protocol.ts";

export const EXPECTED_FENCE_VERSION = 6;
/** The oldest installed runner this server still uses. A version 5 runner keeps no Claude sessions. */
const OLDEST_FENCE_VERSION = 5;
const KEEPS_SESSIONS_FROM = 6;
const NATIVE_SESSION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const FENCE_VERSION_PATH = "/etc/kin-agent/version";
const FENCE_SOCKET_PATH = "/run/kin-agent/runner.sock";
const DEFAULT_AGENT_ROOT = "/var/lib/kin-agent";
/** Where setup.sh installs the runner, its client, and the Node that runs them (root-owned). */
const LINUX_RUNNER_DIR = "/opt/kin-agent";
/** Default-deny: a run reaches only its provider's hosts unless the caller names more. */
const DEFAULT_INTERNET: AgentFenceInternetPolicy = { mode: "none", trusted: [] };
/** Launches whose OOM marker and request file the server still answers for. */
const MAX_TRACKED_LAUNCHES = 1024;
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/**
 * The only environment variables a fenced request may carry: never server secrets or runner-owned
 * variables (HOME, TMPDIR, PATH, *PROXY*, LD_*). Providers sign in from here alone; folders naming
 * the server's home (CLAUDE_CONFIG_DIR, CODEX_HOME) stay out, as the run has its own home.
 */
export const FENCED_ENV_ALLOWLIST = {
  common: [
    "TERM",
    "COLORTERM",
    "NO_COLOR",
    "FORCE_COLOR",
    "TZ",
    "LC_ALL",
    "LC_CTYPE",
    "CI",
    "T3CODE_AGENT_THREAD",
    "MCP_CONNECTION_NONBLOCKING",
    "MAX_MCP_OUTPUT_TOKENS",
    "MCP_TIMEOUT",
    "MCP_TOOL_TIMEOUT",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ],
  claude: [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    // `claude setup-token`'s long-lived subscription token: the subscription's only route in.
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_TASK_LIST_ID",
    "CLAUDE_CODE_RESUME_INTERRUPTED_TURN",
    "CLAUDE_CODE_RESUME_REASON",
    "CLAUDE_CODE_EFFORT_LEVEL",
    "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    "CLAUDE_CODE_ENABLE_TELEMETRY",
    "CLAUDE_CODE_DISABLE_TERMINAL_TITLE",
    "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE",
    "ENABLE_TOOL_SEARCH",
    "MAX_THINKING_TOKENS",
    "API_TIMEOUT_MS",
  ],
  codex: [
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_ORGANIZATION",
    "OPENAI_PROJECT",
    "CODEX_API_KEY",
    "CODEX_OSS_BASE_URL",
  ],
  none: [],
  /** Only when the fence request asks for GitHub; the runner's proxy keeps it to GitHub's hosts. */
  github: ["GH_TOKEN", "GITHUB_TOKEN"],
} as const;

export class AgentFenceUnavailableError extends Schema.TaggedError<AgentFenceUnavailableError>()(
  "AgentFenceUnavailableError",
  {
    backend: Schema.Literals(["linux-runner", "local-sandbox", "none"]),
    reason: Schema.String,
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export interface AgentFenceProbeResult {
  readonly ok: boolean;
  readonly backend: AgentFenceBackend;
  readonly lines: ReadonlyArray<string>;
  readonly apparmor?: string | undefined;
  readonly bwrapVersion?: string | undefined;
  readonly error?: string | undefined;
}

export interface AgentFenceWrapInput {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly fence: AgentFenceRequest;
}

export interface AgentFenceOptions {
  readonly agentDir?: string | undefined;
  readonly agentRoot?: string | undefined;
  readonly nodePath?: string | undefined;
  readonly socketPath?: string | undefined;
  readonly versionPath?: string | undefined;
  readonly runtimeDir?: string | undefined;
}

export interface AgentFenceShape {
  readonly status: Effect.Effect<AgentFenceStatus>;
  readonly probe: (options?: {
    readonly offline?: boolean | undefined;
    readonly onlineUrl?: string | undefined;
    readonly canaryPath?: string | undefined;
  }) => Effect.Effect<AgentFenceProbeResult>;
  readonly wrap: (
    input: AgentFenceWrapInput,
  ) => Effect.Effect<AgentScopeCommand, AgentFenceUnavailableError>;
  readonly oomKilled: (threadId: string, runId?: string) => Effect.Effect<boolean>;
  /** Whether the thread's fenced Claude runs kept this session, asked of a short run in its own sandbox. */
  readonly keptSession: (threadId: string, sessionId: string) => Effect.Effect<boolean>;
  readonly clear: (threadId: string, runId?: string) => Effect.Effect<void>;
  /** Decorates an AgentScope so calls carrying `fence` route through this service; unfenced calls pass through untouched. */
  readonly decorateScope: (inner: AgentScopeShape) => AgentScopeShape;
}

export class AgentFence extends Context.Service<AgentFence, AgentFenceShape>()(
  "t3/kin/fence/AgentFence",
) {}

export function parseFenceVersion(text: string): number | undefined {
  const match = /^FENCE_VERSION=(\d+)$/m.exec(text.trim());
  if (match === null) return undefined;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseFenceMcpPort(text: string): number | undefined {
  const match = /^FENCE_MCP_PORT=(\d+)$/m.exec(text.trim());
  if (match === null) return undefined;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : undefined;
}

export function parseProbeLines(
  backend: AgentFenceBackend,
  exitCode: number,
  stdout: string,
  stderr: string,
): AgentFenceProbeResult {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  let apparmor: string | undefined;
  let bwrapVersion: string | undefined;
  const failures: string[] = [];
  for (const line of lines) {
    if (line.startsWith("INFO apparmor:")) apparmor = line.slice("INFO apparmor:".length).trim();
    else if (line.startsWith("INFO bwrap:")) bwrapVersion = line.slice("INFO bwrap:".length).trim();
    else if (line.startsWith("FAIL ")) failures.push(line);
  }
  const ok = exitCode === 0 && failures.length === 0;
  const error = ok
    ? undefined
    : failures[0] || stderr.trim() || `self-test exited with code ${exitCode}`;
  return { ok, backend, lines, apparmor, bwrapVersion, error };
}

export function selectFencedEnv(
  env: NodeJS.ProcessEnv | undefined,
  provider: AgentFenceProviderId,
  credentials?: AgentFenceRequest["credentials"],
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env) return out;
  const providerKeys: ReadonlyArray<string> =
    provider === "claude"
      ? FENCED_ENV_ALLOWLIST.claude
      : provider === "codex"
        ? FENCED_ENV_ALLOWLIST.codex
        : FENCED_ENV_ALLOWLIST.none;
  const allowed = new Set<string>([
    ...FENCED_ENV_ALLOWLIST.common,
    ...providerKeys,
    ...(credentials?.github === true ? FENCED_ENV_ALLOWLIST.github : []),
  ]);
  for (const key of allowed) {
    const value = env[key];
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

function remapHostToolExecutable(
  command: string,
  hostHome: string | undefined,
  baseDir: string,
  agentRoot: string,
): string {
  const toolsRoot = `${agentRoot.endsWith("/") ? agentRoot.slice(0, -1) : agentRoot}/tools`;
  const cleanBase = baseDir.endsWith("/") ? baseDir.slice(0, -1) : baseDir;
  const mappings: Array<readonly [string, string]> = [
    [`${cleanBase}/kin-tools/`, `${toolsRoot}/kin-tools/`],
  ];
  if (hostHome) {
    const cleanHome = hostHome.endsWith("/") ? hostHome.slice(0, -1) : hostHome;
    mappings.push(
      [`${cleanHome}/.local/share/mise/installs/`, `${toolsRoot}/mise/installs/`],
      [`${cleanHome}/.local/share/claude/`, `${toolsRoot}/claude/`],
    );
  }
  for (const [fromPrefix, toPrefix] of mappings) {
    if (command.startsWith(fromPrefix)) {
      return `${toPrefix}${command.slice(fromPrefix.length)}`;
    }
  }
  return command;
}

/**
 * On Linux the server talks to the root-installed runner, so it runs setup.sh's root-owned copy of
 * the client with the Node beside it; elsewhere the build's own copy with the server's Node.
 */
export function defaultAgentPaths(input: {
  readonly platform: NodeJS.Platform;
  readonly buildAgentDir: string;
  readonly execPath: string;
}): { readonly agentDir: string; readonly nodePath: string } {
  return input.platform === "linux"
    ? { agentDir: LINUX_RUNNER_DIR, nodePath: `${LINUX_RUNNER_DIR}/node` }
    : { agentDir: input.buildAgentDir, nodePath: input.execPath };
}

export const make = Effect.fn("AgentFence.make")(function* (options: AgentFenceOptions = {}) {
  const platform = yield* HostProcess.Platform;
  const hostEnv = yield* HostProcess.Environment;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const config = yield* ServerConfig.ServerConfig;

  const defaults = defaultAgentPaths({
    platform,
    buildAgentDir: path.resolve(config.cwd, "ops/kin/agent"),
    execPath: process.execPath,
  });
  const agentDir = options.agentDir ?? defaults.agentDir;
  const agentRoot = options.agentRoot ?? DEFAULT_AGENT_ROOT;
  const nodePath = options.nodePath ?? defaults.nodePath;
  const socketPath = options.socketPath ?? FENCE_SOCKET_PATH;
  const versionPath = options.versionPath ?? FENCE_VERSION_PATH;
  const runtimeDir = options.runtimeDir ?? path.join(config.stateDir, "run", "agent-fence");
  // A client reads its request file the moment it starts, so any left now belongs to no live run
  // and may hold a sign-in; an OOM marker left now answers for no run this server tracks.
  yield* fileSystem.readDirectory(runtimeDir).pipe(
    Effect.flatMap((names) =>
      Effect.forEach(
        names.filter((name) => name.startsWith("req-") || name.startsWith("oom-")),
        (name) => fileSystem.remove(path.join(runtimeDir, name)).pipe(Effect.ignore),
        { discard: true },
      ),
    ),
    Effect.ignore,
  );

  const clientScript = path.join(agentDir, "client.ts");
  const runnerScript = path.join(agentDir, "runner.ts");
  const runtimePkg = path.join(agentDir, "node_modules");

  const exists = (target: string) =>
    fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));

  const detectStatus = Effect.fn("AgentFence.status")(
    function* (): Effect.fn.Return<AgentFenceStatus> {
      // Off unless the owner set it on: with it off, nothing about today's runs changes.
      const toggle = agentFenceToggle(hostEnv);
      if (!agentFenceSwitchedOn(hostEnv)) {
        const reason =
          toggle === ""
            ? "not switched on (set KIN_AGENT_FENCE=on in the host's service.env)"
            : `switched off by KIN_AGENT_FENCE=${toggle}: only KIN_AGENT_FENCE=on turns it on`;
        return { backend: "none", label: agentFenceLabel("none", reason), reason };
      }

      if (platform !== "linux" && platform !== "darwin") {
        const reason = "plain Windows has no agent fence; run inside WSL";
        return { backend: "none", label: agentFenceLabel("none", reason), reason };
      }

      if (platform === "linux") {
        if (!(yield* exists(clientScript)) || !(yield* exists(nodePath))) {
          const reason = `the agent fence runner is not installed in ${agentDir} (run sudo /root/kin-ops/ops/kin/host/setup.sh)`;
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        const versionText = yield* fileSystem
          .readFileString(versionPath)
          .pipe(Effect.orElseSucceed(() => ""));
        const fenceVersion = parseFenceVersion(versionText);
        const fenceMcpPort = parseFenceMcpPort(versionText);
        const hasSocket = yield* exists(socketPath);

        if (versionText.trim().length === 0 && !hasSocket) {
          const reason =
            "the agent fence host unit is not installed on this Linux computer (run sudo /root/kin-ops/ops/kin/host/setup.sh)";
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        if (fenceVersion === undefined) {
          const reason =
            "the agent fence version file (/etc/kin-agent/version) is missing or unreadable (re-run sudo /root/kin-ops/ops/kin/host/setup.sh)";
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        if (fenceVersion < OLDEST_FENCE_VERSION || fenceVersion > EXPECTED_FENCE_VERSION) {
          const reason = `the installed agent fence is version ${fenceVersion}, but Avalon Flow needs version ${EXPECTED_FENCE_VERSION} (re-run sudo /root/kin-ops/ops/kin/host/setup.sh)`;
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        if (fenceMcpPort !== undefined && config.port > 0 && fenceMcpPort !== config.port) {
          const reason = `the agent fence unit is set for port ${fenceMcpPort}, but Avalon Flow is listening on port ${config.port} (re-run sudo /root/kin-ops/ops/kin/host/setup.sh)`;
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        if (!hasSocket) {
          const reason =
            "the agent fence runner socket (/run/kin-agent/runner.sock) is not listening (start kin-agent.socket or re-run sudo /root/kin-ops/ops/kin/host/setup.sh)";
          return { backend: "none", label: agentFenceLabel("none", reason), reason };
        }
        return {
          backend: "linux-runner",
          label: agentFenceLabel("linux-runner"),
          fenceVersion,
        };
      }

      // macOS: local-sandbox via Seatbelt (same user, no second account).
      const hasRunner = (yield* exists(runnerScript)) && (yield* exists(clientScript));
      if (!hasRunner) {
        const reason = "agent runner files are not installed in this build";
        return { backend: "none", label: agentFenceLabel("none", reason), reason };
      }
      if (!(yield* exists(runtimePkg))) {
        const reason = "sandbox runtime dependencies are not installed";
        return { backend: "none", label: agentFenceLabel("none", reason), reason };
      }
      return {
        backend: "local-sandbox",
        label: agentFenceLabel("local-sandbox"),
      };
    },
  );

  type LaunchState = {
    readonly thread: string;
    readonly run: string;
    readonly markerPath: string;
    /** Holds the run's sign-in until the client reads it; removed here if it never started. */
    readonly requestPath: string;
    oomKilled: boolean;
  };
  /** Every launch on its own, oldest first: two launches of one run id never share a record. */
  const launches = new Map<string, LaunchState>();
  const forgetLaunch = Effect.fn("AgentFence.forgetLaunch")(function* (
    token: string,
    launch: LaunchState,
  ) {
    launches.delete(token);
    yield* fileSystem.remove(launch.markerPath).pipe(Effect.ignore);
    yield* fileSystem.remove(launch.requestPath).pipe(Effect.ignore);
  });
  const launchesOf = (safeThread: string, safeRun: string | undefined) =>
    [...launches].filter(
      ([, launch]) =>
        launch.thread === safeThread && (safeRun === undefined || launch.run === safeRun),
    );

  const toSafeThreadId = (raw: string): string | undefined => {
    if (raw.trim().length === 0) return undefined;
    const derived = agentFenceFolderId(raw, "t");
    return SAFE_ID_PATTERN.test(derived) ? derived : undefined;
  };
  const toSafeRunId = (raw: string): string | undefined => {
    if (raw.trim().length === 0) return undefined;
    const derived = agentFenceFolderId(raw, "r");
    return SAFE_ID_PATTERN.test(derived) ? derived : undefined;
  };

  const wrap: AgentFenceShape["wrap"] = Effect.fn("AgentFence.wrap")(function* (input) {
    const safeThread = toSafeThreadId(input.fence.thread);
    if (safeThread === undefined) {
      return yield* new AgentFenceUnavailableError({
        backend: "none",
        reason: `invalid fence thread id: ${input.fence.thread}`,
      });
    }
    const safeRun = toSafeRunId(input.fence.run);
    if (safeRun === undefined) {
      return yield* new AgentFenceUnavailableError({
        backend: "none",
        reason: `invalid fence run id: ${input.fence.run}`,
      });
    }
    // Typed at compile time, checked again here: the runner refuses any other provider.
    if (!isAgentFenceProviderId(input.fence.provider)) {
      return yield* new AgentFenceUnavailableError({
        backend: "none",
        reason: `invalid fence provider: ${String(input.fence.provider)}`,
      });
    }

    const current = yield* detectStatus();
    if (
      current.backend === "none" ||
      (platform === "linux" && current.backend !== "linux-runner")
    ) {
      return yield* new AgentFenceUnavailableError({
        backend: "none",
        reason: current.reason ?? "agent fence is unavailable",
      });
    }

    yield* fileSystem.makeDirectory(runtimeDir, { recursive: true, mode: 0o700 }).pipe(
      Effect.mapError(
        (err) =>
          new AgentFenceUnavailableError({
            backend: current.backend,
            reason: `could not prepare fence runtime dir: ${err.message}`,
          }),
      ),
    );

    // The fence picks the folder: a run works in its thread's own folder, or a folder below it.
    const workDir = path.join(agentRoot, "work", safeThread);
    const asked = path.resolve(workDir, input.cwd);
    const inside = asked === workDir || asked.startsWith(`${workDir}/`);
    const cwd = inside ? asked : workDir;
    if (!inside)
      yield* Effect.logDebug("AgentFence: the run works in its thread's own folder", {
        asked: input.cwd,
        folder: workDir,
      });

    const token = NodeCrypto.randomUUID();
    const requestPath = path.join(runtimeDir, `req-${safeRun}-${token}.json`);
    const oomPath = path.join(runtimeDir, `oom-${safeRun}-${token}`);
    const command =
      current.backend === "linux-runner"
        ? remapHostToolExecutable(input.command, hostEnv.HOME, config.baseDir, agentRoot)
        : input.command;

    const payload = {
      type: "request",
      kind: "run",
      thread: safeThread,
      // A fresh id per launch, so two launches of one run share nothing; the OOM map below
      // stays keyed by the caller's own id.
      run: agentFenceFolderId(`${input.fence.run}:${token}`, "r"),
      argv: [command, ...input.args],
      cwd,
      env: selectFencedEnv(input.env, input.fence.provider, input.fence.credentials),
      internet: input.fence.internet ?? DEFAULT_INTERNET,
      provider: input.fence.provider,
      ...(input.fence.credentials?.github === true ? { credentials: { github: true } } : {}),
    };

    const encodedPayload = yield* encodeJson(payload).pipe(
      Effect.mapError(
        (err) =>
          new AgentFenceUnavailableError({
            backend: current.backend,
            reason: `could not encode fence request: ${err.message}`,
          }),
      ),
    );

    // Critique M6: write a 0600 request file in a kin-private runtime folder and pass
    // `--request-file` (read then unlinked at once by client.ts / runner.ts --local).
    yield* fileSystem.writeFileString(requestPath, encodedPayload, { mode: 0o600 }).pipe(
      Effect.mapError(
        (err) =>
          new AgentFenceUnavailableError({
            backend: current.backend,
            reason: `could not write fence request file: ${err.message}`,
          }),
      ),
    );

    launches.set(token, {
      thread: safeThread,
      run: safeRun,
      markerPath: oomPath,
      requestPath,
      oomKilled: false,
    });
    // Bounded: a caller that never clears loses its oldest launches' records, never memory.
    for (const [oldest, launch] of launches) {
      if (launches.size <= MAX_TRACKED_LAUNCHES) break;
      yield* forgetLaunch(oldest, launch);
    }

    if (current.backend === "linux-runner") {
      return {
        command: nodePath,
        args: [
          clientScript,
          "--request-file",
          requestPath,
          "--socket",
          socketPath,
          "--oom-file",
          oomPath,
          "--",
        ],
      } satisfies AgentScopeCommand;
    }

    return {
      command: nodePath,
      args: [runnerScript, "--local", "--request-file", requestPath, "--oom-file", oomPath, "--"],
    } satisfies AgentScopeCommand;
  });

  const probe: AgentFenceShape["probe"] = Effect.fn("AgentFence.probe")(function* (probeOpts) {
    const current = yield* detectStatus();
    if (current.backend === "none") {
      return {
        ok: false,
        backend: "none",
        lines: [],
        error: current.reason ?? "agent fence is unavailable",
      };
    }
    const args: string[] = [clientScript, "--selftest", "--mcp-port", String(config.port)];
    if (current.backend === "local-sandbox") {
      args.push("--local");
    } else {
      args.push("--socket", socketPath);
    }
    if (probeOpts?.offline) args.push("--offline");
    if (probeOpts?.onlineUrl) args.push("--online-url", probeOpts.onlineUrl);
    if (probeOpts?.canaryPath) args.push("--canary", probeOpts.canaryPath);

    const res = yield* runner.run({ command: nodePath, args }).pipe(Effect.option);
    if (res._tag === "None") {
      return {
        ok: false,
        backend: current.backend,
        lines: [],
        error: "self-test command failed to execute",
      };
    }
    return parseProbeLines(
      current.backend,
      res.value.code ?? 1,
      res.value.stdout,
      res.value.stderr,
    );
  });

  const oomKilled: AgentFenceShape["oomKilled"] = Effect.fn("AgentFence.oomKilled")(
    function* (threadId, runId) {
      const safeThread = toSafeThreadId(threadId);
      if (safeThread === undefined) return false;
      const safeRun = runId === undefined ? undefined : toSafeRunId(runId);
      if (runId !== undefined && safeRun === undefined) return false;
      for (const [, tracked] of launchesOf(safeThread, safeRun)) {
        if (tracked.oomKilled) return true;
        const marked = yield* exists(tracked.markerPath);
        if (marked) {
          tracked.oomKilled = true;
          yield* fileSystem.remove(tracked.markerPath).pipe(Effect.ignore);
          return true;
        }
      }
      return false;
    },
  );

  const clear: AgentFenceShape["clear"] = Effect.fn("AgentFence.clear")(
    function* (threadId, runId) {
      const safeThread = toSafeThreadId(threadId);
      if (safeThread === undefined) return;
      const safeRun = runId === undefined ? undefined : toSafeRunId(runId);
      if (runId !== undefined && safeRun === undefined) return;
      for (const [token, launch] of launchesOf(safeThread, safeRun)) {
        yield* forgetLaunch(token, launch);
      }
    },
  );

  // The check runs in the thread's own sandbox, which shows it no other thread's folder.
  const keptSession: AgentFenceShape["keptSession"] = Effect.fn("AgentFence.keptSession")(
    function* (threadId, sessionId) {
      if (!NATIVE_SESSION_ID.test(sessionId)) return false;
      const current = yield* detectStatus();
      if (
        current.backend === "none" ||
        (current.backend === "linux-runner" && (current.fenceVersion ?? 0) < KEEPS_SESSIONS_FROM)
      )
        return false;
      const check = yield* wrap({
        command: "/bin/sh",
        args: [
          "-c",
          `for f in ${KEPT_CLAUDE_PROJECTS}/*/"$1".jsonl; do [ -s "$f" ] && exit 0; done; exit 1`,
          "sh",
          sessionId,
        ],
        cwd: ".",
        fence: { thread: threadId, run: `${threadId}:kept-session`, provider: "none" },
      });
      const result = yield* runner.run({
        command: check.command,
        args: check.args,
        timeout: "30 seconds",
      });
      return result.code === 0;
    },
    (effect, threadId) =>
      effect.pipe(
        Effect.ensuring(clear(threadId, `${threadId}:kept-session`)),
        Effect.orElseSucceed(() => false),
      ),
  );

  const decorateScope = (inner: AgentScopeShape): AgentScopeShape => ({
    wrap: Effect.fn("AgentFence.decorateScope.wrap")(function* (input) {
      if (input.fence === undefined) {
        return yield* inner.wrap(input);
      }
      const cwd = input.cwd ?? config.cwd;
      return yield* wrap({
        command: input.command,
        args: input.args,
        cwd,
        env: input.env,
        fence: input.fence,
      }).pipe(Effect.orDie);
    }),
    oomKilled: Effect.fn("AgentFence.decorateScope.oomKilled")(function* (threadId) {
      if (yield* oomKilled(threadId)) return true;
      return yield* inner.oomKilled(threadId);
    }),
    hold: inner.hold,
    stop: inner.stop,
    kill: inner.kill,
    controlGroups: inner.controlGroups,
    clear: Effect.fn("AgentFence.decorateScope.clear")(function* (threadId) {
      yield* clear(threadId);
      yield* inner.clear(threadId);
    }),
  });

  return {
    status: detectStatus(),
    probe,
    wrap,
    oomKilled,
    keptSession,
    clear,
    decorateScope,
  } satisfies AgentFenceShape;
});

export const layer = (options: AgentFenceOptions = {}) =>
  Layer.effect(AgentFence, make(options)).pipe(Layer.provide(ProcessRunner.layer));
