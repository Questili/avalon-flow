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

import { sourceBrand } from "../brand/copy.ts";
import { sameBrand, type SimBrand } from "../brand/state.ts";
import { metroBrand } from "../brand/metro.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { controlRequest } from "../core/instance.ts";
import type { Simulator } from "../core/state.ts";
import { listScenarios as authoredScenarios } from "../core/scenarios.ts";
import { gitHead, instanceOf } from "../../kin-verify/instance.ts";
import { capturePhonePose } from "../phone/capture.ts";
import { phoneSession } from "../phone/connection.ts";
import { PhoneRecipeRefusal, phoneRole, planPhone } from "../phone/plan.ts";
import { assertPhoneResume, phoneBuildOf, type PhonePlatform } from "../phone/platform.ts";
import { brandedIPhone, isBrandedPhoneMetro, phoneBuild } from "../phone/build.ts";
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
import {
  isBrandedWeb,
  preflightWeb,
  runWeb,
  runWebRulesOffControl,
  signInWeb,
  isUnprovenWebCapture,
  webSizes,
} from "./web.ts";
import { hostAudit, requireFreeDisk } from "./host-audit.ts";
import { recipeRoleKey, webPriority, webTiers } from "./web-priority.ts";

const isPhoneRecipeRefusal = Schema.is(PhoneRecipeRefusal);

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
  scenario.open.web?.startsWith("chat:person/") ||
  (scenario.open.web?.startsWith("chat:") && scenario.as !== "owner");
const hasControlHooks = ({ webProof }: SimScenario) =>
  webProof?.setupAfter || webProof?.afterPaint || webProof?.afterSteps;
const rulesOffReplay = (scenario: SimScenario) =>
  scenario.setup !== undefined ||
  scenario.webProof?.preparePage !== undefined ||
  webActions(scenario).some(
    (step) =>
      step.do !== "check" && !("target" in step && /^(?:sim[:=]|rule:)/.test(step.target ?? "")),
  );

