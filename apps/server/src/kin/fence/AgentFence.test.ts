// oxlint-disable effecttsgo/node-builtin-import -- tests create isolated temp directories on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { NodeServices } from "@effect/platform-node";
import { AgentScope, agentFenceFolderId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import {
  AgentFence,
  AgentFenceUnavailableError,
  defaultAgentPaths,
  EXPECTED_FENCE_VERSION,
  FENCED_ENV_ALLOWLIST,
  make as makeAgentFence,
  parseFenceMcpPort,
  parseFenceVersion,
  parseProbeLines,
  selectFencedEnv,
} from "./AgentFence.ts";

function makeTempFixture(withRunnerFiles: boolean) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-agent-fence-test-"));
  const stateDir = NodePath.join(dir, "state");
  const agentDir = NodePath.join(dir, "agent");
  const versionPath = NodePath.join(dir, "version");
  const socketPath = NodePath.join(dir, "runner.sock");
  const runtimeDir = NodePath.join(dir, "runtime");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  NodeFS.mkdirSync(agentDir, { recursive: true });
  if (withRunnerFiles) {
    NodeFS.writeFileSync(NodePath.join(agentDir, "runner.ts"), "");
    NodeFS.writeFileSync(NodePath.join(agentDir, "client.ts"), "");
    NodeFS.writeFileSync(NodePath.join(agentDir, "node"), "");
    NodeFS.mkdirSync(NodePath.join(agentDir, "node_modules"), { recursive: true });
  }
  return {
    dir,
    stateDir,
    agentDir,
    versionPath,
    socketPath,
    runtimeDir,
    cleanup: () => NodeFS.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeLayer(options: {
  readonly fixture: ReturnType<typeof makeTempFixture>;
  readonly platform: NodeJS.Platform;
  readonly port?: number;
  readonly env?: NodeJS.ProcessEnv;
  readonly runnerOutput?: {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  };
  /** Sees each command the fence runs; a number it returns is that command's exit code. */
  readonly onRun?: (input: ProcessRunner.ProcessRunInput) => number | undefined;
}) {
  const configLayer = Layer.effect(
    ServerConfig.ServerConfig,
    Effect.map(ServerConfig.ServerConfig, (c) => ({ ...c, port: options.port ?? 3773 })),
  ).pipe(
    Layer.provide(
      ServerConfig.ServerConfig.layerTest(options.fixture.dir, options.fixture.stateDir),
    ),
    Layer.provide(NodeServices.layer),
  );
  const base = Layer.mergeAll(
    NodeServices.layer,
    configLayer,
    Layer.succeed(HostProcess.Platform, options.platform),
    Layer.succeed(
      HostProcess.Environment,
      options.env ?? { PATH: "/usr/bin:/bin", KIN_AGENT_FENCE: "on" },
    ),
    Layer.succeed(ProcessRunner.ProcessRunner, {
      run: (input) => {
        const code = options.onRun?.(input);
        const out = options.runnerOutput ?? {
          code: 0,
          stdout:
            "INFO apparmor: unpriv_bwrap\nINFO bwrap: bubblewrap 0.9.0\nPASS work_write: ok\n",
          stderr: "",
        };
        return Effect.succeed({
          code: ChildProcessSpawner.ExitCode(code ?? out.code),
          stdout: out.stdout,
          stderr: out.stderr,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        });
      },
    }),
  );
  return Layer.effect(
    AgentFence,
    makeAgentFence({
      agentDir: options.fixture.agentDir,
      nodePath: NodePath.join(options.fixture.agentDir, "node"),
      socketPath: options.fixture.socketPath,
      versionPath: options.fixture.versionPath,
      runtimeDir: options.fixture.runtimeDir,
    }),
  ).pipe(Layer.provide(base));
}

describe("AgentFence", () => {
  it("parses fence version files, MCP port metadata, and probe output lines", () => {
    expect(parseFenceVersion("FENCE_VERSION=1\n")).toBe(1);
    expect(parseFenceVersion("FENCE_VERSION=0\n")).toBeUndefined();
    expect(parseFenceVersion("garbage")).toBeUndefined();
    expect(parseFenceMcpPort("FENCE_VERSION=1\nFENCE_MCP_PORT=3773\n")).toBe(3773);
    expect(parseFenceMcpPort("FENCE_VERSION=1\n")).toBeUndefined();
    expect(parseFenceMcpPort("FENCE_MCP_PORT=99999\n")).toBeUndefined();

    const ok = parseProbeLines(
      "linux-runner",
      0,
      "INFO apparmor: unpriv_bwrap\nINFO bwrap: bubblewrap 0.11.1\nPASS proxy_blocked: ok\n",
      "",
    );
    expect(ok).toEqual({
      ok: true,
      backend: "linux-runner",
      lines: [
        "INFO apparmor: unpriv_bwrap",
        "INFO bwrap: bubblewrap 0.11.1",
        "PASS proxy_blocked: ok",
      ],
      apparmor: "unpriv_bwrap",
      bwrapVersion: "bubblewrap 0.11.1",
      error: undefined,
    });

    const failed = parseProbeLines("local-sandbox", 1, "FAIL proxy_blocked: got 200\n", "");
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe("FAIL proxy_blocked: got 200");
  });

  it.effect(
    "is off on Linux when the runner's Node is missing, so no request file is left behind",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          NodeFS.writeFileSync(fixture.socketPath, "");
          NodeFS.unlinkSync(NodePath.join(fixture.agentDir, "node"));
          const fence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "linux" })),
          );
          const missingNode = yield* fence.status;
          expect(missingNode.backend).toBe("none");
          // The reason names where the runner belongs and the command that installs it.
          expect(missingNode.reason).toContain(`not installed in ${fixture.agentDir}`);
          expect(missingNode.reason).toContain("setup.sh");
          yield* Effect.flip(
            fence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: "/",
              fence: { thread: "thread-5", run: "run-5", provider: "claude" },
            }),
          );
          expect(NodeFS.existsSync(fixture.runtimeDir)).toBe(false);
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect("gives each launch a fresh run id, while the OOM map keeps the caller's", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
        NodeFS.writeFileSync(fixture.socketPath, "");
        const fence = yield* AgentFence.pipe(
          Effect.provide(makeLayer({ fixture, platform: "linux" })),
        );
        const launch = () =>
          fence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: "/",
            fence: { thread: "thread-6", run: "same-run", provider: "none" },
          });
        const first = yield* launch();
        const second = yield* launch();
        const requestOf = (args: ReadonlyArray<string>) =>
          JSON.parse(
            NodeFS.readFileSync(args[args.indexOf("--request-file") + 1]!, "utf8"),
          ) as Record<string, unknown>;
        const firstRun = requestOf(first.args).run;
        expect(firstRun).toMatch(/^r-[0-9a-f]{32}$/);
        expect(firstRun).not.toBe(requestOf(second.args).run);
        // Either launch's OOM marker still answers for the caller's own run id.
        NodeFS.writeFileSync(second.args[second.args.indexOf("--oom-file") + 1]!, "1\n");
        expect(yield* fence.oomKilled("thread-6", "same-run")).toBe(true);
      } finally {
        fixture.cleanup();
      }
    }),
  );

  it.effect("keeps launch 1's OOM record and request file after launch 2 of the same run", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
        NodeFS.writeFileSync(fixture.socketPath, "");
        const fence = yield* AgentFence.pipe(
          Effect.provide(makeLayer({ fixture, platform: "linux" })),
        );
        const launch = (run: string) =>
          fence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: "/",
            fence: { thread: "thread-7", run, provider: "none" },
          });
        const pathOf = (args: ReadonlyArray<string>, flag: string) => args[args.indexOf(flag) + 1]!;
        const first = yield* launch("same-run");
        const second = yield* launch("same-run");
        // Launch 1 is the one the kernel killed, after launch 2 was wrapped.
        NodeFS.writeFileSync(pathOf(first.args, "--oom-file"), "1\n");
        expect(yield* fence.oomKilled("thread-7", "same-run")).toBe(true);
        // Neither launch started its client: clearing the run removes both sign-ins.
        expect(NodeFS.existsSync(pathOf(first.args, "--request-file"))).toBe(true);
        yield* fence.clear("thread-7", "same-run");
        expect(NodeFS.existsSync(pathOf(first.args, "--request-file"))).toBe(false);
        expect(NodeFS.existsSync(pathOf(second.args, "--request-file"))).toBe(false);
        expect(yield* fence.oomKilled("thread-7", "same-run")).toBe(false);

        // Bounded: launches never cleared stop being tracked, and their files go with them.
        const oldest = yield* launch("never-cleared-0");
        for (let i = 1; i <= 1024; i++) yield* launch(`never-cleared-${i}`);
        expect(NodeFS.existsSync(pathOf(oldest.args, "--request-file"))).toBe(false);
        NodeFS.writeFileSync(pathOf(oldest.args, "--oom-file"), "1\n");
        expect(yield* fence.oomKilled("thread-7", "never-cleared-0")).toBe(false);
        expect(NodeFS.readdirSync(fixture.runtimeDir).length).toBe(1024 + 1);
      } finally {
        fixture.cleanup();
      }
    }),
  );

  it.effect(
    "asks a thread's own sandbox whether it kept a session, and a version 5 runner kept none",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          NodeFS.writeFileSync(fixture.socketPath, "");
          const asked: Array<Record<string, unknown>> = [];
          let exitCode = 0;
          const fence = yield* AgentFence.pipe(
            Effect.provide(
              makeLayer({
                fixture,
                platform: "linux",
                onRun: ({ args }) => {
                  const request = args[args.indexOf("--request-file") + 1]!;
                  asked.push(JSON.parse(NodeFS.readFileSync(request, "utf8")));
                  return exitCode;
                },
              }),
            ),
          );
          const session = "0b6f6a3e-6f63-4d5e-9b1a-2d6c4c1f8e21";
          // An old runner still runs fenced turns, fresh every time, and is never asked.
          NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=5\n");
          expect((yield* fence.status).fenceVersion).toBe(5);
          expect(yield* fence.keptSession("thread-a", session)).toBe(false);
          expect(asked).toEqual([]);

          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          expect(yield* fence.keptSession("thread-a", session)).toBe(true);
          // A transcript that isn't there (a cleaned folder, a first run after the upgrade).
          exitCode = 1;
          expect(yield* fence.keptSession("thread-b", session)).toBe(false);
          expect(yield* fence.keptSession("thread-a", "../thread-b/kept")).toBe(false);
          expect(asked).toHaveLength(2);
          const workOf = (thread: string) =>
            `/var/lib/kin-agent/work/${agentFenceFolderId(thread, "t")}`;
          // Each question runs in that thread's own folder, offline, with no sign-in.
          for (const [request, thread] of [
            [asked[0], "thread-a"],
            [asked[1], "thread-b"],
          ] as const) {
            expect(request).toMatchObject({
              cwd: workOf(thread),
              provider: "none",
              internet: { mode: "none", trusted: [] },
              env: {},
            });
            expect(request?.argv).toEqual([
              "/bin/sh",
              "-c",
              expect.stringContaining(".claude-projects/*/"),
              "sh",
              session,
            ]);
          }
          expect(NodeFS.readdirSync(fixture.runtimeDir)).toEqual([]);
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect("removes request files and OOM markers no run owns when the service starts", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        const runtime = fixture.runtimeDir;
        NodeFS.mkdirSync(runtime, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(runtime, "req-r-old-1.json"), '{"env":{"TOKEN":"x"}}');
        NodeFS.writeFileSync(NodePath.join(runtime, "oom-r-old-1-token"), "1\n");
        NodeFS.writeFileSync(NodePath.join(runtime, "unrelated.txt"), "kept");
        yield* AgentFence.pipe(Effect.provide(makeLayer({ fixture, platform: "linux" })));
        expect(NodeFS.readdirSync(runtime)).toEqual(["unrelated.txt"]);
      } finally {
        fixture.cleanup();
      }
    }),
  );

  it("runs setup.sh's installed client and Node on Linux, and the build's own copy elsewhere", () => {
    const build = { buildAgentDir: "/srv/build/ops/kin/agent", execPath: "/usr/bin/node" };
    expect(defaultAgentPaths({ platform: "linux", ...build })).toEqual({
      agentDir: "/opt/kin-agent",
      nodePath: "/opt/kin-agent/node",
    });
    expect(defaultAgentPaths({ platform: "darwin", ...build })).toEqual({
      agentDir: "/srv/build/ops/kin/agent",
      nodePath: "/usr/bin/node",
    });
  });

  it.effect(
    "selects linux-runner, forwards only allowlisted provider env vars, and remaps host tool paths",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          NodeFS.writeFileSync(fixture.socketPath, "");
          const fence = yield* AgentFence.pipe(
            Effect.provide(
              makeLayer({
                fixture,
                platform: "linux",
                env: { PATH: "/usr/bin:/bin", HOME: "/home/kin", KIN_AGENT_FENCE: "on" },
              }),
            ),
          );
          const status = yield* fence.status;
          expect(status.backend).toBe("linux-runner");
          expect(status.fenceVersion).toBe(EXPECTED_FENCE_VERSION);
          expect(status.label).toBe("Agent fence: on (separate user and sandbox)");

          const serverEnv = {
            T3CODE_SECRET: "server-secret-must-not-leak",
            KIN_UPDATES_PRIVATE_KEY: "private-pem-must-not-leak",
            BITBUCKET_TOKEN: "bb-token-must-not-leak",
            SECRET_API_KEY: "arbitrary-secret-must-not-leak",
            LD_PRELOAD: "/tmp/evil.so",
            HOME: "/home/kin",
            TZ: "UTC",
            ANTHROPIC_API_KEY: "anthropic-provider-key",
            OPENAI_API_KEY: "openai-provider-key",
          };

          const wrapped = yield* fence.wrap({
            command: "/home/kin/.local/share/claude/versions/2.1.0",
            args: ["--flag"],
            cwd: "/var/lib/kin-agent/work/thread-1",
            env: serverEnv,
            fence: { thread: "thread-1", run: "run-1", provider: "claude" },
          });
          expect(wrapped.command).toBe(NodePath.join(fixture.agentDir, "node"));
          expect(wrapped.args).toContain("--request-file");
          expect(wrapped.args).toContain("--socket");
          expect(wrapped.args).toContain(fixture.socketPath);
          expect(wrapped.args).not.toContain("--local");
          // Secrets must never appear in argv (critique M6).
          expect(wrapped.args.join(" ")).not.toContain("anthropic-provider-key");
          expect(wrapped.args.join(" ")).not.toContain("server-secret-must-not-leak");

          const reqIdx = wrapped.args.indexOf("--request-file");
          const reqPath = wrapped.args[reqIdx + 1]!;
          const stat = NodeFS.statSync(reqPath);
          expect(stat.mode & 0o777).toBe(0o600);
          const body = JSON.parse(NodeFS.readFileSync(reqPath, "utf8")) as Record<string, unknown>;
          expect(body.argv).toEqual(["/var/lib/kin-agent/tools/claude/versions/2.1.0", "--flag"]);
          // Default-deny: with no internet named, a run reaches only its provider's hosts.
          expect(body.internet).toEqual({ mode: "none", trusted: [] });
          expect(body.credentials).toBeUndefined();
          // Arguments the provider's launcher appends after this land in the agent's argv.
          expect(wrapped.args.at(-1)).toBe("--");
          // The fence picks the thread's own folder; a caller's folder elsewhere is not used.
          const ownFolder = `/var/lib/kin-agent/work/${agentFenceFolderId("thread-1", "t")}`;
          expect(body.cwd).toBe(ownFolder);
          const readRequest = (args: ReadonlyArray<string>) =>
            JSON.parse(
              NodeFS.readFileSync(args[args.indexOf("--request-file") + 1]!, "utf8"),
            ) as Record<string, unknown>;
          const cwdOf = (cwd: string) =>
            fence
              .wrap({
                command: "/usr/bin/true",
                args: [],
                cwd,
                fence: { thread: "thread-1", run: "run-cwd", provider: "none" },
              })
              .pipe(Effect.map((launch) => readRequest(launch.args).cwd));
          expect(yield* cwdOf("/home/kin/code/shop")).toBe(ownFolder);
          expect(yield* cwdOf(`${ownFolder}/site`)).toBe(`${ownFolder}/site`);
          expect(yield* cwdOf(`${ownFolder}/../t-someone-else`)).toBe(ownFolder);
          expect(yield* cwdOf(`${ownFolder}-sibling`)).toBe(ownFolder);
          const reqEnv = body.env as Record<string, string>;
          expect(reqEnv.TZ).toBe("UTC");
          expect(reqEnv.ANTHROPIC_API_KEY).toBe("anthropic-provider-key");
          // Server secrets and other providers' keys must never enter the request.
          expect(reqEnv.T3CODE_SECRET).toBeUndefined();
          expect(reqEnv.KIN_UPDATES_PRIVATE_KEY).toBeUndefined();
          expect(reqEnv.BITBUCKET_TOKEN).toBeUndefined();
          expect(reqEnv.SECRET_API_KEY).toBeUndefined();
          expect(reqEnv.OPENAI_API_KEY).toBeUndefined();
          expect(reqEnv.LD_PRELOAD).toBeUndefined();
          expect(reqEnv.HOME).toBeUndefined();

          const signIns = selectFencedEnv(
            {
              CLAUDE_CODE_OAUTH_TOKEN: "setup-token-value",
              CLAUDE_CONFIG_DIR: "/home/kin/.claude",
              CODEX_HOME: "/home/kin/.codex",
              ANTHROPIC_CUSTOM_HEADERS: "X-Gateway-Key: secret-gateway-token",
            },
            "claude",
          );
          expect(signIns).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "setup-token-value" });
          expect(signIns.ANTHROPIC_CUSTOM_HEADERS).toBeUndefined();
          expect(FENCED_ENV_ALLOWLIST.claude).not.toContain("ANTHROPIC_CUSTOM_HEADERS");
          expect(
            selectFencedEnv({ CODEX_HOME: "/home/kin/.codex", OPENAI_API_KEY: "k" }, "codex"),
          ).toEqual({ OPENAI_API_KEY: "k" });

          const codexEnv = selectFencedEnv(serverEnv, "codex");
          expect(codexEnv.OPENAI_API_KEY).toBe("openai-provider-key");
          expect(codexEnv.ANTHROPIC_API_KEY).toBeUndefined();
          expect(codexEnv.T3CODE_SECRET).toBeUndefined();

          // A GitHub token goes to the runner only when the fence request asks for it.
          const withGh = { ...serverEnv, GH_TOKEN: "gh-token", GITHUB_TOKEN: "github-token" };
          expect(selectFencedEnv(withGh, "claude").GH_TOKEN).toBeUndefined();
          expect(selectFencedEnv(withGh, "claude").GITHUB_TOKEN).toBeUndefined();
          expect(selectFencedEnv(withGh, "claude", { github: true })).toMatchObject({
            GH_TOKEN: "gh-token",
            GITHUB_TOKEN: "github-token",
          });
          const ghLaunch = yield* fence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: "/var/lib/kin-agent/work/thread-1",
            env: withGh,
            fence: {
              thread: "thread-1",
              run: "run-gh",
              provider: "claude",
              internet: { mode: "trusted", trusted: ["registry.npmjs.org"] },
              credentials: { github: true },
            },
          });
          const ghBody = readRequest(ghLaunch.args);
          expect(ghBody.credentials).toEqual({ github: true });
          expect(ghBody.internet).toEqual({ mode: "trusted", trusted: ["registry.npmjs.org"] });
          expect((ghBody.env as Record<string, string>).GH_TOKEN).toBe("gh-token");

          const noneEnv = selectFencedEnv(serverEnv, "none");
          expect(noneEnv.TZ).toBe("UTC");
          expect(noneEnv.ANTHROPIC_API_KEY).toBeUndefined();
          expect(noneEnv.OPENAI_API_KEY).toBeUndefined();
          expect(noneEnv.T3CODE_SECRET).toBeUndefined();

          const allAllowlisted = [
            ...FENCED_ENV_ALLOWLIST.common,
            ...FENCED_ENV_ALLOWLIST.claude,
            ...FENCED_ENV_ALLOWLIST.codex,
            ...FENCED_ENV_ALLOWLIST.none,
            ...FENCED_ENV_ALLOWLIST.github,
          ];
          expect(allAllowlisted).not.toContain("T3CODE_SECRET");
          expect(allAllowlisted).not.toContain("HOME");
          expect(allAllowlisted).not.toContain("HTTP_PROXY");
          expect(allAllowlisted).not.toContain("LD_PRELOAD");
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect(
    "refuses to start on Linux without the installed unit, wrong version, or wrong MCP port (never falls back to --local)",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          // 1. Missing version file and missing socket: never falls back to local-sandbox on Linux.
          const missingFence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "linux" })),
          );
          const missingStatus = yield* missingFence.status;
          expect(missingStatus.backend).toBe("none");
          expect(missingStatus.reason).toContain("host unit is not installed");
          const missingErr = yield* Effect.flip(
            missingFence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: "/var/lib/kin-agent/work/t-missing",
              fence: { thread: "t-missing", run: "r-missing", provider: "none" },
            }),
          );
          expect(missingErr).toBeInstanceOf(AgentFenceUnavailableError);
          expect(missingErr.backend).toBe("none");
          expect(missingErr.reason).toContain("setup.sh");

          // 2. An older runner (version 1, before per-launch homes) is refused in plain words.
          NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=1\n");
          NodeFS.writeFileSync(fixture.socketPath, "");
          const oldRunner = yield* missingFence.status;
          expect(oldRunner.backend).toBe("none");
          expect(oldRunner.reason).toContain(
            `version 1, but Avalon Flow needs version ${EXPECTED_FENCE_VERSION}`,
          );
          expect(oldRunner.reason).toContain("setup.sh");
          NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=99\n");
          const wrongVerStatus = yield* missingFence.status;
          expect(wrongVerStatus.backend).toBe("none");
          expect(wrongVerStatus.reason).toContain("version 99");
          expect(wrongVerStatus.reason).toContain(`version ${EXPECTED_FENCE_VERSION}`);
          // A version 4 runner would hand fenced runs plaintext sign-ins instead of decoys.
          expect(EXPECTED_FENCE_VERSION).toBe(6);
          NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=4\n");
          const v4Status = yield* missingFence.status;
          expect(v4Status.backend).toBe("none");
          expect(v4Status.reason).toContain("version 4, but Avalon Flow needs version 6");

          // 3. Mismatched MCP port (ServerConfig.layerTest uses port 3773).
          NodeFS.writeFileSync(
            fixture.versionPath,
            `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\nFENCE_MCP_PORT=4999\n`,
          );
          const wrongPortStatus = yield* missingFence.status;
          expect(wrongPortStatus.backend).toBe("none");
          expect(wrongPortStatus.reason).toContain("port 4999");

          // 4. Missing socket with valid version file.
          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          NodeFS.unlinkSync(fixture.socketPath);
          const missingSockStatus = yield* missingFence.status;
          expect(missingSockStatus.backend).toBe("none");
          expect(missingSockStatus.reason).toContain("runner.sock");
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect(
    "selects local-sandbox on macOS and fails closed on plain Windows or KIN_AGENT_FENCE=off",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          const macFence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "darwin" })),
          );
          const macStatus = yield* macFence.status;
          expect(macStatus.backend).toBe("local-sandbox");
          expect(macStatus.label).toBe("fence only (same user)");

          const macWrapped = yield* macFence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: "/tmp/work/thread-2",
            fence: { thread: "thread-2", run: "run-2", provider: "none" },
          });
          expect(macWrapped.args).toContain("--local");
          expect(macWrapped.args).toContain("--request-file");

          const winFence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "win32" })),
          );
          const winStatus = yield* winFence.status;
          expect(winStatus.backend).toBe("none");
          const winExit = yield* Effect.flip(
            winFence.wrap({
              command: "cmd.exe",
              args: [],
              cwd: "C:\\work",
              fence: { thread: "thread-3", run: "run-3", provider: "none" },
            }),
          );
          expect(winExit).toBeInstanceOf(AgentFenceUnavailableError);
          expect(winExit.backend).toBe("none");

          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          NodeFS.writeFileSync(fixture.socketPath, "");
          const offFence = yield* AgentFence.pipe(
            Effect.provide(
              makeLayer({
                fixture,
                platform: "linux",
                env: { PATH: "/usr/bin:/bin", KIN_AGENT_FENCE: "off" },
              }),
            ),
          );
          const offStatus = yield* offFence.status;
          expect(offStatus.backend).toBe("none");
          expect(offStatus.reason).toContain("KIN_AGENT_FENCE=off");
          // "1" or "true" is not a quiet surprise: the reason says only "on" turns it on.
          const trueFence = yield* AgentFence.pipe(
            Effect.provide(
              makeLayer({ fixture, platform: "linux", env: { KIN_AGENT_FENCE: "true" } }),
            ),
          );
          const trueStatus = yield* trueFence.status;
          expect(trueStatus.backend).toBe("none");
          expect(trueStatus.reason).toContain("only KIN_AGENT_FENCE=on turns it on");

          // Installed but never switched on: off, and nothing is fenced.
          const unsetFence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "linux", env: { PATH: "/usr/bin" } })),
          );
          const unsetStatus = yield* unsetFence.status;
          expect(unsetStatus.backend).toBe("none");
          expect(unsetStatus.reason).toContain("set KIN_AGENT_FENCE=on");
          const unsetErr = yield* Effect.flip(
            unsetFence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: "/var/lib/kin-agent/work",
              fence: { thread: "thread-4", run: "run-4", provider: "none" },
            }),
          );
          expect(unsetErr).toBeInstanceOf(AgentFenceUnavailableError);
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect("decorateScope stays off by default when fence is omitted and tracks OOM markers", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
        NodeFS.writeFileSync(fixture.socketPath, "");
        const fence = yield* AgentFence.pipe(
          Effect.provide(makeLayer({ fixture, platform: "linux" })),
        );
        const decorated = fence.decorateScope(AgentScope.defaultValue());

        // Unfenced call passes through untouched (fence switched OFF by default).
        const unfenced = yield* decorated.wrap({
          command: "/usr/bin/echo",
          args: ["hello"],
          name: "plain",
          threadId: "thread-plain",
        });
        expect(unfenced).toEqual({ command: "/usr/bin/echo", args: ["hello"] });

        // Fenced call writes --oom-file and reports oomKilled when marked.
        const fenced = yield* decorated.wrap({
          command: "/usr/bin/echo",
          args: ["fenced"],
          name: "fenced",
          threadId: "thread-oom",
          cwd: "/var/lib/kin-agent/work/thread-oom",
          fence: { thread: "thread-oom", run: "run-oom", provider: "none" },
        });
        const oomIdx = fenced.args.indexOf("--oom-file");
        const oomPath = fenced.args[oomIdx + 1]!;
        const requestPath = fenced.args[fenced.args.indexOf("--request-file") + 1]!;
        expect(NodeFS.existsSync(requestPath)).toBe(true);
        expect(yield* decorated.oomKilled("thread-oom")).toBe(false);
        NodeFS.writeFileSync(oomPath, "1\n");
        expect(yield* decorated.oomKilled("thread-oom")).toBe(true);
        expect(NodeFS.existsSync(oomPath)).toBe(false);
        // Cached true until cleared.
        expect(yield* decorated.oomKilled("thread-oom")).toBe(true);
        yield* decorated.clear("thread-oom");
        expect(yield* decorated.oomKilled("thread-oom")).toBe(false);
        // A request the client never read (its sign-in included) does not outlive clear.
        expect(NodeFS.existsSync(requestPath)).toBe(false);
      } finally {
        fixture.cleanup();
      }
    }),
  );

  it.effect(
    "derives folder-safe ids from real thread/run shapes, rejects empty ids, and keys OOM markers by thread and run",
    () =>
      Effect.gen(function* () {
        const fixture = makeTempFixture(true);
        try {
          NodeFS.writeFileSync(fixture.versionPath, `FENCE_VERSION=${EXPECTED_FENCE_VERSION}\n`);
          NodeFS.writeFileSync(fixture.socketPath, "");
          const fence = yield* AgentFence.pipe(
            Effect.provide(makeLayer({ fixture, platform: "linux" })),
          );

          const badThread = yield* Effect.flip(
            fence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: "/var/lib/kin-agent/work/t1",
              fence: { thread: "   ", run: "run-1", provider: "none" },
            }),
          );
          expect(badThread).toBeInstanceOf(AgentFenceUnavailableError);
          expect(badThread.message).toContain("invalid fence thread id");

          const badRun = yield* Effect.flip(
            fence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: "/var/lib/kin-agent/work/t1",
              fence: { thread: "kin:lead", run: "", provider: "none" },
            }),
          );
          expect(badRun).toBeInstanceOf(AgentFenceUnavailableError);
          expect(badRun.message).toContain("invalid fence run id");
          expect(NodeFS.existsSync(fixture.runtimeDir)).toBe(false);

          // Real thread ids with colons, percent signs, and >64 chars derive safe folder ids.
          const realThreadIds = [
            `mcp:launch:${"a".repeat(64)}`,
            "thread:delegated-task:command%3Amcp%3Aa1%3Adelegate-task%3Ab2%3Aextra-long-id-past-64",
            "550e8400-e29b-41d4-a716-446655440000",
          ];
          for (const rawThread of realThreadIds) {
            const expectedFolder = agentFenceFolderId(rawThread, "t");
            const wrapped = yield* fence.wrap({
              command: "/usr/bin/true",
              args: [],
              cwd: `/var/lib/kin-agent/work/${expectedFolder}`,
              fence: { thread: rawThread, run: `run:${rawThread}`, provider: "none" },
            });
            const reqPath = wrapped.args[wrapped.args.indexOf("--request-file") + 1]!;
            const oomPath = wrapped.args[wrapped.args.indexOf("--oom-file") + 1]!;
            expect(NodePath.basename(reqPath)).toMatch(/^req-r-[0-9a-f]{32}-[0-9a-f-]+\.json$/);
            expect(NodePath.basename(oomPath)).toMatch(/^oom-r-[0-9a-f]{32}-[0-9a-f-]+$/);
            const body = JSON.parse(NodeFS.readFileSync(reqPath, "utf8")) as {
              thread: string;
              run: string;
            };
            expect(body.thread).toBe(expectedFolder);
            // Each launch gets its own run id (never the caller's own, which keys the OOM map).
            expect(body.run).toMatch(/^r-[0-9a-f]{32}$/);
            expect(body.run).not.toBe(agentFenceFolderId(`run:${rawThread}`, "r"));
          }

          // Two runs on the same thread keep independent OOM markers.
          const sharedThread = "thread:delegated-task:command%3Amcp%3Ashared";
          const sharedFolder = agentFenceFolderId(sharedThread, "t");
          const first = yield* fence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: `/var/lib/kin-agent/work/${sharedFolder}`,
            fence: { thread: sharedThread, run: "run-a", provider: "none" },
          });
          const second = yield* fence.wrap({
            command: "/usr/bin/true",
            args: [],
            cwd: `/var/lib/kin-agent/work/${sharedFolder}`,
            fence: { thread: sharedThread, run: "run-b", provider: "none" },
          });
          const oomA = first.args[first.args.indexOf("--oom-file") + 1]!;
          const oomB = second.args[second.args.indexOf("--oom-file") + 1]!;
          expect(oomA).not.toBe(oomB);

          NodeFS.writeFileSync(oomA, "1\n");
          expect(yield* fence.oomKilled(sharedThread, "run-a")).toBe(true);
          expect(yield* fence.oomKilled(sharedThread, "run-b")).toBe(false);
          expect(yield* fence.oomKilled(sharedThread)).toBe(true);

          yield* fence.clear(sharedThread, "run-a");
          expect(yield* fence.oomKilled(sharedThread, "run-a")).toBe(false);
          NodeFS.writeFileSync(oomB, "1\n");
          expect(yield* fence.oomKilled(sharedThread, "run-b")).toBe(true);
          expect(yield* fence.oomKilled(sharedThread)).toBe(true);
          yield* fence.clear(sharedThread);
          expect(yield* fence.oomKilled(sharedThread)).toBe(false);
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect("decorateScope carries the plain status reason when the fence is unavailable", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        const fence = yield* AgentFence.pipe(
          Effect.provide(makeLayer({ fixture, platform: "linux" })),
        );
        const decorated = fence.decorateScope(AgentScope.defaultValue());
        const exit = yield* Effect.exit(
          decorated.wrap({
            command: "/usr/bin/echo",
            args: ["fenced"],
            name: "fenced",
            threadId: "thread-unavail",
            cwd: "/var/lib/kin-agent/work/thread-unavail",
            fence: { thread: "thread-unavail", run: "run-unavail", provider: "none" },
          }),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          const pretty = Cause.pretty(exit.cause);
          expect(pretty).toContain("host unit is not installed");
          expect(pretty).toContain("setup.sh");
        }
      } finally {
        fixture.cleanup();
      }
    }),
  );
});
