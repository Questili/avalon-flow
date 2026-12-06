// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- writes an isolated desktop capture run.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { gitHead, instanceOf, isInside, readState, ROOT } from "../../kin-verify/instance.ts";
import * as Schema from "effect/Schema";
import sharp from "sharp";
import { brandState, type SimBrand } from "../brand/state.ts";
import { measureBrandedWeb } from "../brand/kit.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { screenDesign } from "../kit/web/design.ts";
import {
  desktopCases,
  desktopUnavailable,
  supplementalDesktopEntries,
  type DesktopCase,
} from "../scenarios/desktop/matrix.ts";
import { DEFAULT_SIM_HOST_LABEL } from "../core/host-label.ts";
import { captureHostLabel } from "../core/instance.ts";
import { disposableDevices, joinTeam, waitForJoin } from "../scenarios/desktop/fixtures.ts";
import type { CaptureEntry, CaptureIdentity, CaptureManifest, Theme } from "../types.ts";
import {
  captureDesktopWindow,
  desktopDisplayUnavailable,
  desktopSizes,
  withDesktopDisplay,
  type DesktopDisplay,
  type DesktopPicture,
} from "./desktop-display.ts";
import {
  brandedDesktop,
  desktopBrand,
  desktopScratch,
  desktopWindowState,
  type DesktopSession,
  loopbackOrigin,
  usingDesktop,
} from "./desktop-runtime.ts";
import { hostAudit, requireFreeDisk } from "./host-audit.ts";
import { withCleanup } from "./lifecycle.ts";
import { readHost, type Host } from "./host.ts";
import { capturePath, ensureOutsideProtected, writeJson, writeManifest } from "./manifest.ts";
import { checkAnchor, WitnessMismatch } from "./web-actions.ts";
import {
  isBrandedWeb,
  isUnprovenWebCapture,
  measureNavigation,
  UnprovenWebCapture,
} from "./web.ts";

const themes = ["light", "dark"] as const;
export const desktopPoses = themes.flatMap((theme) =>
  desktopSizes.map((size) => ({ ...size, theme })),
);
type DesktopPose = { readonly width: number; readonly height: number; readonly theme: Theme };
type Failure = CaptureManifest["failed"][number];
const isWitnessMismatch = Schema.is(WitnessMismatch);

export function preflightDesktop(scenario: DesktopCase) {
  if (!scenario.anchors.some((anchor) => !anchor.hidden) || scenario.ink.trim().length < 6)
    throw new Error("Desktop capture needs a positive DOM and pixel witness");
  return scenario;
}

export const isBrandedDesktop = (brand: SimBrand | undefined) =>
  brand?.variant === "avalon-flow" &&
  brand.profile === "desktop" &&
  /^[a-f0-9]{40}$/.test(brand.sourceCommit) &&
  /^[a-f0-9]{64}$/.test(brand.brandingDigest ?? "") &&
  Array.isArray(brand.scopes) &&
  brand.scopes.length === 1 &&
  brand.scopes[0] === "full";

async function desktopBuildReceipt(copy: string, host: Host) {
  const marker = JSON.parse(
    await NodeFSP.readFile(NodePath.join(copy, ".kin-sim-build.json"), "utf8"),
  ) as {
    readonly sourceCommit: string;
    readonly brandingDigest: string;
    readonly scopes: ReadonlyArray<string>;
  };
  const brand = brandState(marker.sourceCommit, "desktop", marker.brandingDigest);
  if (
    marker.scopes?.join(",") !== "full" ||
    !isBrandedDesktop(brand) ||
    !isBrandedWeb(host.brand) ||
    brand.sourceCommit !== host.brand?.sourceCommit ||
    brand.brandingDigest !== host.brand.brandingDigest
  )
    throw new Error("Desktop and served web builds need matching Avalon Flow branding receipts");
  return brand;
}