function fullOnlyReason(scenario: SimScenario) {
  const route = scenario.open.web?.split(/[?#]/, 1)[0];
  if (scenario.covers.some((id) => id.endsWith(".variant-task-unknownenvironment")))
    return "the hosted task card hides its coding thread and unpaired-host notice";
  if (
    route &&
    /^\/(?:threads|draft|projects|settings\/(?:threads|browser|worktrees|source-control))(?:\/|$)/.test(
      route,
    )
  )
    return `the hosted app redirects ${route}`;
}

const themes: ReadonlyArray<Theme> = ["light", "dark"];
type PhonePose = `${Theme}-${TextSize}`;
type WebPoseName = `${Theme}-${number}`;
const phonePoses = themes.flatMap((theme) =>
  phoneSizes.map((size) => ({ surface: "phone", theme, size }) as const),
);
const webPoses = themes.flatMap((theme) =>
  webSizes.map(({ width }) => ({ surface: "web", theme, size: width }) as const),
);

function parsePoses<Pose extends string>(
  input: string,
  known: ReadonlyArray<Pose>,
  surface: string,
) {
  const selected = new Set<Pose>();
  for (const value of input.split(",")) {
    const pose = known.find((candidate) => candidate === value.trim());
    if (!pose) throw new Error(`Unknown ${surface} pose "${value}"; use ${known.join(", ")}`);
    selected.add(pose);
  }
  return selected;
}

export const parsePhonePoses = (input: string) =>
  parsePoses(
    input,
    phonePoses.map(({ theme, size }): PhonePose => `${theme}-${size}`),
    "phone",
  );

export const parseWebPoses = (input: string) =>
  parsePoses(
    input,
    webPoses.map(({ theme, size }): WebPoseName => `${theme}-${size}`),
    "web",
  );

export function assertReusableCaptureBrand(
  brand: SimBrand | undefined,
  { surface, unbranded }: Pick<CaptureOptions, "surface" | "unbranded">,
) {
  if (surface === "phone") return;
  if (unbranded) {
    if (brand?.variant !== "unbranded" || brand.profile !== "web")
      throw new Error("--unbranded needs an instance started with up --unbranded");
  } else if (!isBrandedWeb(brand)) {
    throw new Error(
      "Reused instance has no Avalon Flow web brand receipt. Use a branded instance, or pass --unbranded explicitly for diagnosis.",
    );
  }
}

export function preflightPhone(
  scenario: SimScenario,
  scheme: string,
  platform: PhonePlatform = "ios",
) {
  const plan = planPhone(scenario, scheme, platform);
  if (platform === "ios" && (scenario.at || scenario.timeZone || scenario.locale)) {
    throw new Error(
      "Phone timing recipes need the Hermes clock adapter; see scripts/kin-sim/time/README.md",
    );
  }
  return plan;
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
  readonly surface?: CaptureSurface;
  readonly jobs?: number;
  readonly reuseInstance?: string;
  readonly unbranded?: boolean;
  readonly resume?: boolean;
  readonly onlyAuthored?: boolean;
  readonly auditHost?: boolean;
  readonly noGallery?: boolean;
  readonly minFreeGiB?: number;
  readonly snapshotSeed?: boolean;
  readonly poses?: ReadonlySet<PhonePose>;
  readonly webPoses?: ReadonlySet<WebPoseName>;
  readonly priorityEvidence?: string;
  readonly retryUnproven?: boolean;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

const defaultOut = (commit: string) =>
  NodePath.join(NodeOS.homedir(), ".kin-sim", "runs", commit.slice(0, 10));

export async function capture(options: CaptureOptions): Promise<CaptureManifest> {
  if (options.poses && options.surface !== "phone")
    throw new Error("--poses requires --surface phone");
  if (options.webPoses && options.surface !== "web")
    throw new Error("--web-poses requires --surface web");
  if (options.priorityEvidence && options.surface !== "web")
    throw new Error("--priority-evidence requires --surface web");
  process.env.KIN_VERIFY_HEADLESS ??= "1";
  const jobs = options.jobs ?? 3;
  const minFreeGiB = options.minFreeGiB ?? 15;
  if (!Number.isSafeInteger(minFreeGiB) || minFreeGiB < 10)
    throw new Error("--min-free-gib must be an integer of at least 10");
  const audit = options.auditHost ? await hostAudit() : undefined;
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error("--jobs must be a positive integer");
  const commit = gitHead();
  const out = await ensureOutsideProtected(options.out ?? defaultOut(commit));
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
  if (options.surface === "phone") {
    const roles = ["owner", "co-owner", "lead", "teammate"];
    selected.sort(
      (a, b) =>
        roles.indexOf(phoneRole(a.scenario)) - roles.indexOf(phoneRole(b.scenario)) ||
        Number(authoredSetup(b.scenario)) - Number(authoredSetup(a.scenario)),
    );
  }
  const capturedAt = new Date().toISOString();
  const reused =
    options.reuseInstance === undefined
      ? undefined
      : await readHost(options.reuseInstance, process.env, true);
  if (reused) assertReusableCaptureBrand(reused.brand, options);
  const expectedWebBrand = reused
    ? reused.brand
    : options.surface === "phone"
      ? undefined
      : sourceBrand("web", options.unbranded);
  const prior = options.resume
    ? await readManifest(out).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      })
    : undefined;
  const native = options.surface === "phone" ? phoneBuild() : undefined;
  const platform = native?.platform ?? "ios";
  if (native?.build === brandedIPhone.variant && !audit)
    throw new Error("Branded iPhone captures require --audit-host");
  const android = platform === "android";
  const renderer = process.env.KIN_SIM_ANDROID_RENDERER ?? "unverified";
  const entries = new Map<string, CaptureEntry>();
  const failed = new Map<string, CaptureManifest["failed"][number]>();
  if (prior) {
    if (options.surface === "phone")
      assertPhoneResume(platform, renderer, audit !== undefined, prior.captures, native?.build);
    for (const item of await validatedResumeEntries(out, prior))
      if (
        item.surface !== "web" ||
        options.surface === "phone" ||
        (options.unbranded && item.commit === commit && sameBrand(item.brand, expectedWebBrand)) ||
        (item.status === "accepted" &&
          item.witnessControls?.base === "rejected" &&
          item.witnessControls?.unbranded === "rejected" &&
          item.commit === commit &&
          item.brandLeakCount !== undefined &&
          sameBrand(item.brand, expectedWebBrand) &&
          (!options.auditHost || item.hostNameAudit === "passed"))
      )
        entries.set(capturePath(item), item);
    for (const item of prior.failed)
      if (
        (item.surface !== "web" || prior.commit === commit) &&
        (options.surface !== "phone" ||
          item.surface !== "phone" ||
          ((item.phonePlatform ?? "ios") === platform && phoneBuildOf(item) === native?.build))
      )
        failed.set(capturePath(item), item);
  }
  const priorities = options.priorityEvidence
    ? webPriority(
        selected.map(({ scenario }) => scenario).filter((scenario) => !fullOnlyReason(scenario)),
        readCatalogue(),
        new Set(
          (await readManifest(options.priorityEvidence)).captures.map((item) =>
            recipeRoleKey(item.scenario, item.as),
          ),
        ),
      )
    : undefined;
  const started = performance.now();
  let attempted = 0;
  const requested = (["web", "phone"] as const).flatMap((surface) => {
    if (options.surface && options.surface !== surface) return [];
    const scenarios = selected.filter(
      ({ scenario }) => scenario.open[surface] !== undefined,
    ).length;
    const poses =
      surface === "phone"
        ? (options.poses?.size ?? phonePoses.length)
        : (options.webPoses?.size ?? webPoses.length);
    return [{ surface, scenarios, poses: scenarios * poses }];
  });
  const stats = () => {
    const seconds = (performance.now() - started) / 1000;
    return { attempted, seconds, posesPerHour: Math.round((attempted * 3600) / seconds) };
  };
  const sort = (a: CaptureIdentity, b: CaptureIdentity) =>
    capturePath(a).localeCompare(capturePath(b));
  const manifest = (): CaptureManifest => ({
    version: 1,
    commit: prior?.commit ?? commit,
    capturedAt: prior?.capturedAt ?? capturedAt,
    requested,
    lastPass: stats(),
    captures: [...entries.values()].sort(sort),
    failed: [...failed.values()].sort(sort),
  });
  const nonce = NodeCrypto.randomBytes(4).toString("hex");
  let index = 0;
  type Job = (host?: Host) => Promise<void>;
  const web = new Map(
    webTiers.map((tier) => [
      tier,
      { owned: [] as Job[], shared: new Map<SimScenario["as"], Job[]>() },
    ]),
  );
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
  const signIns = new WeakMap<
    Host,
    { role: SimScenario["as"]; session: Awaited<ReturnType<typeof signInWeb>> }
  >();
  async function closeSignIn(host: Host) {
    const current = signIns.get(host);
    signIns.delete(host);
    await current?.session.browser.close();
  }
  async function signIn(host: Host, scenario: SimScenario) {
    const current = signIns.get(host);
    if (current?.role === scenario.as && current.session.browser.isConnected())
      return current.session;
    await closeSignIn(host);
    const session = await signInWeb(host, scenario);
    signIns.set(host, { role: scenario.as, session });
    return session;
  }
  const phone: Array<() => Promise<void>> = [];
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
          scenario.at !== undefined ||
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
    const state = await controlRequest<ReturnType<Simulator["state"]>>(reused.sim.control, "state");
    if (
      state.rules.length > 0 ||
      state.clock.scale !== 1 ||
      state.offlineUntil !== null ||
      state.clientNetwork?.offline ||
      state.tape.loaded ||
      state.tape.recording ||
      state.httpRules?.length ||
      Object.keys(state.stalled ?? {}).length
    )
      throw new Error(
        "Clear rules and tapes, restore clock 1, and go online before reusing this simulator",
      );
  }
  let seedFrom: string | undefined;
  const useHost: typeof usingHost = (name, body, { time = {} } = {}) =>
    reused === undefined
      ? usingHost(
          name,
          (host) =>
            withCleanup(
              () => body(host),
              () => closeSignIn(host),
              "Capture browser cleanup failed",
            ),
          {
            ...(seedFrom && time.at === undefined && time.timeZone === undefined
              ? { seed: { from: seedFrom } }
              : {}),
            time,
            unbranded: options.unbranded ?? false,
          },
        )
      : body(reused);
  const needsDevice =
    options.surface !== "web" && selected.some(({ scenario }) => scenario.open.phone);
  if (needsDevice && (options.surface !== "phone" || !reused))
    throw new Error(
      "Run native captures separately: --surface phone --reuse-instance <running isolated name>",
    );
  const device = needsDevice ? phoneSession() : undefined;
  const phoneBrand = device ? await metroBrand(device) : undefined;
  if (device?.build === brandedIPhone.variant && !isBrandedPhoneMetro(phoneBrand))
    throw new Error("Branded iPhone captures require the managed Avalon Flow Metro receipt");
  if (
    device &&
    [...entries.values()].some(
      (entry) =>
        entry.surface === "phone" &&
        (entry.brand !== undefined || phoneBrand !== undefined) &&
        !sameBrand(entry.brand, phoneBrand),
    )
  )
    throw new Error("Resume phone captures with the same Metro build; use a new output directory");

  for (const { scenario, source } of selected) {
    const freshPerPose =
      scenario.at !== undefined ||
      scenario.timeZone !== undefined ||
      scenario.setup !== undefined ||
      scenario.webProof?.isolated ||
      scenario.webProof?.preparePage !== undefined ||
      usesPeerRoute(scenario) ||
      hasControlHooks(scenario) ||
      webActions(scenario).some(
        (step) => step.do === "files" || step.do === "tap" || step.do === "type",
      );
    const groups: Array<{ poses: ReadonlyArray<Variant>; tier?: (typeof webTiers)[number] }> = [];
    if (scenario.open.web !== undefined && options.surface !== "phone") {
      const variants = webPoses.filter(
        ({ theme, size }) => !options.webPoses || options.webPoses.has(`${theme}-${size}`),
      );
      for (const tier of webTiers) {
        const poses = variants.filter(
          (pose) => (priorities?.tier(scenario.id, pose.theme) ?? "remaining") === tier,
        );
        if (!poses.length) continue;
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
        ...(tier ? { tier } : {}),
        ...(pose.surface === "phone" && native
          ? { phoneBuild: native.build, ...(android ? { phonePlatform: "android" as const } : {}) }
          : {}),
      });
      const ready = group.filter((pose) => {
        const item = identity(pose);
        const path = capturePath(item);
        if (entries.has(path)) return false;
        if (!options.retryUnproven && failed.get(path)?.status === "unproven") return false;
        const unavailable =
          pose.surface === "web" && !options.unbranded ? fullOnlyReason(scenario) : undefined;
        if (unavailable) {
          failed.set(path, {
            ...item,
            error: `Not in the shipped web app: ${unavailable}`,
            status: "unavailable",
          });
          return false;
        }
        try {
          if (pose.surface === "web") preflightWeb(scenario, Number(pose.size));
          else if (device) preflightPhone(scenario, device.scheme, device.platform);
          return true;
        } catch (error) {
          const refused = item.phonePlatform === "android" && isPhoneRecipeRefusal(error);
          failed.set(path, {
            ...item,
            error: `Preflight: ${String(error)}`,
            status: "unavailable",
            ...(refused ? { refused: true as const } : {}),
          });
          options.log?.(`${path} ${refused ? "REFUSED" : "UNAVAILABLE"}: ${String(error)}`);
          return false;
        }
      });
      if (!ready.length) continue;
      const captureJob: Job = async (lane) => {
        const complete = new Set<string>();
        let operationError: unknown;
        try {
          if (options.signal?.aborted || diskError) return;
          if (surface === "web") await checkDisk();
          const controls = new Map<
            string,
            NonNullable<CaptureManifest["failed"][number]["witnessControls"]>
          >();
          const recordControls =
            (path: string) =>
            (receipt: NonNullable<CaptureManifest["failed"][number]["witnessControls"]>) =>
              controls.set(path, { ...controls.get(path), ...receipt });
          const replay = surface === "web" && !options.unbranded && rulesOffReplay(scenario);
          if (replay && !lane && !reused) {
            for (const pose of ready) {
              const size = webSizes.find(({ width }) => width === pose.size)!;
              const item = identity(pose);
              const path = capturePath(item);
              try {
                await useHost(
                  `${name}-rules-off`,
                  async (host) => {
                    const signedIn = await signIn(host, scenario);
                    await runWebRulesOffControl(
                      host,
                      signedIn,
                      scenario,
                      {
                        ...size,
                        theme: pose.theme,
                      },
                      recordControls(path),
                    );
                  },
                  { time: scenario },
                );
              } catch (error) {
                if (error instanceof AggregateError || !isUnprovenWebCapture(error)) throw error;
                const receipt = controls.get(path);
                failed.set(path, {
                  ...item,
                  error: error.message,
                  status: "unproven",
                  ...(receipt ? { witnessControls: receipt } : {}),
                });
                complete.add(path);
                attempted++;
                options.log?.(`${path} UNPROVEN: ${error.message}`);
              }
            }
            if (complete.size === ready.length) return;
          }
          const onHost = async (host: Host) => {
            try {
              const signedIn = surface === "web" ? await signIn(host, scenario) : undefined;
              for (const pose of ready) {
                options.signal?.throwIfAborted();
                if (surface === "web") await checkDisk();
                const item = identity(pose);
                const path = capturePath(item);
                if (complete.has(path)) continue;
                if (entries.has(path)) {
                  complete.add(path);
                  continue;
                }
                const poseStarted = performance.now();
                const timing = () =>
                  android && pose.surface === "phone"
                    ? {
                        timing: {
                          renderer,
                          milliseconds: Math.round(performance.now() - poseStarted),
                        },
                      }
                    : {};
                try {
                  const dir = await ensureOutsideProtected(NodePath.join(out, path));
                  let proof: Pick<
                    CaptureEntry,
                    | "kitSummary"
                    | "note"
                    | "witness"
                    | "witnessControls"
                    | "status"
                    | "ruleHits"
                    | "brandLeakCount"
                    | "brandFindings"
                    | "witnessKind"
                    | "expectedRules"
                  >;
                  let motion = scenario.motion === true;
                  if (signedIn) {
                    const size = webSizes.find(({ width }) => width === pose.size)!;
                    const webProof = await runWeb(
                      host,
                      signedIn,
                      scenario,
                      source,
                      { ...size, theme: pose.theme },
                      dir,
                      audit,
                      !options.unbranded,
                      replay && (lane !== undefined || reused !== undefined),
                      recordControls(path),
                    );
                    const observed = controls.get(path);
                    if (webProof.witnessControls && replay && observed?.rulesOff !== "rejected")
                      throw new Error("Missing rules-off witness verdict");
                    proof = webProof.witnessControls
                      ? {
                          ...webProof,
                          witnessControls: {
                            ...webProof.witnessControls,
                            ...observed,
                            rulesOff: replay ? "rejected" : "same-as-base",
                          },
                        }
                      : webProof;
                  } else {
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
                      ...(audit ? { audit } : {}),
                    });
                    motion = phone.motion;
                    proof = {
                      status: "accepted",
                      kitSummary: { findings: phone.findings, targets: phone.targets },
                    };
                  }
                  const brand = signedIn ? host.brand : phoneBrand;
                  const entry = {
                    ...item,
                    commit,
                    shot: `${path}/shot.png`,
                    kit: `${path}/kit.json`,
                    ...proof,
                    ...(surface === "web" && scenario.webProof?.public
                      ? { publicWeb: true as const }
                      : {}),
                    ...timing(),
                    ...(brand ? { brand } : {}),
                    ...(audit ? { hostNameAudit: "passed" as const } : {}),
                    ...(motion ? { motion: `${path}/motion/motion.json` } : {}),
                  };
                  entries.set(path, entry);
                  failed.delete(path);
                  options.log?.(path);
                } catch (error) {
                  const message = String(error).replace(/#(?:token=)?[\w-]{8,}/g, "#[redacted]");
                  const status = isUnprovenWebCapture(error) ? "unproven" : "failed";
                  const refused = item.phonePlatform === "android" && isPhoneRecipeRefusal(error);
                  const receipt = controls.get(path);
                  failed.set(path, {
                    ...item,
                    error: message,
                    status,
                    ...(receipt ? { witnessControls: receipt } : {}),
                    ...timing(),
                    ...(refused ? { refused: true as const } : {}),
                  });
                  options.log?.(
                    `${path} ${refused ? "REFUSED" : status.toUpperCase()}: ${message}`,
                  );
                }
                complete.add(path);
                attempted++;
              }
            } catch (error) {
              operationError = error;
              throw error;
            }
          };
          if (lane) await onHost(lane);
          else await useHost(name, onHost, { time: scenario });
        } catch (error) {
          if (diskError || options.signal?.aborted) return;
          const message = String(error).replace(/#(?:token=)?[\w-]{8,}/g, "#[redacted]");
          options.log?.(`${name} FAILED: ${message}`);
          for (const pose of ready) {
            const item = identity(pose);
            const path = capturePath(item);
            if (!complete.has(path) && !entries.has(path)) {
              failed.set(path, { ...item, error: message });
              attempted++;
            }
          }
          if (
            error instanceof AggregateError ||
            (operationError === undefined && complete.size === ready.length)
          )
            throw error;
        }
      };
      if (tier === undefined) phone.push(captureJob);
      else if (freshPerPose) web.get(tier)!.owned.push(captureJob);
      else {
        const shared = web.get(tier)!.shared;
        const queue = shared.get(scenario.as) ?? [];
        queue.push(captureJob);
        shared.set(scenario.as, queue);
      }
    }
  }
  const hasWeb = [...web.values()].some(({ shared, owned }) => shared.size || owned.length);
  if (!hasWeb && !phone.length && !failed.size && !prior)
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
        share && !reused && !options.signal?.aborted && !diskError
          ? useHost(`webrun-${nonce}-lane${lane + 1}`, worker)
          : worker(reused),
      ),
    );
    for (const result of results)
      if (result.status === "rejected") workerFailures.push(result.reason);
  };
  return withCleanup(
    async () => {
      await writeManifest(out, manifest());
      if (hasWeb) await checkDisk();
      const captureWeb = async () => {
        for (const { shared, owned } of web.values()) {
          if (options.signal?.aborted || diskError) break;
          // Verify-kin owns one Chrome per person until the host is stopped.
          for (const queue of shared.values())
            await runQueue(queue, reused === undefined ? jobs : 1, true);
          await runQueue(owned, reused === undefined ? jobs : 1);
        }
      };
      if (hasWeb && options.snapshotSeed && !reused) {
        const name = `webrun-${nonce}-seed`;
        const directory = NodePath.dirname(instanceOf(name).home);
        await NodeFSP.mkdir(directory, { recursive: true });
        await using snapshot = await NodeFSP.mkdtempDisposable(
          NodePath.join(directory, "webrun-snapshot-"),
        );
        await checkDisk();
        await usingHost(name, async () => undefined, {
          seed: { saveTo: snapshot.path },
          unbranded: options.unbranded ?? false,
        });
        seedFrom = snapshot.path;
        await captureWeb();
        seedFrom = undefined;
      } else await captureWeb();
      await runQueue(phone, 1);
      await checkpoint;
      const result = manifest();
      await writeManifest(out, result);
      const unproven = result.failed.filter(({ status }) => status === "unproven").length;
      options.log?.(
        `${entries.size} captured, ${unproven} unproven, ${failed.size - unproven} failed or unavailable · ${out}/manifest.json`,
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
    async () => {
      try {
        if (reused) await closeSignIn(reused);
      } finally {
        await NodeFSP.unlink(lock);
      }
    },
    "Capture and output cleanup failed",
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
    if (!options.noGallery) {
      const { build } = await import("../gallery/build.ts");
      const result = await build({
        runDir: options.out ?? defaultOut(manifest.commit),
        sheets: manifest.captures.length <= 200,
      });
      options.log?.(`gallery: ${result.page}`);
    }
    const selectedFailures = manifest.failed.filter(
      (failure) =>
        // An unavailable recipe was never attempted here (a missing browser or platform adapter),
        // so it never fails the run; the manifest still lists it.
        failure.status !== "unavailable" &&
        (!options.surface || failure.surface === options.surface) &&
        (!options.only || options.only.has(failure.scenario)) &&
        (!options.poses ||
          (typeof failure.size !== "number" &&
            options.poses.has(`${failure.theme}-${failure.size}`))) &&
        (!options.webPoses ||
          (typeof failure.size === "number" &&
            options.webPoses.has(`${failure.theme}-${failure.size}`))),
    );
    if (selectedFailures.length)
      throw new Error(
        `${selectedFailures.length} requested poses were not accepted; see manifest.json`,
      );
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
    jobs: Flag.Int("jobs").pipe(Flag.withDefault(3)),
    reuseInstance: Flag.String("reuse-instance").pipe(Flag.optional),
    poses: Flag.String("poses").pipe(Flag.optional),
    webPoses: Flag.String("web-poses").pipe(Flag.optional),
    priorityEvidence: Flag.String("priority-evidence").pipe(Flag.optional),
    retryUnproven: Flag.Boolean("retry-unproven").pipe(Flag.withDefault(false)),
    unbranded: Flag.Boolean("unbranded").pipe(Flag.withDefault(false)),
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
    jobs,
    reuseInstance,
    unbranded,
    resume,
    onlyAuthored,
    auditHost,
    noGallery,
    snapshotSeed,
    minFreeGiB,
    poses,
    webPoses: selectedWebPoses,
    priorityEvidence,
    retryUnproven,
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
          unbranded,
          resume,
          onlyAuthored,
          auditHost,
          noGallery,
          snapshotSeed,
          minFreeGiB,
          retryUnproven,
          ...(Option.isSome(priorityEvidence) ? { priorityEvidence: priorityEvidence.value } : {}),
          ...(Option.isSome(poses) ? { poses: parsePhonePoses(poses.value) } : {}),
          ...(Option.isSome(selectedWebPoses)
            ? { webPoses: parseWebPoses(selectedWebPoses.value) }
            : {}),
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
