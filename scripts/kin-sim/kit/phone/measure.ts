// @effect-diagnostics nodeBuiltinImport:off - the standalone CLI drives local executables and artifact files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { collectExpression } from "./collect.ts";
import { device, safePort } from "./device.ts";
import { inspect } from "./inspector.ts";
import { phoneKitFile, type PhoneMeasurement } from "./wire.ts";
import { record } from "./record.ts";

export async function measurePhone(args: readonly string[] = process.argv.slice(2)) {
  const { values, positionals } = NodeUtil.parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      "agent-device": { type: "string", default: process.env.KIN_SIM_AGENT_DEVICE },
      "metro-port": { type: "string", default: process.env.KIN_SIM_METRO_PORT ?? "8081" },
      target: { type: "string" },
      do: { type: "string" },
      kind: { type: "string" },
      "tail-ms": { type: "string", default: "1200" },
      "hide-touches": { type: "boolean" },
    },
  });
  const [mode, ...extra] = positionals;
  if (
    extra.length ||
    (mode !== undefined && mode !== "motion") ||
    !values.out ||
    !values["agent-device"]
  ) {
    throw new Error(
      'Usage: measure.ts [motion --do "<agent-device action>" [--kind keyboard-open|keyboard-close|scroll] [--hide-touches]] --out <dir> [--agent-device <bound launcher>] [--metro-port 8081] [--target <Metro target id>]',
    );
  }
  const out = NodePath.resolve(values.out);
  const run = device(values["agent-device"]);
  await NodeFSP.mkdir(out, { recursive: true });
  const port = safePort(values["metro-port"]);
  if (mode === "motion") {
    const readViewport = async () => {
      const result = await inspect(
        port,
        "(() => { const {screen,window,keyboard} = " +
          collectExpression +
          "; return {screen,window,keyboard}; })()",
        values.target,
      );
      return typeof result === "object" && result !== null ? result : {};
    };
    await record(
      out,
      run,
      readViewport,
      values.do,
      values.kind,
      Number(values["tail-ms"]),
      values["hide-touches"],
    );
  } else {
    await measurePhoneFrame(out, run, port, values.target);
  }
}

export async function measurePhoneFrame(
  out: string,
  run: ReturnType<typeof device>,
  port: number,
  target?: string,
  keepShot = false,
) {
  const tree = await inspect(port, collectExpression, target);
  if (!tree || typeof tree !== "object" || !("measurable" in tree) || !tree.measurable)
    throw new Error("Inspector attached but returned no measurable Fabric React hosts");
  const shot = NodePath.join(out, "shot.png");
  const snapshot = NodePath.join(out, "ax.json");
  const treePath = NodePath.join(out, "tree.json");
  await NodeFSP.writeFile(treePath, JSON.stringify(tree, null, 2) + "\n");
  await NodeFSP.writeFile(
    snapshot,
    JSON.stringify(JSON.parse(run(["snapshot", "-i", "--json"])), null, 2) + "\n",
  );
  if (!keepShot) run(["screenshot", shot, "--pixel-density", "3"]);
  NodeChildProcess.execFileSync(
    "python3",
    [NodePath.join(import.meta.dirname, "targets.py"), treePath, snapshot, shot, out],
    { stdio: "inherit" },
  );
  const kit = phoneKitFile(
    JSON.parse(
      await NodeFSP.readFile(NodePath.join(out, "phone-measurement.json"), "utf8"),
    ) as PhoneMeasurement,
  );
  await NodeFSP.writeFile(NodePath.join(out, "kit.json"), JSON.stringify(kit, null, 2) + "\n");
  return kit;
}

if (import.meta.main) await measurePhone();