export function desktopPlan() {
  const entries = readCatalogue()
    .filter(({ surface }) => surface === "desktop")
    .map(({ id, screen, state, roles }) => ({ id, screen, state, roles }));
  for (const { id, screen, state } of supplementalDesktopEntries)
    if (!entries.some((entry) => entry.id === id))
      entries.push({ id, screen, state, roles: ["teammate"] });
  return entries.map((entry) => {
    const scenario = desktopCases.find(({ id }) => id === entry.id);
    const unavailable = desktopUnavailable[entry.id];
    if ((scenario === undefined) === (unavailable === undefined))
      throw new Error(`Expected exactly one desktop recipe or unavailable reason for ${entry.id}`);
    return { ...entry, scenario, unavailable };
  });
}

export async function checkDesktopWitness<T>(
  anchors: DesktopCase["anchors"],
  check: (anchor: DesktopCase["anchors"][number]) => Promise<T>,
) {
  if (!anchors.some((anchor) => !anchor.hidden))
    throw new Error("Desktop capture needs a positive state witness");
  for (const anchor of anchors) await check(anchor);
  return anchors.map((anchor) => (anchor.hidden ? `absent: ${anchor.target}` : anchor.target));
}

function hasDesktopInk(transcript: string, witness: string) {
  const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const needle = normalized(witness);
  return needle.length >= 6 && normalized(transcript).includes(needle);
}

export function assertDesktopInk(transcript: string, witness: string) {
  if (!hasDesktopInk(transcript, witness))
    throw new Error(`State witness not painted in the screenshot: ${witness}`);
}

async function observeDesktopInk(
  picture: DesktopPicture,
  witness: string,
  audit: Awaited<ReturnType<typeof hostAudit>>,
) {
  let transcript = "";
  const remember = (ink: string) => {
    transcript = ink;
  };
  await audit(picture.shot, remember);
  if (hasDesktopInk(transcript, witness)) return transcript;
  for (const bounds of picture.dialogs) {
    // Sparse OCR on the whole screen can miss the small GTK text over a dark workspace.
    const dialog = await sharp(picture.shot)
      .extract(bounds)
      .resize({ width: bounds.width * 2 })
      .png()
      .toBuffer();
    await audit(dialog, remember);
    if (hasDesktopInk(transcript, witness)) return transcript;
  }
  return transcript;
}

