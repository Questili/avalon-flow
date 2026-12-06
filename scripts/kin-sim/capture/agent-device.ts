// @effect-diagnostics nodeBuiltinImport:off -- wraps exactly the device session command supplied by the caller.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import type { PhoneSession } from "../phone/connection.ts";
import { phoneOpenFlags, type PhonePlatform } from "../phone/platform.ts";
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
  platform: PhonePlatform = "ios",
): CaptureDevice {
  const result = (...args: string[]) => invoke(command, [...args, ...target, "--json"]);
  const run = async (...args: string[]) => {
    await result(...args);
  };
  const file = async (path: string) => {
    if (!(await NodeFSP.stat(path)).isFile())
      throw new Error(`agent-device produced no local artifact: ${path}`);
  };
  const labelPrefix = "ax-contains:";
  const matchingRef = async (cue: string, actionable: boolean) => {
    const screen = (await result("snapshot")) as Awaited<ReturnType<PhoneSession["snapshot"]>>;
    const frame = screen.nodes.find((node) => node.type === "Application")?.rect;
    const android = platform === "android";
    const matches = screen.nodes.filter((node) => {
      const rect = node.rect;
      return (
        node.type !== "Application" &&
        (!android ||
          (node.bundleId === (screen.appBundleId ?? app) &&
            node.visibleToUser !== false &&
            !node.systemBar)) &&
        (node.label?.includes(cue) || (android && node.text?.includes(cue))) &&
        rect !== undefined &&
        rect.width > 0 &&
        rect.height > 0 &&
        (!actionable || node.hittable !== false) &&
        (frame === undefined ||
          (rect.y >= frame.y && rect.y + rect.height <= frame.y + frame.height))
      );
    });
    const exact = matches.filter((node) => node.label === cue || (android && node.text === cue));
    const nodes = exact.length ? exact : matches;
    const preferred =
      android && actionable ? nodes.filter((node) => node.kind === "button" || node.editable) : [];
    const targets = preferred.length ? preferred : nodes;
    if (
      targets.length > 1 &&
      actionable &&
      !(
        android &&
        targets.every((node) => JSON.stringify(node.rect) === JSON.stringify(targets[0]?.rect))
      )
    )
      throw new Error(`Ambiguous phone label: ${cue}`);
    const node = targets[0];
    if (!node) return undefined;
    return `@${node.ref}${screen.refsGeneration === undefined ? "" : `~s${screen.refsGeneration}`}`;
  };
  const resolveTarget = async (selector: string) => {
    if (!selector.startsWith(labelPrefix)) return selector;
    const cue = selector.slice(labelPrefix.length);
    let found = await matchingRef(cue, true);
    if (platform === "android" && found === undefined) {
      await run("wait", "text", cue, "5000").catch(() => undefined);
      found = await matchingRef(cue, true);
    }
    if (found === undefined) throw new Error(`No actionable phone label: ${cue}`);
    return found;
  };
  return {
    open: (link) => run("open", app, link, ...phoneOpenFlags(platform)),
    longpress: async (name, ms = 650) => run("longpress", await resolveTarget(name), String(ms)),
    tap: async (name) => run("press", await resolveTarget(name)),
    type: async (value, name) => {
      if (name !== undefined) await run("fill", await resolveTarget(name), value);
      else await run("type", value);
    },
    screenshot: async (path) => {
      await run("screenshot", path);
      await file(path);
    },
    record: async (path) => {
      await run(
        "record",
        "start",
        path,
        "--scope",
        platform === "android" ? "device" : "app",
        "--hide-touches",
      );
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
    scroll: async (pixels, name) => {
      const direction = pixels < 0 ? "up" : "down";
      const distance = String(Math.abs(pixels));
      if (!name?.startsWith(labelPrefix)) {
        await run("scroll", direction, ...(name ? ["--until", name] : ["--pixels", distance]));
        return;
      }
      const cue = name.slice(labelPrefix.length);
      for (let pass = 0; pass <= 6; pass++) {
        if ((await matchingRef(cue, false)) !== undefined) return;
        if (pass < 6) await run("scroll", direction, "--pixels", distance);
      }
      throw new Error(`Phone label did not scroll into view: ${cue}`);
    },
  };
}
