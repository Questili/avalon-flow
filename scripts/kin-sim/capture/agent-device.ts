// oxlint-disable effecttsgo/node-builtin-import -- wraps exactly the device session command supplied by the caller.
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
  const dialogPrefix = "ax-dialog-button:";
  const dialogButton = async (selector: string) => {
    const [title, label] = selector.slice(dialogPrefix.length).split("|");
    const screen = (await result("snapshot")) as Awaited<ReturnType<PhoneSession["snapshot"]>>;
    const dialogs = screen.nodes.filter(
      (node) =>
        node.label === title &&
        (node.type === "Alert" || node.type === "Group") &&
        node.hittable !== false &&
        node.rect &&
        node.rect.width > 0 &&
        node.rect.height > 0,
    );
    const bounds = dialogs[0]?.rect;
    if (!title || !label || dialogs.length !== 1 || !bounds)
      throw new Error(`Expected one visible phone confirmation: ${title}`);
    const inside = (node: (typeof screen.nodes)[number]) => {
      const rect = node.rect;
      return (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.x >= bounds.x &&
        rect.y >= bounds.y &&
        rect.x + rect.width <= bounds.x + bounds.width &&
        rect.y + rect.height <= bounds.y + bounds.height
      );
    };
    const buttons = screen.nodes.filter(
      (node) => node.type === "Button" && node.hittable !== false && inside(node),
    );
    const matches = buttons.filter((node) => node.label === label && node.enabled !== false);
    if (matches.length !== 1 || !buttons.some((node) => node.label === "Cancel"))
      throw new Error(`No unique phone confirmation button: ${label} in ${title}`);
    return `@${matches[0]!.ref}${screen.refsGeneration === undefined ? "" : `~s${screen.refsGeneration}`}`;
  };
  const belowPrefix = "ax-below:";
  const withinPrefix = "ax-within:";
  const matchingRef = async (
    cue: string,
    anchor?: string,
    relation: "below" | "within" = "below",
  ) => {
    const screen = (await result("snapshot")) as Awaited<ReturnType<PhoneSession["snapshot"]>>;
    const frame = screen.nodes.find((node) => node.type === "Application")?.rect;
    const android = platform === "android";
    const visible = screen.nodes.filter((node) => {
      const rect = node.rect;
      return (
        node.type !== "Application" &&
        (!android ||
          (node.bundleId === (screen.appBundleId ?? app) &&
            node.visibleToUser !== false &&
            !node.systemBar)) &&
        rect !== undefined &&
        rect.width > 0 &&
        rect.height > 0 &&
        (frame === undefined ||
          (rect.y >= frame.y && rect.y + rect.height <= frame.y + frame.height))
      );
    });
    const hasLabel = (node: (typeof visible)[number], label: string, exact: boolean) =>
      (exact ? node.label === label : node.label?.includes(label)) ||
      (android && (exact ? node.text === label : node.text?.includes(label)));
    let candidates = visible;
    if (anchor !== undefined) {
      const anchors = visible.filter((node) =>
        relation === "below"
          ? hasLabel(node, anchor, true)
          : (node.type === "Group" && node.label === anchor) ||
            (node.type === "NavigationBar" && node.identifier === anchor),
      );
      if (anchors.length !== 1) throw new Error(`No unique visible phone section: ${anchor}`);
      const parent = anchors[0]!;
      if (relation === "below") {
        candidates = visible.filter((node) => node.rect!.y >= parent.rect!.y + parent.rect!.height);
      } else {
        const parents = new Map(screen.nodes.map(({ index, parentIndex }) => [index, parentIndex]));
        candidates = visible.filter((node) => {
          let index = node.parentIndex;
          const visited = new Set<number>();
          while (index !== undefined && !visited.has(index)) {
            if (index === parent.index) return true;
            visited.add(index);
            index = parents.get(index);
          }
          return false;
        });
      }
    }
    const matches = candidates.filter(
      (node) =>
        hasLabel(node, cue, anchor !== undefined) &&
        node.hittable !== false &&
        (!android || node.enabled !== false),
    );
    const exact = matches.filter((node) => hasLabel(node, cue, true));
    const nodes = exact.length ? exact : matches;
    const preferred = android
      ? nodes.filter((node) => node.kind === "button" || node.editable)
      : [];
    const targets = preferred.length ? preferred : nodes;
    if (
      targets.length > 1 &&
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
    if (selector.startsWith(dialogPrefix)) return dialogButton(selector);
    const prefix = [labelPrefix, belowPrefix, withinPrefix].find((value) =>
      selector.startsWith(value),
    );
    if (!prefix) return selector;
    const encoded = selector.slice(prefix.length);
    const target: unknown = prefix === labelPrefix ? [encoded] : JSON.parse(encoded);
    if (
      !Array.isArray(target) ||
      target.length !== (prefix === labelPrefix ? 1 : 2) ||
      !target.every((value) => typeof value === "string" && value.length > 0)
    )
      throw new Error("Invalid phone label target");
    const [cue, anchor] = target as [string, string?];
    const match = () => matchingRef(cue, anchor, prefix === withinPrefix ? "within" : "below");
    let found = await match();
    if (platform === "android" && anchor === undefined && found === undefined) {
      await run("wait", "text", cue, "5000").catch(() => undefined);
      found = await match();
    }
    if (found === undefined) throw new Error(`No actionable phone label: ${cue}`);
    return found;
  };
  return {
    open: (link) => run("open", app, link, ...phoneOpenFlags(platform)),
    findText: (name) => run("find", "text", name, "click"),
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
        if ((await matchingRef(cue)) !== undefined) return;
        if (pass < 6) await run("scroll", direction, "--pixels", distance);
      }
      throw new Error(`Phone action did not scroll into view: ${cue}`);
    },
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
