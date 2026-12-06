// @effect-diagnostics nodeBuiltinImport:off -- exercises the standalone capture and artifact comparison entry points.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { PNG } from "pngjs";
import { expect, it } from "vite-plus/test";
import {
  capturePath,
  compareRuns,
  type CaptureEntry,
  readManifest,
  validatedResumeEntries,
  writeJson,
  writeManifest,
} from "./manifest.ts";
import { completePoseClaims, coveragePairs } from "./coverage.ts";
import { motionNumbers, thumbnail } from "./motion-analysis.ts";
import { fixBrowserDate } from "./browser-clock.ts";
import { listScenarios, parsePhonePoses } from "./run.ts";
import { recipeRoleKey, webPriority } from "./web-priority.ts";
import type { CatalogueEntry, SimScenario } from "../types.ts";

it("chooses one owner recipe per state and prioritizes only the light role views", () => {
  const make = (id: string, as: SimScenario["as"], covers: ReadonlyArray<string>): SimScenario => ({
    id,
    title: id,
    covers,
    as,
    open: { web: "/kin" },
    settle: { text: "Example" },
  });
  const catalogue = [
    { id: "web.demo.normal", state: "empty", roles: ["owner", "co-owner"] },
    { id: "web.demo.read-only", state: "role:readonly", roles: ["owner", "co-owner", "lead"] },
  ].map((entry): CatalogueEntry => ({
    ...entry,
    surface: "web",
    roles: entry.roles as CatalogueEntry["roles"],
    screen: "Example",
    reach: "/kin",
    source: "",
    cause: "",
  }));
  const plan = webPriority(
    [
      make("also-owner", "owner", ["web.demo.normal"]),
      make("proven-owner", "owner", ["web.demo.normal"]),
      make("co-owner", "co-owner", ["web.demo.normal"]),
      make("lead-only", "lead", ["web.demo.read-only"]),
    ],
    catalogue,
    new Set([recipeRoleKey("proven-owner", "owner")]),
  );
  expect([...plan.owner]).toEqual([["web.demo.normal", "proven-owner"]]);
  expect(plan.tier("also-owner", "light")).toBe("remaining");
  expect(plan.tier("proven-owner", "dark")).toBe("owner");
  expect(plan.tier("co-owner", "light")).toBe("remaining");
  expect(plan.tier("lead-only", "light")).toBe("role-views");
  expect(plan.tier("lead-only", "dark")).toBe("remaining");
});

it("accepts a comma-separated subset of native poses, not browser sizes or empty selections", () => {
  expect([...parsePhonePoses("light-normal, dark-largest, light-normal")]).toEqual([
    "light-normal",
    "dark-largest",
  ]);
  expect(() => parsePhonePoses("light-390")).toThrow("Unknown phone pose");
  expect(() => parsePhonePoses("")).toThrow("Unknown phone pose");
});

it("discovers the ten runnable web examples with independent role and screen declarations", async () => {
  const examples = (await listScenarios()).filter(
    ({ source }) => NodePath.basename(source) === "examples",
  );
  expect(examples).toHaveLength(10);
  expect(new Set(examples.map(({ scenario }) => scenario.id)).size).toBe(10);
  expect(examples.every(({ scenario }) => scenario.open.web !== undefined)).toBe(true);
  expect(new Set(examples.map(({ scenario }) => scenario.as))).toEqual(
    new Set(["owner", "teammate"]),
  );
});

it("compares PNG pixels independently of kit values and never treats a pending kit as measured", async () => {
  await using tmp = await NodeFSP.mkdtempDisposable(NodePath.join(NodeOS.tmpdir(), "simcap-test-"));
  const make = async (run: string, pixel: number, kit: Record<string, unknown>) => {
    const item = {
      scenario: "demo",
      title: "Demo",
      as: "owner",
      covers: [],
      surface: "web",
      theme: "dark",
      size: 390,
    } as const;
    const path = capturePath(item);
    const dir = NodePath.join(tmp.path, run);
    const capture: CaptureEntry = {
      ...item,
      shot: `${path}/shot.png`,
      kit: `${path}/kit.json`,
      kitSummary: kit,
    };
    await NodeFSP.mkdir(NodePath.join(dir, path), { recursive: true });
    const png = new PNG({ width: 1, height: 1 });
    png.data.set([pixel, 0, 0, 255]);
    await NodeFSP.writeFile(NodePath.join(dir, capture.shot), PNG.sync.write(png));
    await writeJson(NodePath.join(dir, capture.kit), kit);
    await writeManifest(dir, {
      version: 1,
      commit: run,
      capturedAt: "",
      failed: [],
      captures: [capture],
    });
    return dir;
  };
  const a = await make("a", 10, { typography: { sizes: 1 } });
  const b = await make("b", 100, { typography: { sizes: 2 } });
  const c = await make("c", 100, { pending: true });
  expect((await compareRuns(a, b)).captures).toEqual([
    {
      capture: "demo/web-dark-390",
      status: "changed",
      pixelsChanged: 1,
      kitState: "measured",
      kitNumbersChanged: [{ path: "/typography/sizes", before: 1, after: 2 }],
    },
  ]);
  expect((await compareRuns(b, c)).captures[0]).toMatchObject({
    pixelsChanged: 0,
    kitState: "pending",
    kitNumbersChanged: null,
  });

  const manifest = await readManifest(a);
  const shot = NodePath.join(a, manifest.captures[0]!.shot);
  await NodeFSP.writeFile(shot, "not a PNG");
  await expect(validatedResumeEntries(a, manifest)).rejects.toThrow("invalid screenshot");
  await NodeFSP.unlink(shot);
  expect(await validatedResumeEntries(a, manifest)).toEqual([]);
});

