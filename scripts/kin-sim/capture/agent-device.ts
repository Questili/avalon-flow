// @effect-diagnostics nodeBuiltinImport:off -- wraps exactly the device session command supplied by the caller.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import type { CaptureDevice } from "./phone.ts";

const exec = NodeUtil.promisify(NodeChildProcess.execFile);
const DEFAULT_APP = "com.t3tools.t3code.dev";

export function parseDeviceArgv(value: string): readonly [string, ...string[]] {
  const raw = value.trimStart().startsWith("[") ? (JSON.parse(value) as unknown) : [value];
  if (
    !Array.isArray(raw) ||
    !raw.every((part): part is string => typeof part === "string") ||
    !raw[0] ||
    !NodePath.isAbsolute(raw[0])
  )
    throw new Error(
      "KIN_SIM_AGENT_DEVICE must be an absolute command path or a JSON argv array with its exact target flags",
    );
  return [raw[0], ...raw.slice(1)];
}

export async function invokeAgentDevice(
  command: string,
  args: ReadonlyArray<string>,
): Promise<unknown> {
  const { stdout } = await exec(command, args, {
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const response = JSON.parse(stdout) as {
    success?: boolean;
    error?: { message?: string };
    data?: unknown;
  };
  if (response.success !== true)
    throw new Error(response.error?.message ?? "agent-device returned no success result");
  return response.data;
}

export function agentDevice(
  [command, ...target]: readonly [string, ...string[]],
  app = DEFAULT_APP,
  invoke = invokeAgentDevice,
): CaptureDevice {
  const run = async (...args: string[]) => {
    try {
      await invoke(command, [...args, ...target, "--json"]);
    } catch (error) {
      // The child-process error embeds the argv, including a one-use link or a session credential.
      const detail =
        typeof error === "object" && error !== null && "stderr" in error
          ? String(error.stderr).trim().split("\n")[0]
          : undefined;
      const safeCause = error instanceof Error ? error.name : typeof error;
      throw new Error(`agent-device ${args[0]} failed${detail ? `: ${detail}` : ""}`, {
        cause: safeCause,
      });
    }
  };
  const file = async (path: string) => {
    if (!(await NodeFSP.stat(path)).isFile())
      throw new Error(`agent-device produced no local artifact: ${path}`);
  };
  return {
    open: (link) => run("open", app, link, "--relaunch"),
    tap: (name) => run("press", name),
    type: async (value, name) => {
      if (name) await run("press", name);
      await run("type", value);
    },
    screenshot: async (path) => {
      await run("screenshot", path);
      await file(path);
    },
    record: async (path) => {
      await run("record", "start", path);
      return async () => {
        await run("record", "stop");
        await file(path);
      };
    },
    setAppearance: (theme) => run("settings", "appearance", theme),
    setTextSize: (size) =>
      run(
        "settings",
        "text-size",
        size === "normal" ? "large" : "accessibility-extra-extra-extra-large",
      ),
    settle: (condition) =>
      condition === "idle"
        ? run("wait", "stable", "500", "30000")
        : "text" in condition
          ? run("wait", "text", condition.text, "30000")
          : run("wait", String(condition.ms)),
    scroll: (pixels, name) =>
      run(
        "scroll",
        pixels < 0 ? "up" : "down",
        ...(name ? ["--until", name] : ["--pixels", String(Math.abs(pixels))]),
      ),
  };
}