export async function runDesktopCli(args: ReadonlyArray<string>, instance?: string) {
  const { values } = NodeUtil.parseArgs({
    args: [...args],
    options: {
      surface: { type: "string" },
      instance: { type: "string" },
      "reuse-instance": { type: "string" },
      out: { type: "string" },
      scratch: { type: "string" },
      "brand-copy": { type: "string" },
      only: { type: "string" },
      pose: { type: "string" },
      plan: { type: "boolean" },
      "audit-host": { type: "boolean" },
      "execute-on-isolated-desktop": { type: "boolean" },
    },
  });
  const only = values.only === undefined ? undefined : new Set(values.only.split(","));
  const selected = desktopPlan().filter(({ id }) => !only || only.has(id));
  for (const id of only ?? []) {
    if (!selected.some((entry) => entry.id === id)) throw new Error(`Unknown desktop entry: ${id}`);
  }
  if (values.plan) {
    console.log(
      JSON.stringify(
        selected.map(({ id, scenario, unavailable }) => ({
          id,
          variant: "avalon-flow",
          requires: desktopBrand,
          status: scenario ? "planned" : "unavailable",
          ...(scenario
            ? { witness: scenario.anchors, ink: scenario.ink, poses: desktopPoses }
            : { reason: unavailable }),
        })),
        null,
        2,
      ),
    );
    return;
  }
  if (!values["execute-on-isolated-desktop"])
    throw new Error(
      "Use --plan, or pass --execute-on-isolated-desktop to create a dedicated GUI session.",
    );
  const name = values.instance ?? values["reuse-instance"] ?? instance;
  if (!name || name === "default" || !values.out || !values.scratch || !values["brand-copy"])
    throw new Error(
      "Desktop capture requires a named simulator, --out, --scratch and --brand-copy",
    );
  const selectedPoses = values.pose
    ? desktopPoses.filter(({ theme, width }) => `${theme}-${width}` === values.pose)
    : desktopPoses;
  if (!selectedPoses.length) throw new Error("Unknown desktop pose; try light-1440 or dark-420");
  const tasks = selected.flatMap((entry) =>
    selectedPoses.map((pose) => ({
      entry,
      pose,
      identity: {
        scenario: entry.id,
        title: entry.scenario?.title ?? entry.screen,
        as: entry.scenario?.as ?? entry.roles[0] ?? "owner",
        covers: [entry.id],
        screen: entry.screen,
        state: entry.state,
        surface: "desktop",
        theme: pose.theme,
        size: pose.width,
      } satisfies CaptureIdentity,
    })),
  );
  const out = await ensureOutsideProtected(values.out);
  await NodeFSP.mkdir(out, { recursive: true });
  if ((await NodeFSP.readdir(out)).length) throw new Error("Desktop run output must be empty");
  const runMarker = await NodeFSP.open(NodePath.join(out, ".kin-sim-desktop-run"), "wx", 0o600);
  await runMarker.close();
  const commit = gitHead();
  const capturedAt = new Date().toISOString();
  const captures: CaptureEntry[] = [];
  const failed: Failure[] = [];
  const manifest = () => writeManifest(out, { version: 1, commit, capturedAt, captures, failed });
  const unavailable = await desktopDisplayUnavailable();
  if (unavailable) {
    failed.push(
      ...tasks.map(({ entry, identity }) => ({
        ...identity,
        status: "unavailable" as const,
        error: entry.unavailable ?? unavailable,
      })),
    );
    await manifest();
    console.log(`${failed.length} unavailable: ${unavailable}`);
    return;
  }

  const scratch = await desktopScratch(values.scratch);
  const brandCopy = values["brand-copy"];
  await requireFreeDisk(10);
  await brandedDesktop(brandCopy, scratch);
  const fixture = instanceOf(name);
  if (!isInside(fixture.home, ROOT))
    throw new Error("Simulator fixture resolves outside this checkout");
  const saved = readState(fixture);
  if (!saved?.origin || !saved.web)
    throw new Error("Start the named simulator before desktop capture");
  loopbackOrigin(saved.origin);
  loopbackOrigin(saved.web);
  const host = await readHost(name, process.env, true);
  loopbackOrigin(host.sim.control);
  const brand = await desktopBuildReceipt(brandCopy, host);
  const state = await host.sim.state();
  if (
    state.instance !== name ||
    state.mode !== "live" ||
    state.rules.length ||
    state.offlineUntil !== null ||
    state.tape.recording ||
    state.tape.loaded ||
    state.clientNetwork?.offline ||
    captureHostLabel(fixture) !== DEFAULT_SIM_HOST_LABEL
  )
    throw new Error(
      "Desktop capture needs a clean, online simulator with the default test host label",
    );
  const audit = await hostAudit();
  const lock = NodePath.join(scratch, ".kin-sim-desktop.lock");
  await NodeFSP.writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  await withCleanup(
    () =>
      withDesktopDisplay(scratch, async (display) => {
        for (const { entry, pose, identity } of tasks) {
          if (!entry.scenario) {
            failed.push({ ...identity, status: "unavailable", error: entry.unavailable! });
            continue;
          }
          await requireFreeDisk(10);
          try {
            captures.push(
              await captureDesktopPose({
                host,
                scratch,
                out,
                brandCopy,
                scenario: preflightDesktop(entry.scenario),
                identity,
                pose,
                audit,
                commit,
                display,
                brand,
              }),
            );
            console.log(`captured ${capturePath(identity)}`);
          } catch (error) {
            const status = isUnprovenWebCapture(error) ? "unproven" : "failed";
            const message = (error instanceof Error ? error.message : String(error)).split(
              "\n",
            )[0]!;
            failed.push({ ...identity, status, error: message });
            console.error(`${status} ${capturePath(identity)}: ${message}`);
          }
          await manifest();
        }
      }),
    async () => {
      try {
        await manifest();
      } finally {
        await NodeFSP.unlink(lock);
      }
    },
    "Desktop capture and manifest cleanup both failed",
  );
  const count = (status: Failure["status"]) =>
    failed.filter((failure) => failure.status === status).length;
  console.log(
    `${captures.length} accepted, ${count("unavailable")} unavailable, ${count("unproven")} unproven, ${count("failed")} failed`,
  );
  if (count("failed")) process.exitCode = 1;
}

