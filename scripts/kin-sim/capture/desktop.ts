// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalDate:off -- writes an isolated desktop capture run.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import { gitHead, instanceOf, isInside, readState, ROOT } from "../../kin-verify/instance.ts";
import { readCatalogue } from "../catalogue/index.ts";
import { measure } from "../kit/web/measure.ts";
import { scorecard } from "../kit/web/review.ts";
import {
  desktopCases,
  desktopUnavailable,
  supplementalDesktopEntries,
  type DesktopCase,
} from "../scenarios/desktop/matrix.ts";
import type { CaptureEntry, CaptureIdentity, CaptureManifest, KitFile, Theme } from "../types.ts";
import {
  brandedDesktop,
  desktopBrand,
  desktopScratch,
  loopbackOrigin,
  usingDesktop,
} from "./desktop-runtime.ts";
import { hostAudit, requireFreeDisk } from "./host-audit.ts";
import { withCleanup } from "./lifecycle.ts";
import { readHost, type Host } from "./host.ts";
import { capturePath, ensureOutsideProtected, writeJson, writeManifest } from "./manifest.ts";
import { checkAnchor } from "./web-actions.ts";

const widths = [
  { width: 1120, height: 760 },
  { width: 640, height: 660 },
] as const;
const themes = ["light", "dark"] as const;
const poses = themes.flatMap((theme) => widths.map((size) => ({ ...size, theme })));
type DesktopPose = { readonly width: number; readonly height: number; readonly theme: Theme };
type Failure = CaptureManifest["failed"][number] & { readonly status: "unavailable" | "failed" };
type Proof = CaptureEntry & { readonly brand: typeof desktopBrand };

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

export function assertDesktopInk(transcript: string, witness: string) {
  const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const needle = normalized(witness);
  if (needle.length < 6 || !normalized(transcript).includes(needle))
    throw new Error(`State witness not painted in the screenshot: ${witness}`);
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
          brand: desktopBrand,
          status: scenario ? "planned" : "unavailable",
          ...(scenario
            ? { witness: scenario.anchors, ink: scenario.ink }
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
      "Use --plan here. Real Electron launch needs --execute-on-isolated-desktop and a dedicated GUI session.",
    );
  const name = values.instance ?? values["reuse-instance"] ?? instance;
  if (!name || name === "default" || !values.out || !values.scratch || !values["brand-copy"])
    throw new Error(
      "Desktop capture requires a named simulator, --out, --scratch and --brand-copy",
    );
  const selectedPoses = values.pose
    ? poses.filter(({ theme, width }) => `${theme}-${width}` === values.pose)
    : poses;
  if (!selectedPoses.length) throw new Error("Unknown desktop pose; try light-1120 or dark-640");

  const out = await ensureOutsideProtected(values.out);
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
  loopbackOrigin(host.sim.web);
  loopbackOrigin(host.sim.server);
  loopbackOrigin(host.sim.control);
  const state = await host.sim.state();
  if (
    state.instance !== name ||
    state.mode !== "live" ||
    state.offlineUntil !== null ||
    state.tape.recording
  )
    throw new Error("Desktop capture needs the named simulator live, online and not recording");
  const audit = await hostAudit();

  await NodeFSP.mkdir(out, { recursive: true });
  if ((await NodeFSP.readdir(out)).length) throw new Error("Desktop run output must be empty");
  const runMarker = await NodeFSP.open(NodePath.join(out, ".kin-sim-desktop-run"), "wx", 0o600);
  await runMarker.close();
  const lock = NodePath.join(scratch, ".kin-sim-desktop.lock");
  await NodeFSP.writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });

  const commit = gitHead();
  const capturedAt = new Date().toISOString();
  const captures: Proof[] = [];
  const failed: Failure[] = [];
  const manifest = () => writeManifest(out, { version: 1, commit, capturedAt, captures, failed });
  await withCleanup(
    async () => {
      for (const entry of selected) {
        for (const pose of selectedPoses) {
          const { scenario } = entry;
          const identity: CaptureIdentity = {
            scenario: entry.id,
            title: scenario?.title ?? entry.screen,
            as: scenario?.as ?? entry.roles[0] ?? "owner",
            covers: [entry.id],
            screen: entry.screen,
            state: entry.state,
            surface: "desktop",
            theme: pose.theme,
            size: pose.width,
          };
          if (!scenario) {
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
                scenario,
                identity,
                pose,
                audit,
                commit,
              }),
            );
            console.log(`captured ${capturePath(identity)}`);
          } catch (error) {
            // Subsequent Playwright call-log lines may include one-time fixture invites.
            const message = (error instanceof Error ? error.message : String(error)).split(
              "\n",
            )[0]!;
            failed.push({ ...identity, status: "failed", error: message });
            console.error(`failed ${capturePath(identity)}: ${message}`);
          }
          await manifest();
        }
      }
    },
    async () => {
      try {
        await manifest();
      } finally {
        await NodeFSP.unlink(lock);
      }
    },
    "Desktop capture and manifest cleanup both failed",
  );
  console.log(
    `${captures.length} captured, ${failed.filter(({ status }) => status === "unavailable").length} unavailable, ${failed.filter(({ status }) => status === "failed").length} failed`,
  );
  if (failed.some(({ status }) => status === "failed")) process.exitCode = 1;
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
}): Promise<Proof> {
  const { host, scratch, out, brandCopy, scenario, identity, pose, audit, commit } = input;
  const path = capturePath(identity);
  const stage = await NodeFSP.mkdtemp(NodePath.join(scratch, "desktop-pose-"));
  let prepared: Awaited<ReturnType<NonNullable<DesktopCase["prepare"]>>> = {};
  return withCleanup(
    async () => {
      prepared = (await scenario.prepare?.(host)) ?? {};
      return usingDesktop(
        {
          scratch,
          brandCopy,
          origin: host.sim.web,
          ...pose,
          ...prepared,
        },
        async (session) => {
          const extra = (await scenario.drive?.(session, host, prepared)) ?? [];
          const witness = await checkDesktopWitness(scenario.anchors, (anchor) =>
            checkAnchor(session.page, anchor),
          );
          const actualPose = await session.page.evaluate(() => ({
            width: window.innerWidth,
            dark: matchMedia("(prefers-color-scheme: dark)").matches,
          }));
          if (actualPose.width !== pose.width || actualPose.dark !== (pose.theme === "dark"))
            throw new Error("Electron renderer did not enter the requested width and theme");
          await session.page.waitForFunction(
            () =>
              new Promise<boolean>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
              ),
            undefined,
            { timeout: 5_000 },
          );
          const shot = await session.page.screenshot({ scale: "css", caret: "hide" });
          await audit(shot, (ink) => assertDesktopInk(ink, scenario.ink));
          await measure(session.page, stage, { shot });
          const kitPath = NodePath.join(stage, "kit.json");
          const kit = JSON.parse(await NodeFSP.readFile(kitPath, "utf8")) as KitFile;
          await writeJson(kitPath, { ...kit, surface: "desktop", brand: desktopBrand });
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
            brand: desktopBrand,
            shot: `${path}/shot.png`,
            kit: `${path}/kit.json`,
            kitSummary: scorecard(kit.findings ?? []),
            hostNameAudit: "passed",
            witness: [...witness, `pixels: ${scenario.ink}`, ...extra, ...after],
          };
        },
      );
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
