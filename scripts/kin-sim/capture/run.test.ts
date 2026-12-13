// oxlint-disable effecttsgo/node-builtin-import -- exercises the standalone capture and artifact comparison entry points.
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
  writeJson,
  writeManifest,
} from "./manifest.ts";
import { motionNumbers, thumbnail } from "./motion-analysis.ts";
import { fixBrowserDate } from "./browser-clock.ts";
import { brandState } from "../brand/state.ts";
import {
  assertReusableCaptureBrand,
  listScenarios,
  parsePhonePoses,
  parseWebPoses,
  preflightPhone,
} from "./run.ts";

it("accepts a comma-separated subset of native poses, not browser sizes or empty selections", () => {
  expect([...parsePhonePoses("light-normal, dark-largest, light-normal")]).toEqual([
    "light-normal",
    "dark-largest",
  ]);
  expect(() => parsePhonePoses("light-390")).toThrow("Unknown phone pose");
  expect(() => parsePhonePoses("")).toThrow("Unknown phone pose");
});

it("rejects implicit stock and unknown web build reuse, even with the same source commit", () => {
  const commit = "a".repeat(40);
  const branded = brandState(commit, "web", "b".repeat(64));
  const stock = brandState(commit, "web");
  expect(() => assertReusableCaptureBrand(branded, {})).not.toThrow();
  expect(() => assertReusableCaptureBrand(stock, {})).toThrow("no Avalon Flow web brand receipt");
  expect(() => assertReusableCaptureBrand(undefined, {})).toThrow(
    "no Avalon Flow web brand receipt",
  );
  expect(() => assertReusableCaptureBrand(stock, { unbranded: true })).not.toThrow();
  expect(() => assertReusableCaptureBrand(branded, { unbranded: true })).toThrow(
    "needs an instance started",
  );
  expect([...parseWebPoses("dark-390,light-1440,dark-390")]).toEqual(["dark-390", "light-1440"]);
  expect(() => parseWebPoses("light-normal")).toThrow("Unknown web pose");
});

it("does not require a web build receipt for a native-only capture", () => {
  expect(() => assertReusableCaptureBrand(undefined, { surface: "phone" })).not.toThrow();
  expect(() => assertReusableCaptureBrand(undefined, { surface: "web" })).toThrow(
    "no Avalon Flow web brand receipt",
  );
});

it("classifies native timing gaps before capture using the selected platform", () => {
  const scenario = {
    id: "timed-phone",
    title: "Timed phone pose",
    as: "owner",
    covers: [],
    open: { phone: "kin" },
    settle: { text: "Visible" },
    timeZone: "UTC",
  } as const;
  expect(() => preflightPhone(scenario, "kin-dev")).toThrow("Hermes clock adapter");
  expect(() => preflightPhone(scenario, "kin-dev", "android")).toThrow(
    expect.objectContaining({
      _tag: "PhoneRecipeRefusal",
      message: expect.stringContaining("Android has no fixture clock or locale adapter"),
    }),
  );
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
});

it("separates release response, settling, late layout and other long tasks", () => {
  const frames = [
    [0, 0],
    [30, 80],
    [145, 160],
    [390, 240],
  ].map(([at, px]) => ({
    at: at!,
    pixels: Buffer.alloc(thumbnail.width * thumbnail.height * 3, px!),
  }));
  expect(
    motionNumbers(
      frames,
      {
        inputs: [
          { at: 20, action: "tap", index: 0, type: "pointerdown", label: "Open", probeMs: 0 },
          { at: 25, action: "tap", index: 0, type: "pointerup", label: "Open", probeMs: 0 },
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
      firstResponseMs: 5,
      firstVisual: { observedIntervalMs: [0, 5] },
      settledMs: 125,
      burstFrames: 2,
      stalledFramesAtMs: [],
      lateChanges: [{ atMs: 370 }],
      layoutShifts: [{ atMs: 365, value: 0.1 }],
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

it("anchors the browser calendar without stopping the app's Date-based deadlines", () => {
  let now = 1000;
  class TestDate extends Date {
    static override now() {
      return now;
    }
  }
  const context = NodeVM.createContext({ Date: TestDate });
  const source = fixBrowserDate(2000, now);
  NodeVM.runInContext(source, context);
  const deadline: unknown = NodeVM.runInContext("Date.now() + 150", context);
  expect(deadline).toBe(2150);
  now = 1150;
  expect(NodeVM.runInContext("Date.now() >= 2150 && +new Date() === 2150", context)).toBe(true);
  const reloaded = NodeVM.createContext({ Date: TestDate });
  NodeVM.runInContext(source, reloaded);
  expect(NodeVM.runInContext("Date.now()", reloaded)).toBe(2150);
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