async function windowShot(
  session: DesktopSession,
  display: DesktopDisplay,
  pose: DesktopPose,
  includeDialogs: boolean,
) {
  const { bounds, minimum, visible, minimized } = await desktopWindowState(session);
  const [, small] = desktopSizes;
  if (
    !visible ||
    minimized ||
    bounds.width !== pose.width ||
    bounds.height !== pose.height ||
    minimum[0] !== small.width ||
    minimum[1] !== small.height
  )
    throw new Error("Electron window does not match the requested pose or shell minimum");
  return captureDesktopWindow(display, bounds, includeDialogs);
}

async function runDesktopBaseControl(
  scenario: DesktopCase,
  host: Host,
  launch: (run: (session: DesktopSession) => Promise<void>) => Promise<void>,
  shot: (session: DesktopSession) => Promise<DesktopPicture>,
  audit: Awaited<ReturnType<typeof hostAudit>>,
) {
  try {
    await launch(async (session) => {
      await waitForJoin(session);
      if (scenario.base === "joined") await joinTeam(session, host, scenario.as);
      try {
        await checkDesktopWitness(scenario.anchors, (anchor) =>
          checkAnchor(session.page, anchor, !scenario.native, true),
        );
      } catch (error) {
        if (isWitnessMismatch(error)) return;
        throw error;
      }
      if (scenario.native) {
        const transcript = await observeDesktopInk(await shot(session), scenario.ink, audit);
        if (!hasDesktopInk(transcript, scenario.ink)) return;
      }
      throw new UnprovenWebCapture({
        message: "The same witness passed on the base state before setup and steps",
      });
    });
  } catch (error) {
    if (isUnprovenWebCapture(error)) throw error;
    throw new UnprovenWebCapture({
      message: `Base control inconclusive: ${String(error).split("\n")[0]}`,
      cause: error,
    });
  }
  return { base: "rejected", unbranded: "rejected" } as const;
}

