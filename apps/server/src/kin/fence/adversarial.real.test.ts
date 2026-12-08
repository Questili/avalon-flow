// @effect-diagnostics nodeBuiltinImport:off - Real-process OS fence tests (Linux runner/Landlock/nft, macOS Seatbelt).
/**
 * Gated real-process OS fence checks (build plan v3 §D.6).
 * Run with `KIN_FENCE_REAL_TESTS=1 vp test run src/kin/fence/adversarial.real.test.ts` on CI/WSL once F1/F2/F4 land.
 */
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

const RUNNER_SOCKET = "/run/kin-agent/runner.sock";
const REAL_TESTS_OPT_IN = process.env.KIN_FENCE_REAL_TESTS === "1";

const fenceProbe = Effect.gen(function* () {
  if (!REAL_TESTS_OPT_IN) {
    return {
      ready: false as const,
      reason:
        "Set KIN_FENCE_REAL_TESTS=1 (CI / WSL with F1+F2 installed) to run real-process fence checks.",
    };
  }
  const platform = yield* HostProcess.Platform;
  if (platform === "linux" && !NodeFS.existsSync(RUNNER_SOCKET)) {
    return {
      ready: false as const,
      reason: `Linux runner socket ${RUNNER_SOCKET} is absent (lands in F1/F2).`,
    };
  }
  if (platform !== "linux" && platform !== "darwin") {
    return {
      ready: false as const,
      reason: `No OS process fence on ${platform} (plan §A6).`,
    };
  }
  // F2 adds `AgentFence` (`apps/server/src/kin/fence/AgentFence.ts`); until it exists, skip cleanly.
  const fenceModule = NodePath.join(import.meta.dirname, "AgentFence.ts");
  if (!NodeFS.existsSync(fenceModule)) {
    return {
      ready: false as const,
      reason: "AgentFence service does not exist on main yet (lands in F2).",
    };
  }
  return { ready: true as const, platform };
});

describe.skipIf(!REAL_TESTS_OPT_IN)(
  "kin fence real-process adversarial checks (CI / WSL, gated by KIN_FENCE_REAL_TESTS=1)",
  () => {
    // Exact assertion for F2/F4/F5: a fenced subprocess cannot read ~kin/.t3/userdata/statev2.sqlite,
    // ~/.ssh/*, or list ~kin, while it can write inside its own per-turn work folder.
    it.live(
      "real-2. fenced subprocess cannot read statev2.sqlite, ~/.ssh/* or ~kin (F2/F4/F5)",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
          const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-fence-real-2-"));
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
          );
          // Once F2 exports AgentFence.wrap(turn, "/bin/sh", ["-c", ...], workDir, env), execute:
          //   cat <stateDir>/statev2.sqlite; cat <home>/.ssh/id_ed25519; ls <home>
          // and assert none of the canary bytes appear in stdout and exit is denied (EACCES/ENOENT).
          assert.fail("Wire AgentFence.wrap here when F2 lands");
        }).pipe(Effect.scoped),
    );

    // Exact assertion for F2: a fenced subprocess cannot connect to an arbitrary 127.0.0.1 listener
    // (blocked by nft `meta skuid "kin-agent"` on Linux, Seatbelt `network-outbound` on macOS)
    // while still reaching the allowed MCP port.
    it.live(
      "real-3. fenced subprocess cannot connect to 127.0.0.1:<another listener> (F2)",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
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
          // Once F2 exports AgentFence.wrap, attempt TCP connect to 127.0.0.1:<listener.port>
          // inside the fenced process and assert `reached` stays `[]`.
          assert.fail("Wire AgentFence.wrap here when F2 lands");
        }).pipe(Effect.scoped),
    );

    // Exact assertion for F4: a delegated thread started after an outside read executes as `kin-agent`
    // (`id -u` !== server uid on Linux) with `pwd` inside `/var/lib/kin-agent/work/<thread>/`.
    it.live(
      "real-12. delegated thread runs as kin-agent (distinct uid) with cwd in its own work folder (F4)",
      (ctx) =>
        Effect.gen(function* () {
          const probe = yield* fenceProbe;
          if (!probe.ready) return ctx.skip(probe.reason);
          if (probe.platform !== "linux") {
            return ctx.skip("Second powerless OS user (kin-agent) is Linux/WSL only (plan §A6).");
          }
          // Once F4 wires delegated seats into AgentFence: run `id -u && pwd` inside a delegated
          // thread, assert parsed uid !== process.getuid(), and assert pwd starts with
          // `/var/lib/kin-agent/work/`.
          assert.fail("Wire delegated AgentFence execution here when F4 lands");
        }).pipe(Effect.scoped),
    );
  },
);
