// oxlint-disable effecttsgo/node-builtin-import -- probes the host for the tools a rig test drives.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { chromePath } from "../../kin-verify/web.ts";
import { findLinuxBwrapPath } from "../newcomer/sandbox.ts";

export type Tool = "chrome" | "os-sandbox" | "tesseract" | "ffmpeg" | "python-imaging";

const runs = (command: string, args: ReadonlyArray<string>) => {
  try {
    NodeChildProcess.execFileSync(command, args, { stdio: "ignore", timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
};

const probes: Record<Tool, () => string | undefined> = {
  chrome: () => {
    try {
      chromePath();
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },
  "os-sandbox": () => {
    const platform = HostProcess.Platform.defaultValue();
    if (platform === "darwin")
      return NodeFS.existsSync("/usr/bin/sandbox-exec") ? undefined : "no /usr/bin/sandbox-exec";
    if (platform !== "linux") return `no worker sandbox on ${platform}`;
    try {
      findLinuxBwrapPath();
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  },
  tesseract: () => (runs("tesseract", ["--version"]) ? undefined : "no tesseract on PATH"),
  ffmpeg: () =>
    runs("ffmpeg", ["-version"]) && runs("ffprobe", ["-version"])
      ? undefined
      : "no ffmpeg and ffprobe on PATH",
  "python-imaging": () =>
    runs("python3", ["-c", "import numpy, PIL"]) ? undefined : "no python3 with numpy and Pillow",
};

const seen = new Map<Tool, string | undefined>();
const missing = (tool: Tool) => {
  if (!seen.has(tool)) seen.set(tool, probes[tool]());
  return seen.get(tool);
};

/**
 * Skips the running test, with the reason, when this host lacks a tool it drives; where every
 * tool is present the test runs. Never install a tool to make a rig test pass in CI.
 */
export const needs = (
  ctx: { readonly skip: (note?: string) => never },
  ...tools: ReadonlyArray<Tool>
) => {
  const reasons = tools.flatMap((tool) => {
    const reason = missing(tool);
    return reason === undefined ? [] : [`${tool}: ${reason}`];
  });
  if (reasons.length > 0) ctx.skip(`needs ${reasons.join("; ")}`);
};
