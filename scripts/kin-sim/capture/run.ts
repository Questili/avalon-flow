#!/usr/bin/env node
// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- browser and device runner integrating verify-kin's isolated processes.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Argument, Command, Flag } from "effect/cli";

import { readCatalogue } from "../catalogue/index.ts";
import { authoredClaims, completePoseClaims, coveragePairs } from "./coverage.ts";
import { fullOnlyReason, webBrandAtCheckout, type WebVariant } from "./web-variant.ts";
import { build as buildGallery } from "../gallery/build.ts";
import { listScenarios as authoredScenarios } from "../core/scenarios.ts";
import { gitHead, instanceOf } from "../../kin-verify/instance.ts";
import { capturePhonePose } from "../phone/capture.ts";
import { phoneSession } from "../phone/connection.ts";
import { phoneRole } from "../phone/plan.ts";
import examples from "./examples/index.ts";
import { readHost, usingHost, type Host } from "./host.ts";
import { withCleanup } from "./lifecycle.ts";
import { phoneSizes, type TextSize } from "./phone.ts";
import {
  type CaptureEntry,
  type CaptureIdentity,
  type CaptureManifest,
  capturePath,
  compareRuns,
  ensureOutsideProtected,
  readManifest,
  validatedResumeEntries,
  writeManifest,
} from "./manifest.ts";
import type { SimScenario, CaptureSurface, Theme, Variant } from "../types.ts";
import { isWitnessNotStateSpecific, runWebPose, webSizes } from "./web.ts";
import { hostAudit, requireFreeDisk } from "./host-audit.ts";
import { recipeRoleKey, webPriority, webTiers, type WebTier } from "./web-priority.ts";

const authoredSetup = (scenario: SimScenario) =>
  scenario.setup !== undefined || scenario.rules !== undefined;

const webActions = ({ steps, webProof }: SimScenario) => [
  ...(steps ?? []),
  ...(webProof?.steps ?? []),
  ...(webProof?.narrowSteps ?? []),
  ...(webProof?.before ?? []),
  ...(webProof?.after ?? []),
];
const usesPeerRoute = (scenario: SimScenario) =>
  scenario.open.web?.includes(":chiefChatId") ||
  scenario.open.web?.startsWith("chat:person/") ||
  (scenario.open.web?.startsWith("chat:") && scenario.as !== "owner");
const hasControlHooks = ({ webProof }: SimScenario) =>
  webProof?.setupAfter || webProof?.afterPaint || webProof?.afterSteps;

const themes: ReadonlyArray<Theme> = ["light", "dark"];
type PhonePose = `${Theme}-${TextSize}`;
const phonePoses = themes.flatMap((theme) =>
  phoneSizes.map((size) => ({ surface: "phone", theme, size }) as const),
);

export function parsePhonePoses(input: string): ReadonlySet<PhonePose> {
  const known = new Set(phonePoses.map(({ theme, size }): PhonePose => `${theme}-${size}`));
  const selected = new Set<PhonePose>();
  for (const value of input.split(",")) {
    const pose = [...known].find((candidate) => candidate === value.trim());
    if (!pose) throw new Error(`Unknown phone pose "${value}"; use ${[...known].join(", ")}`);
    selected.add(pose);
  }
  return selected;
}

const idPattern = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/;
type Source = { readonly scenario: SimScenario; readonly source: string };

export async function listScenarios(): Promise<ReadonlyArray<Source>> {
  const found: Source[] = [
    ...examples.map((scenario) => ({
      scenario,
      source: NodePath.join(import.meta.dirname, "examples"),
    })),
    ...(await authoredScenarios()).map(({ scenario, path }) => ({
      scenario,
      source: NodePath.dirname(path),
    })),
  ];
  const known = new Set<string>();
  for (const { scenario, source } of found) {
    if (!idPattern.test(scenario.id))
      throw new Error(`${source}: unsafe capture scenario id ${scenario.id}`);
    if (known.has(scenario.id)) throw new Error(`Duplicate scenario id: ${scenario.id}`);
    known.add(scenario.id);
  }
  return found;
}

