// @effect-diagnostics nodeBuiltinImport:off -- wraps exactly the device session command supplied by the caller.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import type { CaptureDevice } from "./phone.ts";
export { parseDeviceArgv } from "../kit/phone/device.ts";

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
        if (error === null || output.trimStart().startsWith("{")) resolve(output);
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
  const result = (...args: string[]) => invoke(command, [...args, ...target, "--json"]);
  const run = async (...args: string[]) => {
    await result(...args);
  };
  const file = async (path: string) => {
    if (!(await NodeFSP.stat(path)).isFile())
      throw new Error(`agent-device produced no local artifact: ${path}`);
  };
  return {
    open: (link) => run("open", app, link),
    findText: (name) => run("find", "text", name, "click"),
    longpress: (name, ms = 650) => run("longpress", name, String(ms)),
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
      await run("record", "start", path, "--scope", "app", "--hide-touches");
      return async () => {
        const stopped = (await result("record", "stop")) as { telemetryPath?: string } | undefined;
        await file(path);
        return stopped?.telemetryPath;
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
        ? run("wait", "stable", "300", "12000")
        : "text" in condition
          ? run("wait", "text", condition.text, "12000")
          : run("wait", String(condition.ms)),
    scroll: (pixels, name) =>
      run(
        "scroll",
        pixels < 0 ? "up" : "down",
        ...(name ? ["--until", name] : ["--pixels", String(Math.abs(pixels))]),
      ),
  };
}

export function cachePoseSettings(source: CaptureDevice) {
  let theme: Parameters<CaptureDevice["setAppearance"]>[0] | undefined;
  let size: Parameters<CaptureDevice["setTextSize"]>[0] | undefined;
  const device: CaptureDevice = {
    ...source,
    setAppearance: async (next) => {
      if (theme === next) return;
      await source.setAppearance(next);
      theme = next;
    },
    setTextSize: async (next) => {
      if (size === next) return;
      await source.setTextSize(next);
      size = next;
    },
  };
  return {
    device,
    reset: () => {
      theme = undefined;
      size = undefined;
    },
  };
}
