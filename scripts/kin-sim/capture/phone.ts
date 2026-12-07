// @effect-diagnostics nodeBuiltinImport:off -- saves artifacts from the injected device session.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodePerfHooks from "node:perf_hooks";
import * as NodeTimersPromises from "node:timers/promises";
import { withCleanup } from "./lifecycle.ts";
import { writeJson } from "./manifest.ts";
import type { PhoneStep } from "../phone/overrides/chat-shell.ts";
import type { KitFile, Settle, SimScenario, Theme } from "../types.ts";

export type TextSize = "normal" | "largest";

export interface CaptureDevice {
  readonly open: (link: string) => Promise<void>;
  readonly findText?: (target: string) => Promise<void>;
  readonly longpress?: (target: string, ms?: number) => Promise<void>;
  readonly tap: (target: string) => Promise<void>;
  readonly type: (value: string, target?: string) => Promise<void>;
  readonly screenshot: (path: string) => Promise<void>;
  readonly record: (path: string) => Promise<() => Promise<void | string>>;
  readonly setAppearance: (theme: Theme) => Promise<void>;
  readonly setTextSize: (size: TextSize) => Promise<void>;
  readonly settle: (settle: Settle) => Promise<void>;
  readonly scroll: (pixels: number, target?: string) => Promise<void>;
}

export const phoneSizes = ["normal", "largest"] as const;

export async function runPhone(input: {
  readonly device: CaptureDevice;
  readonly scenario: SimScenario;
  readonly theme: Theme;
  readonly size: TextSize;
  readonly out: string;
  readonly link?: string | (() => Promise<string>);
  readonly steps?: ReadonlyArray<PhoneStep>;
  readonly offline?: (ms: number) => Promise<void>;
  readonly afterSteps?: () => Promise<void>;
  readonly prepare?: () => Promise<void>;
  readonly beforeSteps?: () => Promise<void>;
  readonly verify?: () => Promise<void>;
  readonly analyzeMotion?: (
    dir: string,
    telemetry: string | void,
    inputs: ReadonlyArray<{ readonly action: PhoneStep["do"]; readonly atMs: number }>,
  ) => Promise<void>;
  readonly measure?: (device: CaptureDevice, dir: string) => Promise<KitFile>;
}) {
  const { device, scenario, out } = input;
  const link = input.link ?? scenario.open.phone;
  if (!link) throw new Error(`${scenario.id} has no phone link`);
  await NodeFSP.mkdir(out, { recursive: true });
  await device.setAppearance(input.theme);
  await device.setTextSize(input.size);
  await input.prepare?.();
  await device.open(typeof link === "string" ? link : await link());
  await input.beforeSteps?.();
  const motion = NodePath.join(out, "motion");
  if (scenario.motion) await NodeFSP.mkdir(motion, { recursive: true });
  const stop = scenario.motion
    ? await device.record(NodePath.join(motion, "video.mp4"))
    : undefined;
  const recordedAt = NodePerfHooks.performance.now();
  const inputs: Array<{
    index: number;
    action: PhoneStep["do"];
    atMs: number;
    target: string | undefined;
  }> = [];
  await withCleanup(
    async () => {
      for (const [index, step] of (input.steps ?? scenario.steps ?? []).entries()) {
        if (step.do !== "wait")
          inputs.push({
            index,
            action: step.do,
            atMs: NodePerfHooks.performance.now() - recordedAt,
            target: step.target,
          });
        switch (step.do) {
          case "tap":
            if (!step.target) throw new Error("tap requires a target");
            await device.tap(step.target);
            break;
          case "find-text":
            if (!device.findText) throw new Error("This device cannot find a text control");
            await device.findText(step.target);
            break;
          case "offline":
            if (!input.offline)
              throw new Error("Phone capture has no simulator connection control");
            await input.offline(step.ms);
            break;
          case "longpress":
            if (!device.longpress) throw new Error("This device cannot long-press");
            await device.longpress(step.target, step.ms);
            break;
          case "type":
            if (step.value === undefined) throw new Error("type requires a value");
            await device.type(step.value, step.target);
            break;
          case "wait":
            if (step.target !== undefined) await device.settle({ text: step.target });
            else if (step.ms !== undefined) await NodeTimersPromises.setTimeout(step.ms);
            else await device.settle("idle");
            break;
          case "scroll": {
            const value = Number(step.value ?? 400);
            if (!Number.isFinite(value))
              throw new Error("Scroll value must be a signed pixel distance");
            await device.scroll(value, step.target);
            break;
          }
        }
      }
      await input.afterSteps?.();
      await device.settle(scenario.settle);
      await input.verify?.();
      await device.screenshot(NodePath.join(out, "shot.png"));
    },
    async () => {
      if (!stop) return;
      const telemetry = await stop();
      if (input.analyzeMotion) {
        await input.analyzeMotion(motion, telemetry, inputs);
        return;
      }
      await writeJson(NodePath.join(motion, "motion.json"), {
        source: "Phone recorder; inputs timestamp host command dispatch, not device events",
        video: "video.mp4",
        inputs,
      });
    },
    "Phone capture and recording teardown failed",
  );
  const kit: KitFile = (await input.measure?.(device, out)) ?? {
    version: 1,
    surface: "phone",
    pending: true,
  };
  await writeJson(NodePath.join(out, "kit.json"), kit);
  return kit;
}
