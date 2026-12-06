#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- browser and device runner integrating verify-kin's isolated processes.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { build as buildGallery } from "../gallery/build.ts";
import { gitHead, ROOT } from "../../kin-verify/instance.ts";
import { measurePhoneFrame } from "../kit/phone/measure.ts";
import { device as measuringDevice, safePort } from "../kit/phone/device.ts";
import examples from "./examples/index.ts";
import { agentDevice, parseDeviceArgv } from "./agent-device.ts";
import { applyControls, exists, personFor, readHost, usingHost } from "./host.ts";
import { phoneSizes, runPhone } from "./phone.ts";
import {
  type CaptureEntry,
  type CaptureIdentity,
  type CaptureManifest,
  capturePath,
  compareRuns,
  ensureOutsideProtected,
  writeManifest,
} from "./manifest.ts";
import type { SimScenario, CaptureSurface, Theme, Variant } from "../types.ts";
import { runWeb, signInWeb, webSizes } from "./web.ts";

const themes: ReadonlyArray<Theme> = ["light", "dark"];
const roles = new Set(["owner", "co-owner", "lead", "teammate"]);
const idPattern = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
type Source = { readonly scenario: SimScenario; readonly source: string };

export async function listScenarios(): Promise<ReadonlyArray<Source>> {
  const dir = NodePath.join(ROOT, "scripts/kin-sim/scenarios");
  const found: Source[] = examples.map((scenario) => ({
    scenario,
    source: NodePath.join(import.meta.dirname, "examples"),
  }));
  if (await exists(dir)) {
    for (const file of (await NodeFSP.readdir(dir, { recursive: true })).sort()) {
      if (!file.endsWith(".ts") || /(?:\.test|\.local|\.d)\.ts$/.test(file)) continue;
      const source = NodePath.join(dir, file);
      const module: { default?: SimScenario } = await import(NodeURL.pathToFileURL(source).href);
      if (module.default !== undefined)
        found.push({ scenario: module.default, source: NodePath.dirname(source) });
    }
  }
  const known = new Set<string>();
  for (const { scenario, source } of found) {
    if (
      !idPattern.test(scenario.id) ||
      typeof scenario.title !== "string" ||
      !Array.isArray(scenario.covers) ||
      !roles.has(scenario.as) ||
      !scenario.open ||
      scenario.settle === undefined
    )
      throw new Error(`${source}: invalid capture scenario ${scenario.id}`);
    if (known.has(scenario.id)) throw new Error(`Duplicate scenario id: ${scenario.id}`);
    known.add(scenario.id);
  }
  return found;
}

