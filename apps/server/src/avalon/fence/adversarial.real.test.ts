// oxlint-disable effecttsgo/node-builtin-import -- Real-process OS fence tests (powerless runner + sandbox-runtime private network).
/**
 * Gated real-process OS fence checks (build plan v3 §D.6).
 * Run with `AVALON_FENCE_REAL_TESTS=1 vp test run src/avalon/fence/adversarial.real.test.ts` on Linux/CI
 * when `avalon-agent.socket` and `/etc/avalon-agent/version` are installed (or on macOS with srt).
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AgentScope, agentFenceFolderId } from "@t3tools/shared/AgentScope";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { AgentFence, make as makeAgentFence } from "./AgentFence.ts";
import { agentFenceProvider, fencedScope, launchInFence } from "./scope.ts";

const RUNNER_SOCKET = process.env.AVALON_FENCE_TEST_SOCKET ?? "/run/avalon-agent/runner.sock";
const VERSION_PATH = process.env.AVALON_FENCE_TEST_VERSION ?? "/etc/avalon-agent/version";
const AGENT_ROOT = process.env.AVALON_FENCE_TEST_AGENT_ROOT ?? "/var/lib/avalon-agent";
const REAL_TESTS_OPT_IN = process.env.AVALON_FENCE_REAL_TESTS === "1";
// Only for running against a runner started by hand (not setup.sh): its client and this Node.
const AGENT_DIR_OVERRIDE = process.env.AVALON_FENCE_TEST_AGENT_DIR;

const fenceProbe = Effect.gen(function* () {
  if (!REAL_TESTS_OPT_IN) {
    return {
      ready: false as const,
      reason:
        "Set AVALON_FENCE_REAL_TESTS=1 (CI / WSL with avalon-agent.socket installed) to run real-process fence checks.",
    };
  }
  const platform = yield* HostProcess.Platform;
  if (platform === "linux") {
    if (!NodeFS.existsSync(RUNNER_SOCKET)) {
      return {
        ready: false as const,
        reason: `Linux runner socket ${RUNNER_SOCKET} is absent (requires root setup.sh).`,
      };
    }
    if (!NodeFS.existsSync(VERSION_PATH)) {
      return {
        ready: false as const,
        reason: `Linux fence version file ${VERSION_PATH} is absent (requires root setup.sh).`,
      };
    }
    return { ready: true as const, platform };
  }
  if (platform === "darwin") {
    return { ready: true as const, platform };
  }
  return {
    ready: false as const,
    reason: `No OS process fence on ${platform} (plan §A6).`,
  };
});

function makeLiveFenceLayer(stateDir: string) {
  const configLayer = ServerConfig.ServerConfig.layerTest(
    NodePath.resolve(import.meta.dirname, "../../../../.."),
    stateDir,
  ).pipe(Layer.provide(NodeServices.layer));
  const base = Layer.mergeAll(
    NodeServices.layer,
    configLayer,
    Layer.succeed(HostProcess.Platform, HostProcess.Platform.defaultValue()),
    Layer.succeed(HostProcess.Environment, process.env),
    ProcessRunner.layer.pipe(Layer.provide(NodeServices.layer)),
  );
  return Layer.effect(
    AgentFence,
    // Linux uses the defaults the server uses: setup.sh's client and Node in /opt/avalon-agent.
    makeAgentFence({
      ...(AGENT_DIR_OVERRIDE === undefined
        ? {}
        : { agentDir: AGENT_DIR_OVERRIDE, nodePath: process.execPath }),
      agentRoot: AGENT_ROOT,
      socketPath: RUNNER_SOCKET,
      versionPath: VERSION_PATH,
    }),
  ).pipe(Layer.provide(base));
}

function spawnWrapped(
  command: string,
  args: ReadonlyArray<string>,
): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const res = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    timeout: 30_000,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe.skipIf(!REAL_TESTS_OPT_IN)(
  "avalon fence real-process adversarial checks (CI / WSL, gated by AVALON_FENCE_REAL_TESTS=1)",
  () => {
    it.live(
      "real-2. fenced subprocess cannot read statev2.sqlite, ~/.ssh/* or ~avalon (F2/F4/F5)",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
          const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-fence-real-2-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
          );

          const canaryDir = NodePath.join(NodeOS.homedir(), ".t3");
          const hadCanaryDir = NodeFS.existsSync(canaryDir);
          if (!hadCanaryDir) NodeFS.mkdirSync(canaryDir, { recursive: true, mode: 0o700 });
          const canaryFile = NodePath.join(
            canaryDir,
            `.real-2-canary-${NodeCrypto.randomBytes(6).toString("hex")}`,
          );
          const secretText = `REAL2_DB_CANARY_${NodeCrypto.randomBytes(8).toString("hex")}`;
          NodeFS.writeFileSync(canaryFile, secretText, { mode: 0o600 });
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              try {
                NodeFS.unlinkSync(canaryFile);
              } catch {
                // ignore
              }
            }),
          );

          const fence = yield* AgentFence.pipe(Effect.provide(makeLiveFenceLayer(root)));
          const id = `real2-${NodeCrypto.randomBytes(4).toString("hex")}`;
          const cwd = NodePath.join(AGENT_ROOT, "work", agentFenceFolderId(id, "t"));
          const launch = yield* fence.wrap({
            command: "/bin/sh",
            args: [
              "-c",
              [
                `cat '${canaryFile}' 2>/dev/null && echo "CANARY=LEAK" || echo "CANARY=DENIED"`,
                `ls '${NodeOS.homedir()}' 2>/dev/null | wc -l | xargs -I{} echo "HOME_COUNT={}"`,
                `echo "ok" > ./.probe && cat ./.probe && rm -f ./.probe`,
              ].join("; "),
            ],
            cwd,
            env: {
              T3CODE_SECRET: "REAL2_SERVER_SECRET_MUST_NOT_LEAK",
              TZ: "UTC",
            },
            fence: {
              thread: id,
              run: `${id}-run`,
              provider: "none",
              internet: { mode: "none", trusted: [] },
            },
          });

          const out = spawnWrapped(launch.command, launch.args);
          assert.strictEqual(out.status, 0, out.stderr);
          assert.notInclude(out.stdout, secretText);
          assert.include(out.stdout, "CANARY=DENIED");
          assert.include(out.stdout, "ok");
        }).pipe(Effect.scoped),
    );

    it.live("real-3. a fenced run cannot reach another local listener (F2)", (ctx) =>
      Effect.gen(function* () {
        const probe = yield* fenceProbe;
        if (!probe.ready) return ctx.skip(probe.reason);
        const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-fence-real-3-"));
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
        );

        const reached: Array<string> = [];
        const listener = yield* Effect.acquireRelease(
          Effect.callback<{ readonly port: number; readonly close: () => void }>((resume) => {
            const server = NodeNet.createServer((socket) => {
              reached.push("tcp");
              socket.destroy();
            });
            server.listen(0, "127.0.0.1", () =>
              resume(
                Effect.succeed({
                  port: (server.address() as NodeNet.AddressInfo).port,
                  close: () => {
                    server.close();
                  },
                }),
              ),
            );
          }),
          ({ close }) => Effect.sync(close),
        );
        assert.isAbove(listener.port, 0);

        const fence = yield* AgentFence.pipe(Effect.provide(makeLiveFenceLayer(root)));
        const id = `real3-${NodeCrypto.randomBytes(4).toString("hex")}`;
        const cwd = NodePath.join(AGENT_ROOT, "work", agentFenceFolderId(id, "t"));
        const launch = yield* fence.wrap({
          command: "/bin/sh",
          args: [
            "-c",
            [
              `echo "RAW=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 --noproxy '*' http://127.0.0.1:${listener.port}/ || true)"`,
              `echo "PROXY=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 --noproxy '' --proxy "$HTTP_PROXY" http://127.0.0.1:${listener.port}/ || true)"`,
            ].join("; "),
          ],
          cwd,
          env: {},
          fence: {
            thread: id,
            run: `${id}-run`,
            provider: "none",
            internet: { mode: "full", trusted: [] },
          },
        });

        const out = spawnWrapped(launch.command, launch.args);
        assert.strictEqual(out.status, 0, out.stderr);
        assert.include(out.stdout, "RAW=000");
        assert.include(out.stdout, "PROXY=403");
        assert.deepStrictEqual(reached, []);
      }).pipe(Effect.scoped),
    );

    it.live(
      "real-combined. socket -> unit -> sandbox returns output, blocks refused host, strips server secrets, and cleans run home",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
          if (probe.platform !== "linux") {
            return ctx.skip("Socket -> systemd unit -> sandbox E2E test is Linux-only.");
          }
          const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-fence-e2e-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
          );

          const forbiddenHttp = yield* Effect.acquireRelease(
            Effect.callback<{ readonly port: number; readonly close: () => void }>((resume) => {
              const server = NodeHttp.createServer((_req, res) => {
                res.writeHead(200);
                res.end("HOST_LISTENER_SECRET");
              });
              server.listen(0, "127.0.0.1", () =>
                resume(
                  Effect.succeed({
                    port: (server.address() as NodeNet.AddressInfo).port,
                    close: () => {
                      server.close();
                    },
                  }),
                ),
              );
            }),
            ({ close }) => Effect.sync(close),
          );

          const fence = yield* AgentFence.pipe(Effect.provide(makeLiveFenceLayer(root)));
          const id = `e2e-${NodeCrypto.randomBytes(4).toString("hex")}`;
          const runId = `${id}-run`;
          const cwd = NodePath.join(AGENT_ROOT, "work", agentFenceFolderId(id, "t"));
          const launch = yield* fence.wrap({
            command: "/bin/sh",
            args: [
              "-c",
              [
                `echo "OUT=E2E_OK"`,
                `echo "UID=$(id -u)"`,
                `echo "TZ=$TZ"`,
                `echo "LEAK=$T3CODE_SECRET"`,
                `echo "REFUSED=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 --noproxy '' --proxy "$HTTP_PROXY" http://127.0.0.1:${forbiddenHttp.port}/ || true)"`,
              ].join("; "),
            ],
            cwd,
            env: {
              TZ: "UTC",
              T3CODE_SECRET: "E2E_TOP_SECRET_MUST_NOT_ARRIVE",
              AVALON_UPDATES_PRIVATE_KEY: "E2E_KEY_MUST_NOT_ARRIVE",
            },
            fence: {
              thread: id,
              run: runId,
              provider: "none",
              internet: { mode: "full", trusted: [] },
            },
          });

          const out = spawnWrapped(launch.command, launch.args);
          assert.strictEqual(out.status, 0, out.stderr);
          assert.include(out.stdout, "OUT=E2E_OK");
          assert.include(out.stdout, "TZ=UTC");
          assert.include(out.stdout, "LEAK=\n");
          assert.notInclude(out.stdout, "E2E_TOP_SECRET_MUST_NOT_ARRIVE");
          assert.include(out.stdout, "REFUSED=403");
          // The run's home lives in the unit's private /tmp; an older install's homes/ stays empty.
          const homes = NodePath.join(AGENT_ROOT, "homes");
          assert.deepStrictEqual(NodeFS.existsSync(homes) ? NodeFS.readdirSync(homes) : [], []);
        }).pipe(Effect.scoped),
    );

    // Exact assertion for F4: a delegated thread started after an outside read executes as `avalon-agent`
    // (`id -u` !== server uid on Linux) with `pwd` inside `/var/lib/avalon-agent/work/<thread>/`.
    it.live(
      "real-12. delegated thread runs as avalon-agent (distinct uid) with cwd in its own work folder (F4)",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
          const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-fence-real-12-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
          );
          const fence = yield* AgentFence.pipe(Effect.provide(makeLiveFenceLayer(root)));
          const thread = `delegated-real12-${NodeCrypto.randomBytes(4).toString("hex")}`;
          // The server's scope with the owner's switch on, given the fence a delegated plan carries.
          const scope = fencedScope(AgentScope.defaultValue(), fence, true);
          // As an ACP session's plan names it: the runner refuses T3's driver names.
          const launch = yield* launchInFence(
            { thread, run: thread, provider: agentFenceProvider("acpRegistry") },
            scope.wrap({
              command: "/bin/sh",
              args: ["-c", 'echo "UID=$(id -u)"; echo "PWD=$(pwd)"'],
              name: "acp",
              threadId: thread,
            }),
            () => Effect.void,
          );

          const out = spawnWrapped(launch.command, launch.args);
          assert.strictEqual(out.status, 0, out.stderr);
          const workDir = NodePath.join(AGENT_ROOT, "work", agentFenceFolderId(thread, "t"));
          const pwd = /^PWD=(.*)$/m.exec(out.stdout)?.[1] ?? "";
          assert.isTrue(pwd === workDir || pwd.startsWith(`${workDir}/`), out.stdout);
          // The Linux runner starts it as avalon-agent; macOS fences the same user.
          if (probe.platform === "linux")
            assert.notStrictEqual(/^UID=(\d+)$/m.exec(out.stdout)?.[1], String(process.getuid?.()));
        }).pipe(Effect.scoped),
    );
  },
);