export interface CaptureOptions {
  readonly only?: ReadonlySet<string>;
  readonly out?: string;
  readonly webVariant?: WebVariant;
  readonly webPoses?: ReadonlySet<string>;
  readonly priorityEvidence?: string;
  readonly retryRejected?: boolean;
  readonly surface?: CaptureSurface;
  readonly jobs?: number;
  readonly reuseInstance?: string;
  readonly resume?: boolean;
  readonly onlyAuthored?: boolean;
  readonly auditHost?: boolean;
  readonly noGallery?: boolean;
  readonly minFreeGiB?: number;
  readonly snapshotSeed?: boolean;
  readonly poses?: ReadonlySet<PhonePose>;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

const defaultOut = (commit: string, variant?: WebVariant) =>
  NodePath.join(
    NodeOS.homedir(),
    ".kin-sim",
    "runs",
    commit.slice(0, 10) + (variant === "full" ? "-full" : ""),
  );

export async function capture(options: CaptureOptions): Promise<CaptureManifest> {
  if (options.webPoses && options.surface !== "web")
    throw new Error("--web-poses requires --surface web");
  if (options.priorityEvidence && options.surface !== "web")
    throw new Error("--priority-evidence requires --surface web");
  if (options.poses && options.surface !== "phone")
    throw new Error("--poses requires --surface phone");
  process.env.KIN_VERIFY_HEADLESS ??= "1";
  const jobs = options.jobs ?? 3;
  const minFreeGiB = options.minFreeGiB ?? 15;
  if (!Number.isSafeInteger(minFreeGiB) || minFreeGiB < 10)
    throw new Error("--min-free-gib must be an integer of at least 10");
  const audit = options.auditHost ? await hostAudit() : undefined;
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error("--jobs must be a positive integer");
  const commit = gitHead();
  const webVariant = options.webVariant ?? "hosted";
  const webBrand = await webBrandAtCheckout();
  const chosenWebPoses = themes.flatMap((theme) =>
    webSizes
      .filter(({ width }) => !options.webPoses || options.webPoses.has(`${theme}-${width}`))
      .map(({ width }) => ({ surface: "web", theme, size: width }) as const),
  );
  if (options.webPoses && chosenWebPoses.length !== options.webPoses.size)
    throw new Error("--web-poses accepts light-1440, light-390, dark-1440 and dark-390");
  const out = await ensureOutsideProtected(options.out ?? defaultOut(commit, webVariant));
  const all = await listScenarios();
  const missing = [...(options.only ?? [])].filter(
    (id) => !all.some(({ scenario }) => scenario.id === id),
  );
  if (missing.length) throw new Error(`Unknown scenarios: ${missing.join(", ")}`);
  const selected = all.filter(
    ({ scenario }) =>
      (!options.onlyAuthored || !examples.includes(scenario)) &&
      (!options.only || options.only.has(scenario.id)),
  );
  if (options.surface === "phone")
    selected.sort((a, b) => Number(authoredSetup(b.scenario)) - Number(authoredSetup(a.scenario)));
  const capturedAt = new Date().toISOString();
  const prior = options.resume
    ? await readManifest(out).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      })
    : undefined;
  const priorWeb =
    prior?.webVariant ??
    (prior && [...prior.captures, ...prior.failed].some((item) => item.surface === "web")
      ? "full"
      : undefined);
  if (options.surface !== "phone" && priorWeb && priorWeb !== webVariant)
    throw new Error(
      `Output uses the ${priorWeb} web variant. Choose a fresh --out for ${webVariant}.`,
    );
  const priorBrand = prior?.webBrand ?? (priorWeb ? "t3-code" : undefined);
  if (options.surface !== "phone" && priorBrand && priorBrand !== webBrand)
    throw new Error(
      `Output uses the ${priorBrand} web brand. Choose a fresh --out for ${webBrand}.`,
    );
  const rejected = new Map<string, NonNullable<CaptureManifest["rejected"]>[number]>();
  for (const item of prior?.rejected ?? []) rejected.set(capturePath(item), item);
  const unavailable = new Map<string, NonNullable<CaptureManifest["notInHostedWeb"]>[number]>();
  for (const item of prior?.notInHostedWeb ?? []) unavailable.set(item.scenario, item);
  if (options.surface !== "phone" && webVariant === "hosted")
    for (const { scenario } of selected) {
      const reason = fullOnlyReason(scenario);
      if (scenario.open.web && reason)
        unavailable.set(scenario.id, {
          scenario: scenario.id,
          as: scenario.as,
          covers: scenario.covers,
          title: scenario.title,
          surface: "web",
          reason,
        });
    }
  const entries = new Map<string, CaptureEntry>();
  const failed = new Map<string, CaptureManifest["failed"][number]>();
  if (prior) {
    for (const item of await validatedResumeEntries(out, prior))
      if (
        (item.surface !== "web" || item.baseline === "absent") &&
        (!options.auditHost || item.surface !== "web" || item.hostNameAudit === "passed") &&
        !unavailable.has(item.scenario)
      )
        entries.set(capturePath(item), item);
    for (const item of prior.failed)
      if (!unavailable.has(item.scenario)) failed.set(capturePath(item), item);
  }
  const started = performance.now();
  let attempted = 0;
  const requested = (["web", "phone"] as const).flatMap((surface) => {
    if (options.surface && options.surface !== surface) return [];
    const scenarios = selected.filter(
      ({ scenario }) =>
        scenario.open[surface] !== undefined &&
        (surface !== "web" || !unavailable.has(scenario.id)),
    ).length;
    const poses =
      surface === "phone" ? (options.poses?.size ?? phonePoses.length) : chosenWebPoses.length;
    return [{ surface, scenarios, poses: scenarios * poses }];
  });
  const stats = () => {
    const seconds = (performance.now() - started) / 1000;
    return { attempted, seconds, posesPerHour: Math.round((attempted * 3600) / seconds) };
  };
  const sort = (a: CaptureIdentity, b: CaptureIdentity) =>
    capturePath(a).localeCompare(capturePath(b));
  const recordingVariant = options.surface === "phone" ? priorWeb : webVariant;
  const coverageSurfaces = new Set(
    [...requested, ...(prior?.requested ?? []), ...(prior?.captures ?? [])].map(
      (item) => item.surface,
    ),
  );
  const catalogue = readCatalogue().filter((entry) => coverageSurfaces.has(entry.surface));
  const evidence = options.priorityEvidence
    ? await readManifest(options.priorityEvidence)
    : undefined;
  if (evidence && (evidence.webVariant !== webVariant || evidence.webBrand !== webBrand))
    throw new Error("Priority evidence must use the same web variant and brand");
  const priority = evidence
    ? webPriority(
        selected
          .filter(({ scenario }) => !unavailable.has(scenario.id))
          .map(({ scenario }) => scenario),
        catalogue,
        new Set(
          evidence.captures
            .filter((item) => item.surface === "web" && item.baseline === "absent" && !item.note)
            .map((item) => recipeRoleKey(item.scenario, item.as)),
        ),
      )
    : undefined;
  const tierSizes = new Map<WebTier, number>();
  const tierFor = (item: CaptureIdentity) =>
    item.surface === "web" ? priority?.tier(item.scenario, item.theme) : undefined;
  if (priority) {
    for (const ledger of [entries, rejected, failed] as const)
      for (const item of ledger.values())
        if (item.surface === "web") Object.assign(item, { tier: tierFor(item) });
  }
  const authored = authoredClaims(
    all.filter(({ scenario }) => !examples.includes(scenario)).map(({ scenario }) => scenario),
    recordingVariant,
  );
  const manifest = (): CaptureManifest => ({
    version: 1,
    commit: prior?.commit ?? commit,
    capturedAt: prior?.capturedAt ?? capturedAt,
    requested,
    ...(recordingVariant
      ? {
          webVariant: recordingVariant,
          webBrand: options.surface === "phone" ? (priorBrand ?? webBrand) : webBrand,
        }
      : {}),
    rejected: [...rejected.values()].sort(sort),
    ...(priority && evidence
      ? {
          webPriority: {
            evidenceCommit: evidence.commit,
            ownerStates: priority.owner.size,
            roleViews: priority.roleViews.size,
            poses: webTiers.map((tier) => ({ tier, planned: tierSizes.get(tier) ?? 0 })),
          },
        }
      : {}),
    ...(unavailable.size ? { notInHostedWeb: [...unavailable.values()] } : {}),
    coverage: coveragePairs(
      catalogue,
      authored,
      [...entries.values()],
      completePoseClaims([...entries.values()]),
    ).map(({ entry, ...pair }) => ({ id: entry.id, ...pair })),
    lastPass: stats(),
    captures: [...entries.values()].sort(sort),
    failed: [...failed.values()].sort(sort),
  });
  const nonce = NodeCrypto.randomBytes(4).toString("hex");
  let index = 0;
  type Job = (host?: Host) => Promise<void>;
  const web = new Map(webTiers.map((tier) => [tier, { owned: [] as Job[], shared: [] as Job[] }]));
  let lastDiskCheck = -Infinity;
  let diskError: unknown;
  async function checkDisk() {
    if (diskError) throw diskError;
    try {
      const free = await requireFreeDisk(minFreeGiB);
      if (performance.now() - lastDiskCheck >= 3_600_000) {
        lastDiskCheck = performance.now();
        options.log?.(`System disk: ${free.toFixed(1)} GiB free`);
      }
    } catch (error) {
      diskError = error;
      throw error;
    }
  }
  const phone: Array<() => Promise<void>> = [];
  const reused =
    options.reuseInstance === undefined
      ? undefined
      : await readHost(options.reuseInstance, process.env, true);
  if (
    reused &&
    options.surface !== "phone" &&
    (options.surface !== "web" ||
      selected.some(
        ({ scenario }) =>
          scenario.setup !== undefined ||
          scenario.rules !== undefined ||
          scenario.tape !== undefined ||
          scenario.clock !== undefined ||
          usesPeerRoute(scenario) ||
          hasControlHooks(scenario) ||
          scenario.webProof?.isolated ||
          (!examples.includes(scenario) &&
            webActions(scenario).some(
              (step) => step.do === "tap" || step.do === "type" || step.do === "files",
            )),
      ))
  )
    throw new Error("Reuse only supports read-only web scenarios");
  if (reused) {
    const state = await reused.sim.state();
    if (state.rules.length > 0 || state.clock.scale !== 1 || state.offlineUntil !== null)
      throw new Error("Clear simulator rules, restore clock 1, and go online before reusing it");
  }
  let seedFrom: string | undefined;
  const useHost: typeof usingHost = (name, body) =>
    reused === undefined
      ? usingHost(name, body, seedFrom ? { from: seedFrom } : undefined, webVariant)
      : body(reused);
  const needsDevice =
    options.surface !== "web" && selected.some(({ scenario }) => scenario.open.phone);
  if (needsDevice && (options.surface !== "phone" || !reused))
    throw new Error(
      "Run native captures separately: --surface phone --reuse-instance <running isolated name>",
    );
  const device = needsDevice ? phoneSession() : undefined;

  for (const { scenario, source } of selected) {
    const freshPerPose =
      scenario.setup !== undefined ||
      scenario.webProof?.isolated ||
      usesPeerRoute(scenario) ||
      hasControlHooks(scenario) ||
      webActions(scenario).some(
        (step) => step.do === "files" || step.do === "tap" || step.do === "type",
      );
    const groups: Array<{ poses: ReadonlyArray<Variant>; tier?: WebTier }> = [];
    if (
      scenario.open.web !== undefined &&
      options.surface !== "phone" &&
      !unavailable.has(scenario.id)
    ) {
      for (const tier of webTiers) {
        const poses = chosenWebPoses.filter(
          (pose) => (priority?.tier(scenario.id, pose.theme) ?? "remaining") === tier,
        );
        if (!poses.length) continue;
        tierSizes.set(tier, (tierSizes.get(tier) ?? 0) + poses.length);
        groups.push(
          ...(freshPerPose ? poses.map((pose) => ({ poses: [pose], tier })) : [{ poses, tier }]),
        );
      }
    }
    if (scenario.open.phone !== undefined && options.surface !== "web") {
      groups.push(
        ...phonePoses
          .filter(({ theme, size }) => !options.poses || options.poses.has(`${theme}-${size}`))
          .map((pose) => ({ poses: [pose] })),
      );
    }
    for (const { poses: group, tier } of groups) {
      const name = `webrun-${nonce}-${++index}`;
      const surface = group[0]!.surface;
      const identity = (pose: Variant): CaptureIdentity => ({
        ...pose,
        scenario: scenario.id,
        title: scenario.title,
        as: pose.surface === "phone" ? phoneRole(scenario) : scenario.as,
        covers: scenario.covers,
        ...(surface === "web" ? { webVariant, webBrand } : {}),
        ...(priority && tier ? { tier } : {}),
      });
      const isDone = (path: string) =>
        entries.has(path) || (!options.retryRejected && rejected.has(path));
      if (group.every((pose) => isDone(capturePath(identity(pose))))) continue;
      const queue = tier ? web.get(tier)![freshPerPose ? "owned" : "shared"] : phone;
      queue.push(async (lane?: Host) => {
        for (const pose of group) {
          if (options.signal?.aborted || diskError) return;
          if (surface === "web") await checkDisk();
          const item = identity(pose);
          const path = capturePath(item);
          if (isDone(path)) continue;
          const onHost = <A>(suffix: string, body: (host: Host) => Promise<A>) =>
            lane ? body(lane) : useHost(name + suffix, body);
          try {
            const dir = await ensureOutsideProtected(NodePath.join(out, path));
            const webPose = {
              ...webSizes.find(({ width }) => width === pose.size)!,
              theme: pose.theme,
            };
            const proof =
              surface === "web"
                ? await (async () => {
                    const baseline = await onHost("-live", (host) =>
                      runWebPose(host, scenario, source, webPose, webVariant, webBrand, {
                        mode: "baseline",
                      }),
                    ).catch((cause: unknown) => {
                      if (cause instanceof AggregateError) throw cause;
                      throw new Error(`Rule-off baseline failed: ${String(cause)}`, { cause });
                    });
                    if (baseline.kind !== "baseline") throw new Error("Missing baseline proof");
                    options.signal?.throwIfAborted();
                    const result = await onHost("", (host) =>
                      runWebPose(host, scenario, source, webPose, webVariant, webBrand, {
                        mode: "capture",
                        baseline,
                        dir,
                        ...(audit ? { audit } : {}),
                      }),
                    );
                    if (result.kind !== "capture" || result.baseline !== "absent")
                      throw new Error("Missing web capture proof");
                    const { kind: _kind, ...webProof } = result;
                    return { ...webProof, motion: scenario.motion === true };
                  })()
                : await onHost("", async (host) => {
                    if (!device || typeof pose.size === "number" || !scenario.open.phone)
                      throw new Error("Phone capture is not configured");
                    const phone = await capturePhonePose({
                      host,
                      phone: device,
                      scenario,
                      source,
                      theme: pose.theme,
                      size: pose.size,
                      dir,
                    });
                    return {
                      kitSummary: { findings: phone.findings, targets: phone.targets },
                      motion: phone.motion,
                      nativeWitness: true as const,
                    };
                  });
            const { motion, ...evidence } = proof;
            entries.set(path, {
              ...item,
              commit,
              shot: `${path}/shot.png`,
              kit: `${path}/kit.json`,
              ...evidence,
              ...(surface === "web" && audit ? { hostNameAudit: "passed" as const } : {}),
              ...(motion ? { motion: `${path}/motion/motion.json` } : {}),
            });
            failed.delete(path);
            rejected.delete(path);
            options.log?.(path);
          } catch (error) {
            if (options.signal?.aborted) return;
            if (isWitnessNotStateSpecific(error)) {
              rejected.set(path, {
                ...item,
                commit,
                baseline: "present",
                reason: error.message,
                pageText: error.baseline.text,
                witness: error.witness,
                witnessKind: error.witnessKind,
                expectedRules: error.expectedRules,
                ruleHits: error.ruleHits,
              });
              failed.delete(path);
              options.log?.(`${path} REJECTED: ${error.message}`);
            } else {
              const message = String(error).replace(/#(?:token=)?[\w-]{8,}/g, "#[redacted]");
              failed.set(path, { ...item, error: message });
              rejected.delete(path);
              options.log?.(`${path} FAILED: ${message}`);
              if (error instanceof AggregateError) throw error;
            }
          }
          attempted++;
        }
      });
    }
  }
  const hasWebJobs = [...web.values()].some(({ owned, shared }) => owned.length || shared.length);
  if (!hasWebJobs && !phone.length && !prior && !unavailable.size)
    throw new Error("No scenarios name a requested surface");
  await NodeFSP.mkdir(out, { recursive: true });
  const files = await NodeFSP.readdir(out);
  if (files.length > 0 && (!options.resume || !files.includes(".capture-run")))
    throw new Error(`Output is not a resumable capture directory: ${out}; choose a fresh --out`);
  if (!files.includes(".capture-run"))
    await (await NodeFSP.open(NodePath.join(out, ".capture-run"), "wx", 0o600)).close();
  const lock = NodePath.join(out, ".capture-active");
  const lease = await NodeFSP.open(lock, "wx", 0o600);
  try {
    await lease.writeFile(`${process.pid}\n`);
  } finally {
    await lease.close();
  }
  const workerFailures: unknown[] = [];
  let checkpoint = Promise.resolve();
  let lastCheckpoint = -Infinity;
  const runQueue = async (queue: Job[], concurrency: number, share = false) => {
    const pending = queue.values();
    const worker = async (host?: Host) => {
      for (const task of pending) {
        if (diskError || options.signal?.aborted) break;
        try {
          await task(host);
        } catch (error) {
          workerFailures.push(error);
        }
        if (performance.now() - lastCheckpoint >= 15_000) {
          lastCheckpoint = performance.now();
          checkpoint = checkpoint.then(() => writeManifest(out, manifest()));
          await checkpoint;
        }
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, queue.length) }, (_, lane) =>
        share && !reused ? useHost(`webrun-${nonce}-lane${lane + 1}`, worker) : worker(reused),
      ),
    );
    for (const result of results)
      if (result.status === "rejected") workerFailures.push(result.reason);
  };
  return withCleanup(
    async () => {
      await writeManifest(out, manifest());
      if (hasWebJobs) await checkDisk();
      const captureWeb = async () => {
        for (const { owned, shared } of web.values()) {
          if (diskError || options.signal?.aborted) break;
          await runQueue(shared, reused === undefined ? jobs : 1, true);
          await runQueue(owned, reused === undefined ? jobs : 1);
        }
      };
      if (hasWebJobs && options.snapshotSeed && !reused) {
        const name = `webrun-${nonce}-seed`;
        const directory = NodePath.dirname(instanceOf(name).home);
        await NodeFSP.mkdir(directory, { recursive: true });
        await using snapshot = await NodeFSP.mkdtempDisposable(
          NodePath.join(directory, "webrun-snapshot-"),
        );
        await checkDisk();
        await usingHost(name, async () => undefined, { saveTo: snapshot.path }, webVariant);
        seedFrom = snapshot.path;
        await captureWeb();
        seedFrom = undefined;
      } else await captureWeb();
      await runQueue(phone, 1);
      await checkpoint;
      const result = manifest();
      await writeManifest(out, result);
      options.log?.(
        `${entries.size} captured, ${rejected.size} rejected, ${failed.size} failed · ${out}/manifest.json`,
      );
      const { seconds, posesPerHour } = stats();
      options.log?.(
        `Attempted ${attempted} poses in ${seconds.toFixed(1)}s (${posesPerHour} poses/hour)`,
      );
      if (diskError) throw diskError;
      if (workerFailures.length) throw new AggregateError(workerFailures, "Capture workers failed");
      options.signal?.throwIfAborted();
      return result;
    },
    () => NodeFSP.unlink(lock),
    "Capture and output lock release failed",
  );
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
    if (manifest.captures.length > 0 && !options.noGallery) {
      const result = await buildGallery({
        runDir: options.out ?? defaultOut(manifest.commit, manifest.webVariant),
        sheets: manifest.captures.length <= 200,
      });
      options.log?.(`gallery: ${result.page}`);
    }
    const selectedFailures = manifest.failed.filter(
      (failure) =>
        (!options.surface || failure.surface === options.surface) &&
        (!options.only || options.only.has(failure.scenario)) &&
        (!options.poses ||
          (typeof failure.size !== "number" &&
            options.poses.has(`${failure.theme}-${failure.size}`))),
    );
    if (selectedFailures.length)
      throw new Error(`${selectedFailures.length} requested captures failed; see manifest.json`);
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
    webVariant: Flag.ChoiceWithValue("web-variant", [
      ["hosted", "hosted"],
      ["full", "full"],
    ]).pipe(Flag.withDefault("hosted" as const)),
    jobs: Flag.Int("jobs").pipe(Flag.withDefault(3)),
    reuseInstance: Flag.String("reuse-instance").pipe(Flag.optional),
    poses: Flag.String("poses").pipe(Flag.optional),
    webPoses: Flag.String("web-poses").pipe(Flag.optional),
    priorityEvidence: Flag.String("priority-evidence").pipe(Flag.optional),
    retryRejected: Flag.Boolean("retry-rejected").pipe(Flag.withDefault(false)),
    resume: Flag.Boolean("resume").pipe(Flag.withDefault(false)),
    onlyAuthored: Flag.Boolean("only-authored").pipe(Flag.withDefault(false)),
    auditHost: Flag.Boolean("audit-host").pipe(Flag.withDefault(false)),
    noGallery: Flag.Boolean("no-gallery").pipe(Flag.withDefault(false)),
    snapshotSeed: Flag.Boolean("snapshot-seed").pipe(Flag.withDefault(false)),
    minFreeGiB: Flag.Int("min-free-gib").pipe(Flag.withDefault(15)),
  },
  ({
    only,
    surface,
    out,
    webVariant,
    jobs,
    reuseInstance,
    resume,
    onlyAuthored,
    auditHost,
    noGallery,
    snapshotSeed,
    minFreeGiB,
    poses,
    webPoses,
    priorityEvidence,
    retryRejected,
  }) =>
    Effect.tryPromise({
      try: () =>
        captureCli({
          ...(Option.isSome(only)
            ? { only: new Set(only.value.split(",").map((id) => id.trim())) }
            : {}),
          ...(Option.isSome(surface) ? { surface: surface.value } : {}),
          ...(Option.isSome(out) ? { out: out.value } : {}),
          jobs,
          webVariant,
          resume,
          onlyAuthored,
          auditHost,
          noGallery,
          snapshotSeed,
          minFreeGiB,
          retryRejected,
          ...(Option.isSome(priorityEvidence) ? { priorityEvidence: priorityEvidence.value } : {}),
          ...(Option.isSome(webPoses)
            ? { webPoses: new Set(webPoses.value.split(",").map((value) => value.trim())) }
            : {}),
          ...(Option.isSome(poses) ? { poses: parsePhonePoses(poses.value) } : {}),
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

const phoneCommand = Command.make(
  "phone",
  {
    action: Argument.String("action"),
    name: Flag.String("name").pipe(Flag.withDefault("simphone")),
    as: Flag.String("as").pipe(Flag.withDefault("owner")),
    cold: Flag.Boolean("cold").pipe(Flag.withDefault(false)),
    out: Flag.String("out").pipe(Flag.optional),
    only: Flag.String("only").pipe(Flag.optional),
  },
  ({ action, name, as, cold, out, only }) =>
    Effect.tryPromise({
      try: async () => {
        if (action === "connect" || action === "disconnect") {
          const { runPhoneCli } = await import("../phone/run.ts");
          await runPhoneCli([action, "--instance", name, "--as", as, ...(cold ? ["--cold"] : [])]);
        } else if (action === "prove" && Option.isSome(out)) {
          const { provePhone } = await import("../phone/prove.ts");
          await provePhone(
            name,
            out.value,
            new Set(Option.isSome(only) ? only.value.split(",") : []),
          );
        } else if (action === "report" && Option.isSome(out)) {
          const { reportPhone } = await import("../phone/report.ts");
          process.stdout.write(await reportPhone(out.value));
        } else {
          throw new Error(
            "Use phone connect, disconnect, prove --out <dir>, or report --out <run>",
          );
        }
      },
      catch: (error) => new CaptureError({ message: String(error) }),
    }),
);

export const captureCommand = command.pipe(Command.withSubcommands([compareCommand, phoneCommand]));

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