export interface CaptureOptions {
  readonly only?: ReadonlySet<string>;
  readonly out?: string;
  readonly surface?: CaptureSurface;
  readonly jobs?: number;
  readonly reuseInstance?: string;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

const defaultOut = (commit: string) =>
  NodePath.join(NodeOS.homedir(), ".kin-sim", "runs", commit.slice(0, 10));

export async function capture(options: CaptureOptions): Promise<CaptureManifest> {
  process.env.KIN_VERIFY_HEADLESS ??= "1";
  const jobs = options.jobs ?? 4;
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error("--jobs must be a positive integer");
  const commit = gitHead();
  const out = await ensureOutsideProtected(options.out ?? defaultOut(commit));
  const all = await listScenarios();
  const missing = [...(options.only ?? [])].filter(
    (id) => !all.some(({ scenario }) => scenario.id === id),
  );
  if (missing.length) throw new Error(`Unknown scenarios: ${missing.join(", ")}`);
  const selected = all.filter(({ scenario }) => !options.only || options.only.has(scenario.id));
  const capturedAt = new Date().toISOString();
  const entries: CaptureEntry[] = [];
  const failed: CaptureManifest["failed"][number][] = [];
  const nonce = NodeCrypto.randomBytes(4).toString("hex");
  let index = 0;
  const web: Array<() => Promise<void>> = [];
  const phone: Array<() => Promise<void>> = [];
  const reused =
    options.reuseInstance === undefined
      ? undefined
      : await readHost(options.reuseInstance, process.env, true);
  if (
    reused &&
    (options.surface !== "web" ||
      selected.some(
        ({ scenario }) =>
          scenario.setup !== undefined ||
          scenario.rules !== undefined ||
          scenario.tape !== undefined ||
          scenario.clock !== undefined ||
          (!examples.includes(scenario) &&
            scenario.steps?.some((step) => step.do === "tap" || step.do === "type")),
      ))
  )
    throw new Error("Reuse only supports read-only web scenarios");
  if (reused) {
    const state = await reused.sim.state();
    if (state.rules.length > 0 || state.clock.scale !== 1 || state.offlineUntil !== null)
      throw new Error("Clear simulator rules, restore clock 1, and go online before reusing it");
  }
  const useHost: typeof usingHost = (name, body) =>
    reused === undefined ? usingHost(name, body) : body(reused);
  const needsDevice =
    options.surface !== "web" && selected.some(({ scenario }) => scenario.open.phone);
  const launcher = process.env.KIN_SIM_AGENT_DEVICE;
  const app = process.env.KIN_SIM_APP_ID;
  if (needsDevice && (!launcher || !app))
    throw new Error(
      "Phone captures require KIN_SIM_AGENT_DEVICE from device_open and KIN_SIM_APP_ID for the installed dev client",
    );
  const device =
    needsDevice && launcher && app ? agentDevice(parseDeviceArgv(launcher), app) : undefined;
  const platform = process.env.KIN_SIM_PHONE_PLATFORM ?? "ios";
  if (needsDevice && !["ios", "android"].includes(platform))
    throw new Error("KIN_SIM_PHONE_PLATFORM must be ios or android");

  for (const { scenario, source } of selected) {
    const simulation =
      scenario.setup !== undefined ||
      scenario.rules !== undefined ||
      scenario.tape !== undefined ||
      scenario.clock !== undefined;
    const freshPerPose =
      simulation || scenario.steps?.some((step) => step.do === "tap" || step.do === "type");
    const groups: Array<ReadonlyArray<Variant>> = [];
    if (scenario.open.web !== undefined && options.surface !== "phone") {
      const variants = themes.flatMap((theme) =>
        webSizes.map(({ width }) => ({ surface: "web", theme, size: width }) as const),
      );
      groups.push(...(freshPerPose ? variants.map((pose) => [pose]) : [variants]));
    }
    if (scenario.open.phone !== undefined && options.surface !== "web") {
      groups.push(
        ...themes.flatMap((theme) =>
          phoneSizes.map((size) => [{ surface: "phone", theme, size } as const]),
        ),
      );
    }
    for (const group of groups) {
      const name = `simcap-${nonce}-${++index}`;
      const surface = group[0]!.surface;
      const identity = (pose: Variant): CaptureIdentity => ({
        ...pose,
        scenario: scenario.id,
        title: scenario.title,
        as: scenario.as,
        covers: scenario.covers,
      });
      (surface === "web" ? web : phone).push(async () => {
        const complete = new Set<string>();
        let operationError: unknown;
        try {
          options.signal?.throwIfAborted();
          await useHost(name, async (host) => {
            try {
              const signedIn = surface === "web" ? await signInWeb(host, scenario) : undefined;
              if (signedIn) await scenario.setup?.(host.sim);
              for (const pose of group) {
                options.signal?.throwIfAborted();
                const item = identity(pose);
                const path = capturePath(item);
                try {
                  const dir = await ensureOutsideProtected(NodePath.join(out, path));
                  let kitSummary;
                  if (signedIn) {
                    const size = webSizes.find(({ width }) => width === pose.size)!;
                    kitSummary = await runWeb(
                      host,
                      signedIn,
                      scenario,
                      source,
                      { ...size, theme: pose.theme },
                      dir,
                    );
                  } else {
                    if (!device || typeof pose.size === "number" || !scenario.open.phone)
                      throw new Error("Phone capture is not configured");
                    const link = host.route(scenario.open.phone);
                    const kit = await runPhone({
                      device,
                      scenario,
                      theme: pose.theme,
                      size: pose.size,
                      out: dir,
                      link,
                      measure: (_device, dir) =>
                        measurePhoneFrame(
                          dir,
                          measuringDevice(launcher!),
                          safePort(process.env.KIN_SIM_METRO_PORT ?? "8081"),
                          process.env.KIN_SIM_METRO_TARGET,
                          true,
                        ),
                      prepare: async () => {
                        const pairing = await host.verify([
                          "phone",
                          "pair",
                          "--as",
                          personFor(scenario.as),
                          ...(platform === "android" ? ["--android"] : []),
                        ]);
                        await device.open(pairing.split("\n")[0]!);
                        await device.settle("idle");
                        await scenario.setup?.(host.sim);
                        await applyControls(host.sim, scenario, source);
                      },
                    });
                    kitSummary = kit.pending
                      ? { pending: true as const }
                      : { findings: kit.findings?.length ?? 0, targets: kit.targets?.length ?? 0 };
                  }
                  entries.push({
                    ...item,
                    shot: `${path}/shot.png`,
                    kit: `${path}/kit.json`,
                    kitSummary,
                    ...(scenario.motion ? { motion: `${path}/motion/motion.json` } : {}),
                  });
                  options.log?.(path);
                } catch (error) {
                  const message = String(error).replace(/#(?:token=)?[\w-]{8,}/g, "#[redacted]");
                  failed.push({ ...item, error: message });
                  options.log?.(`${path} FAILED: ${message}`);
                }
                complete.add(path);
              }
            } catch (error) {
              operationError = error;
              throw error;
            }
          });
        } catch (error) {
          const message = String(error).replace(/#(?:token=)?[\w-]{8,}/g, "#[redacted]");
          options.log?.(`${name} FAILED: ${message}`);
          for (const pose of group) {
            const item = identity(pose);
            if (!complete.has(capturePath(item))) failed.push({ ...item, error: message });
          }
          if (
            error instanceof AggregateError ||
            (operationError === undefined && complete.size === group.length)
          )
            throw error;
        }
      });
    }
  }
  if (!web.length && !phone.length) throw new Error("No scenarios name a requested surface");
  await NodeFSP.mkdir(out, { recursive: true });
  if ((await NodeFSP.readdir(out)).length > 0)
    throw new Error(`Output directory is not empty: ${out}; choose a fresh --out`);
  await (await NodeFSP.open(NodePath.join(out, ".capture-run"), "wx", 0o600)).close();
  const workerFailures: unknown[] = [];
  const runQueue = async (queue: Array<() => Promise<void>>, concurrency: number) => {
    const pending = queue.values();
    await Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        for (const task of pending) {
          try {
            await task();
          } catch (error) {
            workerFailures.push(error);
          }
        }
      }),
    );
  };
  await runQueue(web, reused === undefined ? jobs : 1);
  await runQueue(phone, 1);
  const sort = (a: CaptureIdentity, b: CaptureIdentity) =>
    capturePath(a).localeCompare(capturePath(b));
  const manifest: CaptureManifest = {
    version: 1,
    commit,
    capturedAt,
    captures: entries.sort(sort),
    failed: failed.sort(sort),
  };
  await writeManifest(out, manifest);
  options.log?.(`${entries.length} captured, ${failed.length} failed · ${out}/manifest.json`);
  if (workerFailures.length) throw new AggregateError(workerFailures, "Capture workers failed");
  return manifest;
}

