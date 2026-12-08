// @effect-diagnostics nodeBuiltinImport:off -- tests create isolated temp directories on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { NodeServices } from "@effect/platform-node";
import { AgentScope } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import {
  AgentFence,
  AgentFenceUnavailableError,
  make as makeAgentFence,
  parseFenceVersion,
  parseProbeLines,
} from "./AgentFence.ts";

function makeTempFixture(withRunnerFiles: boolean) {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-agent-fence-test-"));
  const stateDir = NodePath.join(dir, "state");
  const agentDir = NodePath.join(dir, "agent");
  const versionPath = NodePath.join(dir, "version");
  const socketPath = NodePath.join(dir, "runner.sock");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  NodeFS.mkdirSync(agentDir, { recursive: true });
  if (withRunnerFiles) {
    NodeFS.writeFileSync(NodePath.join(agentDir, "runner.ts"), "");
    NodeFS.writeFileSync(NodePath.join(agentDir, "client.ts"), "");
    NodeFS.mkdirSync(NodePath.join(agentDir, "node_modules"), { recursive: true });
  }
  return {
    dir,
    stateDir,
    agentDir,
    versionPath,
    socketPath,
    cleanup: () => NodeFS.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeLayer(options: {
  readonly fixture: ReturnType<typeof makeTempFixture>;
  readonly platform: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly runnerOutput?: {
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  };
}) {
  const configLayer = ServerConfig.ServerConfig.layerTest(
    options.fixture.dir,
    options.fixture.stateDir,
  ).pipe(Layer.provide(NodeServices.layer));
  const base = Layer.mergeAll(
    NodeServices.layer,
    configLayer,
    Layer.succeed(HostProcess.Platform, options.platform),
    Layer.succeed(HostProcess.Environment, options.env ?? { PATH: "/usr/bin:/bin" }),
    Layer.succeed(ProcessRunner.ProcessRunner, {
      run: () => {
        const out = options.runnerOutput ?? {
          code: 0,
          stdout:
            "INFO apparmor: unpriv_bwrap\nINFO bwrap: bubblewrap 0.9.0\nPASS work_write: ok\n",
          stderr: "",
        };
        return Effect.succeed({
          code: ChildProcessSpawner.ExitCode(out.code),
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
      nodePath: "/opt/kin-agent/node",
      socketPath: options.fixture.socketPath,
      versionPath: options.fixture.versionPath,
    }),
  ).pipe(Layer.provide(base));
}

describe("AgentFence", () => {
  it("parses fence version files and probe output lines", () => {
    expect(parseFenceVersion("FENCE_VERSION=1\n")).toBe(1);
    expect(parseFenceVersion("FENCE_VERSION=0\n")).toBeUndefined();
    expect(parseFenceVersion("garbage")).toBeUndefined();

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

  it.effect("selects linux-runner when /etc/kin-agent/version and socket exist", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=1\n");
        NodeFS.writeFileSync(fixture.socketPath, "");
        const fence = yield* AgentFence.pipe(
          Effect.provide(makeLayer({ fixture, platform: "linux" })),
        );
        const status = yield* fence.status;
        expect(status.backend).toBe("linux-runner");
        expect(status.fenceVersion).toBe(1);
        expect(status.label).toBe("Agent fence: on (separate user and sandbox)");

        const wrapped = yield* fence.wrap({
          command: "/usr/bin/true",
          args: ["--flag"],
          cwd: "/var/lib/kin-agent/work/thread-1",
          env: { SECRET_API_KEY: "super-secret-value" },
          fence: { thread: "thread-1", run: "run-1", provider: "none" },
        });
        expect(wrapped.command).toBe("/opt/kin-agent/node");
        expect(wrapped.args).toContain("--request-file");
        expect(wrapped.args).toContain("--socket");
        expect(wrapped.args).toContain(fixture.socketPath);
        // Secrets must never appear in argv (critique M6).
        expect(wrapped.args.join(" ")).not.toContain("super-secret-value");

        const reqIdx = wrapped.args.indexOf("--request-file");
        const reqPath = wrapped.args[reqIdx + 1]!;
        const stat = NodeFS.statSync(reqPath);
        expect(stat.mode & 0o777).toBe(0o600);
        const body = JSON.parse(NodeFS.readFileSync(reqPath, "utf8")) as Record<string, unknown>;
        expect(body.argv).toEqual(["/usr/bin/true", "--flag"]);
        expect((body.env as Record<string, string>).SECRET_API_KEY).toBe("super-secret-value");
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

          NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=1\n");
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
        } finally {
          fixture.cleanup();
        }
      }),
  );

  it.effect("decorateScope stays off by default when fence is omitted and tracks OOM markers", () =>
    Effect.gen(function* () {
      const fixture = makeTempFixture(true);
      try {
        NodeFS.writeFileSync(fixture.versionPath, "FENCE_VERSION=1\n");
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
        expect(yield* decorated.oomKilled("thread-oom")).toBe(false);
        NodeFS.writeFileSync(oomPath, "1\n");
        expect(yield* decorated.oomKilled("thread-oom")).toBe(true);
        expect(NodeFS.existsSync(oomPath)).toBe(false);
        // Cached true until cleared.
        expect(yield* decorated.oomKilled("thread-oom")).toBe(true);
        yield* decorated.clear("thread-oom");
        expect(yield* decorated.oomKilled("thread-oom")).toBe(false);
      } finally {
        fixture.cleanup();
      }
    }),
  );
});
