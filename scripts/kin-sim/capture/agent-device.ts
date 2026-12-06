// @effect-diagnostics nodeBuiltinImport:off -- wraps exactly the device session command supplied by the caller.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type { CaptureDevice } from "./phone.ts";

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
  const stdout = await new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      command,
      args,
      {
        encoding: "utf8",
        timeout: 180_000,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, output) => {
        if (error === null) resolve(output);
        // Failed child-process errors can include a disposable pairing link in their argv.
        else
          reject(
            new Error(
              `agent-device ${args[0]} exited with ${error.code ?? error.signal ?? "an unknown error"}`,
            ),
          );
      },
    );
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
  app: string,
  invoke = invokeAgentDevice,
): CaptureDevice {
  const run = async (...args: string[]) => {
    await invoke(command, [...args, ...target, "--json"]);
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