class CaptureError extends Schema.TaggedError<CaptureError>()("CaptureError", {
  message: Schema.String,
}) {}

async function captureCli(options: CaptureOptions) {
  const controller = new AbortController();
  const stop = () => controller.abort(new Error("Capture interrupted"));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const manifest = await capture({ ...options, signal: controller.signal });
    if (manifest.captures.length > 0) {
      const result = await buildGallery({
        runDir: options.out ?? defaultOut(manifest.commit),
        sheets: true,
      });
      options.log?.(`gallery: ${result.page}`);
    }
    if (manifest.failed.length)
      throw new Error(`${manifest.failed.length} captures failed; see manifest.json`);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

async function compareCli(before: string, after: string) {
  process.stdout.write(`${JSON.stringify(await compareRuns(before, after), null, 2)}\n`);
}

const command = Command.make(
  "capture",
  {
    only: Flag.String("only").pipe(Flag.optional),
    surface: Flag.ChoiceWithValue("surface", [
      ["web", "web"],
      ["phone", "phone"],
    ]).pipe(Flag.optional),
    out: Flag.String("out").pipe(Flag.optional),
    jobs: Flag.Int("jobs").pipe(Flag.withDefault(4)),
    reuseInstance: Flag.String("reuse-instance").pipe(Flag.optional),
  },
  ({ only, surface, out, jobs, reuseInstance }) =>
    Effect.tryPromise({
      try: () =>
        captureCli({
          ...(Option.isSome(only)
            ? { only: new Set(only.value.split(",").map((id) => id.trim())) }
            : {}),
          ...(Option.isSome(surface) ? { surface: surface.value } : {}),
          ...(Option.isSome(out) ? { out: out.value } : {}),
          jobs,
          ...(Option.isSome(reuseInstance) ? { reuseInstance: reuseInstance.value } : {}),
          log: console.log,
        }),
      catch: (error) => new CaptureError({ message: String(error) }),
    }),
);

export const compareCommand = Command.make(
  "compare",
  { before: Argument.String("runA"), after: Argument.String("runB") },
  ({ before, after }) =>
    Effect.tryPromise({
      try: () => compareCli(before, after),
      catch: (error) => new CaptureError({ message: String(error) }),
    }),
);

export const captureCommand = command.pipe(Command.withSubcommands([compareCommand]));

export const runCaptureCli = (argv: ReadonlyArray<string>) =>
  Command.runWith(captureCommand, { version: "1.0.0" })(argv).pipe(
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );

if (import.meta.main)
  Command.run(captureCommand, { version: "1.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