it("separates first response, settling, a stalled gap, late layout and other long tasks", () => {
  const frames = [
    [0, 0],
    [30, 80],
    [145, 160],
    [390, 240],
  ].map(([at, px]) => ({
    at: at!,
    pixels: Buffer.alloc(thumbnail.width * thumbnail.height * 3, px!),
    file: `${at}.jpg`,
  }));
  expect(
    motionNumbers(
      frames,
      {
        inputs: [
          { at: 20, action: "tap", index: 0, type: "pointerdown", label: "Open", probeMs: 0 },
          { at: 405, action: "tap", index: 1, type: "pointerdown", label: "Save", probeMs: 0 },
        ],
        scroll: [],
        geometry: [],
        shifts: [{ at: 385, duration: 0, value: 0.1 }],
        longTasks: [
          { at: 55, duration: 90 },
          { at: 410, duration: 60 },
        ],
      },
      700,
      { width: 390, height: 844 },
    ),
  ).toMatchObject([
    {
      firstResponseMs: 10,
      settledMs: 125,
      burstFrames: 2,
      stalledFramesAtMs: [],
      lateChanges: [{ atMs: 370 }],
      lateLayoutShifts: [{ atMs: 365, value: 0.1 }],
      longTasks: [{ atMs: 35, duration: 90 }],
    },
    {
      firstResponseMs: null,
      settledMs: null,
      lateChanges: [],
      longTasks: [{ atMs: 5, duration: 60 }],
    },
  ]);
});

it("fixes only the display clock, preserving performance and native event timestamps", () => {
  const context = NodeVM.createContext({
    performance: { timeOrigin: 5000, now: () => 42 },
    Event: class Event {
      readonly timeStamp = 30;
    },
  });
  NodeVM.runInContext(fixBrowserDate(2000), context);
  const proof: unknown = NodeVM.runInContext(
    "[Date.now(), +new Date(), +new Date(1000), Date.parse('1970-01-01'), performance.timeOrigin, performance.now(), new Event().timeStamp]",
    context,
  );
  expect(proof).toEqual([2000, 2000, 1000, 0, 5000, 42, 30]);
});

it("seeds the same clock and ID stream namespace under different disposable instance names", async () => {
  await using root = await NodeFSP.mkdtempDisposable(
    NodePath.join(NodeOS.tmpdir(), "simcap-test-"),
  );
  for (const name of ["simcap-one", "simcap-two"]) {
    const starts = NodePath.join(root.path, name + ".json");
    const child = NodeChildProcess.spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `process.argv = [process.execPath, "/scripts/kin-verify.ts", "--instance", ${JSON.stringify(name)}, "up"];
      await import(${JSON.stringify(new URL("./preload.ts", import.meta.url).href)});
      process.stdout.write(process.argv[3]);`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          KIN_LOOKBOOK_EPOCH: "1906855500000",
          KIN_LOOKBOOK_ORIGIN: "0",
          KIN_LOOKBOOK_STARTS: starts,
        },
      },
    );
    expect(child.status, child.stderr).toBe(0);
    expect(child.stdout).toBe(name);
    expect(JSON.parse(await NodeFSP.readFile(starts, "utf8"))).toEqual({ up: 1 });
  }
});

it("only credits four witnessed poses from the same role, recipe and commit", () => {
  const capture = {
    scenario: "demo",
    title: "Demo",
    as: "owner",
    covers: ["web.demo.empty"],
    surface: "web",
    theme: "light",
    size: 390,
    commit: "original",
    shot: "shot.png",
    kit: "kit.json",
    kitSummary: {},
    baseline: "absent",
    proofCovers: ["web.demo.empty"],
    witness: ["Nothing left"],
    witnessKind: "state-specific",
    webVariant: "hosted",
    webBrand: "avalon-flow",
    expectedRules: ["empty"],
    ruleHits: { empty: 1 },
  } as const satisfies CaptureEntry;
  const poses = [
    capture,
    { ...capture, size: 1440 },
    { ...capture, theme: "dark" },
    { ...capture, theme: "dark", size: 1440 },
  ] as const;
  expect(completePoseClaims(poses.slice(0, 3))).toEqual([]);
  expect(completePoseClaims([...poses.slice(0, 3), { ...poses[3], commit: "another" }])).toEqual(
    [],
  );
  expect(
    completePoseClaims([...poses.slice(0, 3), { ...poses[3], ruleHits: { empty: 0 } }]),
  ).toEqual([]);
  const catalogue = [
    {
      id: "web.demo.empty",
      surface: "web",
      screen: "Demo",
      reach: "/",
      state: "empty",
      roles: ["owner", "teammate"],
      source: "",
      cause: "",
    },
  ] as const;
  const cover = coveragePairs(catalogue, [], poses, completePoseClaims(poses));
  expect(cover.map(({ role, complete }) => [role, complete])).toEqual([
    ["owner", 1],
    ["teammate", 0],
  ]);
  expect(cover[0]).toMatchObject({ stateSpecific: 4, settleText: 0, requiredRuleHits: 4 });
  expect(cover[1]).toMatchObject({ stateSpecific: 0, settleText: 0, requiredRuleHits: 0 });
});
