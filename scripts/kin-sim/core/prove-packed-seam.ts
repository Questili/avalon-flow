// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- exercises the real production pack configuration.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { ROOT } from "../../kin-verify/instance.ts";

export function provePackedSeam() {
  const server = NodePath.join(ROOT, "apps", "server");
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-packed-"));
  try {
    const pack = NodeChildProcess.spawnSync(
      "vp",
      [
        "pack",
        "src/kin/simProtocol.ts",
        "--out-dir",
        dir,
        "--no-sourcemap",
        "--deps.never-bundle",
        "effect",
      ],
      { cwd: server, stdio: "inherit", env: { ...process.env, T3CODE_PACK_EXE: "" } },
    );
    if (pack.error !== undefined) throw pack.error;
    NodeAssert.equal(pack.status, 0, "the production-config seam bundle must build");
    NodeFS.symlinkSync(NodePath.join(server, "node_modules"), NodePath.join(dir, "node_modules"));
    const artifact = NodePath.join(dir, "simProtocol.mjs");
    const bundled = NodeFS.readFileSync(artifact, "utf8");
    NodeAssert.doesNotMatch(
      bundled,
      /__kinSimProtocol|__T3CODE_BUILD_CHANNEL__|KIN_SIM_INSTANCE|preload\.ts/,
    );
    const exercise = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import assert from "node:assert/strict";
      import { makeProtocolWithHttpEffectWebsocket as stock } from "effect/rpc/RpcServer";
      Object.defineProperty(globalThis, "__kinSimProtocol", {
        get() { throw new Error("read obsolete global"); },
      });
      const seam = await import(${JSON.stringify(NodeURL.pathToFileURL(artifact).href)});
      assert.throws(() => seam.installKinSimProtocol(() => null), /bundled server cannot install/);
      assert.equal(seam.kinSimWebSocketProtocol("fixture"), stock);
      `,
      ],
      {
        cwd: server,
        stdio: "inherit",
        env: {
          ...process.env,
          KIN_SIM_INSTANCE: "fixture",
          T3CODE_DEV_INSTANCE: "kin-verify-fixture",
        },
      },
    );
    if (exercise.error !== undefined) throw exercise.error;
    NodeAssert.equal(exercise.status, 0);
    console.log(
      "Production-packed seam ignored a throwing global, rejected installation with dev flags, and returned the exact stock Effect.",
    );
  } finally {
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) provePackedSeam();
