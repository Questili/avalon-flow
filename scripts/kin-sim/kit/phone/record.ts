// @effect-diagnostics nodeBuiltinImport:off - the standalone CLI drives local executables and artifact files.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";

type Viewport = {
  screen?: { width: number; height: number };
  window?: { width: number; height: number };
  keyboard?: { screenY: number };
};

const verbs = new Set(["press", "tap", "back", "swipe", "scroll", "keyboard"]);

export function motionAction(input: string, explicit?: string) {
  const args = input.trim().split(/\s+/);
  if (
    !verbs.has(args[0]!) ||
    args.some((part) => /['"`]/.test(part)) ||
    (args[0] === "keyboard" && !["dismiss", "enter", "return"].includes(args[1] ?? ""))
  ) {
    throw new Error(
      "--do expects one device action with unquoted args (use snapshot refs for selectors)",
    );
  }
  const inferred =
    args[0] === "press" ? "tap" : args[0] === "keyboard" ? "keyboard-close" : args[0]!;
  const kind = explicit ?? inferred;
  if (![...verbs, "keyboard-open", "keyboard-close"].includes(kind))
    throw new Error("Invalid --kind");
  return { args, kind };
}

function jsonResult<T>(text: string) {
  const parsed = JSON.parse(text) as { success: boolean; data: T };
  if (!parsed.success) throw new Error("Agent-device did not confirm the command");
  return parsed.data;
}

export async function record(
  out: string,
  run: (args: readonly string[]) => string,
  readViewport: () => Promise<Viewport>,
  input = "",
  explicit?: string,
  tailMs = 1200,
  hideTouches = false,
) {
  if (!Number.isSafeInteger(tailMs) || tailMs < 250 || tailMs > 10_000) {
    throw new Error("--tail-ms must be between 250 and 10000");
  }
  const { args, kind } = motionAction(input, explicit);
  const video = NodePath.join(out, "video.mp4");
  if (NodeFS.existsSync(video)) throw new Error("Motion video already exists; choose a new --out");
  const before = await readViewport();
  const axBefore = jsonResult<unknown>(run(["snapshot", "--json"]));
  await NodeFSP.writeFile(
    NodePath.join(out, "ax-before.json"),
    JSON.stringify(axBefore, null, 2) + "\n",
  );
  const clock = () => performance.now();
  const beforeStart = clock();
  run([
    "record",
    "start",
    "--scope",
    "app",
    "--fps",
    "60",
    ...(hideTouches ? ["--hide-touches"] : []),
    video,
    "--json",
  ]);
  const afterStart = clock();
  let stopped: { outPath: string; telemetryPath?: string; showTouches?: boolean } | undefined;
  let beforeAction = 0,
    afterAction = 0;
  let action: { gestureStartUptimeMs?: number; currentUptimeMs?: number } | undefined;
  try {
    await NodeTimersPromises.setTimeout(850);
    beforeAction = clock();
    action = jsonResult(run([...args, "--json"]));
    afterAction = clock();
    await NodeTimersPromises.setTimeout(tailMs);
  } finally {
    stopped = jsonResult(run(["record", "stop", "--json"]));
  }
  if (
    !stopped ||
    resolvePath(stopped.outPath) !== resolvePath(video) ||
    !NodeFS.existsSync(video)
  ) {
    throw new Error("Agent-device did not export the requested local video");
  }
  const after = await readViewport();
  const axAfter = NodePath.join(out, "ax.json");
  await NodeFSP.writeFile(
    axAfter,
    JSON.stringify(jsonResult<unknown>(run(["snapshot", "--json"])), null, 2) + "\n",
  );
  const viewport = after.screen ?? before.screen ?? after.window ?? before.window;
  const keyboard = after.keyboard ?? before.keyboard;
  const nativeDown = action?.gestureStartUptimeMs;
  const nativeReportedAt = action?.currentUptimeMs;
  const calibration = process.env.KIN_SIM_MOTION_CALIBRATION;
  const calibrated = calibration && typeof nativeDown === "number" && Number.isFinite(nativeDown);
  const metadata = {
    viewport: viewport ? [viewport.width, viewport.height] : undefined,
    keyboardRegion: keyboard && viewport ? [keyboard.screenY / viewport.height, 1] : undefined,
    showTouches: stopped.showTouches ?? !hideTouches,
    event: {
      kind,
      tMs: Math.max(0, beforeAction - afterStart),
      timingSource: "host-command-dispatch-estimate",
      deviceUptimeMs: nativeDown,
      deviceReportedAtUptimeMs: nativeReportedAt,
      uncertaintyMs: [Math.max(0, beforeAction - afterStart), afterAction - beforeStart].map(
        Math.round,
      ),
    },
  };
  const path = NodePath.join(out, "recording.json");
  await NodeFSP.writeFile(path, JSON.stringify(metadata, null, 2) + "\n");
  const explicitEvents = NodePath.join(out, "device-input.json");
  if (calibrated) await NodeFSP.writeFile(explicitEvents, JSON.stringify([metadata.event]) + "\n");
  NodeChildProcess.execFileSync(
    "python3",
    [
      "-B",
      NodePath.join(import.meta.dirname, "motion.py"),
      video,
      out,
      "--metadata",
      path,
      "--ax",
      axAfter,
      ...(calibrated
        ? ["--extra-events", explicitEvents, "--calibration", calibration]
        : stopped.telemetryPath && NodeFS.existsSync(stopped.telemetryPath)
          ? ["--telemetry", stopped.telemetryPath]
          : []),
    ],
    { stdio: "inherit" },
  );
}

function resolvePath(path: string) {
  return path.normalize("NFC");
}