async function captureDesktopPose(input: {
  readonly host: Host;
  readonly scratch: string;
  readonly out: string;
  readonly brandCopy: string;
  readonly scenario: DesktopCase;
  readonly identity: CaptureIdentity;
  readonly pose: DesktopPose;
  readonly audit: Awaited<ReturnType<typeof hostAudit>>;
  readonly commit: string;
  readonly display: DesktopDisplay;
  readonly brand: SimBrand;
}): Promise<CaptureEntry> {
  const { host, scratch, out, brandCopy, scenario, identity, pose, audit, commit, display, brand } =
    input;
  const runtime = { scratch, brandCopy, origin: host.sim.web, display, ...pose };
  const shotOf = (session: DesktopSession) =>
    windowShot(session, display, pose, scenario.native === "dialog");
  const baseDevices =
    scenario.base === "joined" && scenario.as !== "owner"
      ? await disposableDevices(host, scenario.as)
      : undefined;
  const witnessControls = await withCleanup(
    () => runDesktopBaseControl(scenario, host, (run) => usingDesktop(runtime, run), shotOf, audit),
    async () => baseDevices?.close(),
    "Desktop base witness and device cleanup both failed",
  );
  const path = capturePath(identity);
  const stage = await NodeFSP.mkdtemp(NodePath.join(scratch, "desktop-pose-"));
  let prepared: Awaited<ReturnType<NonNullable<DesktopCase["prepare"]>>> = {};
  return withCleanup(
    async () => {
      prepared = (await scenario.prepare?.(host)) ?? {};
      return usingDesktop({ ...runtime, ...prepared }, async (session) => {
        if (!prepared.remembered) await waitForJoin(session);
        const extra = (await scenario.drive?.(session, host, prepared)) ?? [];
        const witness = await checkDesktopWitness(scenario.anchors, (anchor) =>
          checkAnchor(session.page, anchor, !scenario.native),
        );
        const actualPose = await session.page.evaluate(() => ({
          width: window.innerWidth,
          webTheme:
            location.protocol === "http:"
              ? document.documentElement.classList.contains("dark")
              : null,
          dark: matchMedia("(prefers-color-scheme: dark)").matches,
        }));
        const dark = pose.theme === "dark";
        if (
          actualPose.width !== pose.width ||
          actualPose.dark !== dark ||
          (actualPose.webTheme !== null && actualPose.webTheme !== dark)
        )
          throw new Error(
            `Electron renderer did not enter the requested pose: ${JSON.stringify(actualPose)}`,
          );
        await session.page.waitForFunction(
          () =>
            new Promise<boolean>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
            ),
          undefined,
          { timeout: 5_000 },
        );
        let picture = await shotOf(session);
        let ink = await observeDesktopInk(picture, scenario.ink, audit);
        if (scenario.native) {
          for (let attempt = 0; attempt < 11 && !hasDesktopInk(ink, scenario.ink); attempt++) {
            picture = await shotOf(session);
            ink = await observeDesktopInk(picture, scenario.ink, audit);
          }
        }
        assertDesktopInk(ink, scenario.ink);
        const { shot } = picture;
        await scenario.afterShot?.(session);
        const renderer = await session.page.screenshot({ scale: "css", caret: "hide" });
        const { kit, brandLeakCount } = await measureBrandedWeb(session.page, stage, renderer);
        const navigation = measureNavigation(kit.focus, false);
        if (navigation) throw new Error(navigation);
        const kitPath = NodePath.join(stage, "kit.json");
        const raw = JSON.parse(await NodeFSP.readFile(kitPath, "utf8")) as Record<string, unknown>;
        const designChecks = { version: 1, ...screenDesign(kit.design) };
        await writeJson(kitPath, {
          ...raw,
          surface: "desktop",
          window: { width: pose.width, height: pose.height },
          nativeFrame: { width: shot.readUInt32BE(16), height: shot.readUInt32BE(20) },
          artifacts: { ...(raw.artifacts as Record<string, string>), shot: "renderer.png" },
          designChecks,
        });
        await NodeFSP.rename(
          NodePath.join(stage, "shot.png"),
          NodePath.join(stage, "renderer.png"),
        );
        await NodeFSP.writeFile(NodePath.join(stage, "shot.png"), shot);
        const after = (await scenario.afterCapture?.(session, prepared)) ?? [];
        for (const file of await NodeFSP.readdir(stage))
          if (file.endsWith(".png") && file !== "shot.png")
            await audit(await NodeFSP.readFile(NodePath.join(stage, file)));
        const dest = await ensureOutsideProtected(NodePath.join(out, path));
        await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true });
        await NodeFSP.mkdir(dest);
        await NodeFSP.cp(stage, dest, { recursive: true });
        return {
          ...identity,
          commit,
          brand,
          brandLeakCount,
          witnessControls,
          status: "accepted",
          shot: `${path}/shot.png`,
          kit: `${path}/kit.json`,
          kitSummary: {
            findings: kit.findings.length,
            targets: kit.targets.targets.length,
            designFindings: designChecks.findings.length,
          },
          hostNameAudit: "passed",
          witness: [...witness, `pixels: ${scenario.ink}`, ...extra, ...after],
        };
      });
    },
    async () => {
      try {
        await prepared.close?.();
      } finally {
        await NodeFSP.rm(stage, { recursive: true, force: true });
      }
    },
    "Desktop capture and cleanup both failed",
  );
}

if (import.meta.main) await runDesktopCli(process.argv.slice(2));
