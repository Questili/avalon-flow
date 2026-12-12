// oxlint-disable effecttsgo/node-builtin-import -- phone fixture tests in isolated temp directories.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import sharp from "sharp";
import { expect, it } from "vite-plus/test";
import android from "./fixtures/android-chats.json" with { type: "json" };
import ios from "./fixtures/iphone-chats.json" with { type: "json" };
import type { AxSnapshot } from "../phone/connection.ts";
import { readLines, sessionPaths, type Truth } from "./journal.ts";
import { hasInstalledApp, matchesDeviceName, notificationLink, phoneAction } from "./phone.ts";
import {
  phoneComparisonPng,
  phoneGeometry,
  phoneStructure,
  phoneTarget,
} from "./phone-geometry.ts";
import { commandPoint, validateSurface, type Args, type Input } from "./protocol.ts";
import { recorder } from "./record.ts";
import { workerInput, words } from "./shell.ts";
import { resolveTemperament } from "./temperament.ts";

const testApp = "com.gldroger.kin.dev";
const scope = "kin-dev://kin/local-fixture/org_fixture";
const launchUrl = scope + "/chats";

const plan = (platform: "ios" | "android", command: Input["command"], ...args: Args) => {
  const input = { command, args };
  const tree = platform === "ios" ? ios : android;
  return phoneAction(
    input,
    commandPoint(input),
    phoneGeometry(platform, tree, tree.viewport),
    { platform, app: testApp, launchUrl, metroPort: 18673, eraseScript: "/tmp/private/erase.yaml" },
    tree,
  );
};

it("maps iPhone actions to the bound device CLI without dismissing the keyboard", () => {
  expect(plan("ios", "click", 70, 814)).toEqual([["press", "70", "814"]]);
  expect(plan("ios", "tap", 70, 814)).toEqual([["press", "70", "814"]]);
  expect(plan("ios", "long-press", 70, 814)).toEqual([["longpress", "70", "814", "650"]]);
  expect(plan("ios", "swipe", 50, 610, 60, 360)).toEqual([
    ["swipe", "50", "610", "60", "360", "--no-post-gesture-stabilization"],
  ]);
  expect(plan("ios", "back")).toEqual([["gesture", "pan", "1", "393", "310", "0", "450"]]);
  expect(plan("ios", "home-and-return")).toEqual([["home"], ["open", testApp]]);
  expect(plan("ios", "open-app")).toEqual([
    ["open", testApp, "--metro-port", "18673", "--relaunch"],
    ["open", testApp, "--launch-url", launchUrl, "--no-post-gesture-stabilization"],
  ]);
  expect(plan("ios", "type", "one line")).toEqual([["type", "one line"]]);
  expect(plan("ios", "key", "Return")).toEqual([["keyboard", "enter"]]);
  expect(plan("ios", "key", "Delete")).toEqual([
    ["replay", "/tmp/private/erase.yaml", "--maestro"],
  ]);
  expect(() => plan("ios", "swipe", 1, 2, 403, 80)).toThrow("outside the picture");
});

it("scales Android points to input pixels, gives scroll a gesture inset, and uses system Back", () => {
  expect(phoneGeometry("android", android, android.viewport).view).toEqual({
    width: 411,
    height: 914,
  });
  expect(plan("android", "tap", 50, 140)).toEqual([["press", "131", "368"]]);
  expect(plan("android", "scroll", 0, 900, 310)).toEqual([
    ["swipe", "63", "1596", "63", "782", "--no-post-gesture-stabilization"],
  ]);
  expect(plan("android", "back")).toEqual([["back", "--system"]]);
  expect(plan("android", "home-and-return")).toEqual([
    ["home"],
    ["open", testApp, "--no-test-ime"],
  ]);
  expect(plan("android", "key", "Delete")).toEqual([
    ["replay", "/tmp/private/erase.yaml", "--maestro", "--no-test-ime"],
  ]);
});

it("starts a long Android scroll above the gesture bar when no navigation node is reported", () => {
  const edgeToEdge = {
    ...android,
    nodes: android.nodes.filter(
      (node: { systemBar?: string; kind?: string }) =>
        node.systemBar !== "navigation" && node.kind !== "keyboard",
    ),
  };
  const input = { command: "scroll" as const, args: [200, 600, 1500] as Args };
  const [swipe] = phoneAction(
    input,
    commandPoint(input),
    phoneGeometry("android", edgeToEdge, edgeToEdge.viewport),
    { platform: "android", app: testApp, launchUrl, metroPort: 18673, eraseScript: "/tmp/e.yaml" },
    edgeToEdge,
  );
  const density = android.androidSnapshot.pixelDensity;
  expect(Number(swipe?.[2])).toBeLessThanOrEqual(android.viewport.height - 48 * density);
});

it("journals a recorded iPhone control and Android's actionable parent in logical points", () => {
  expect(phoneTarget(ios, "ios", ios.viewport, { x: 68, y: 815 })).toMatchObject({
    role: "button",
    enabled: true,
    name: "Chats",
    below44: false,
    box: { x: 33, y: 795, width: 82.39999999999999, height: 54 },
  });
  const { view } = phoneGeometry("android", android, android.viewport);
  expect(phoneTarget(android, "android", view, { x: 40, y: 140 })).toMatchObject({
    role: "button",
    enabled: false,
    name: "Android private AX label",
    below44: true,
    hitArea: 3200,
    box: { x: 24, y: 120, width: 80, height: 40 },
  });
  expect(phoneTarget(android, "android", view, { x: 40, y: 620 })).toBeNull();
  expect(phoneTarget(ios, "ios", ios.viewport, { x: 398, y: 2 })).toBeNull();
});

it("keeps notifications boss-only and within the isolated fixture", () => {
  expect(notificationLink(launchUrl, scope)).toBe(launchUrl);
  for (const link of [
    "https://example.com",
    scope + "/../pair",
    scope + "/chats?token=x",
    scope + "-other/chats",
  ])
    expect(() => notificationLink(link, scope)).toThrow("this seeded fixture");
  expect(() => workerInput(words(`open-notification "${launchUrl}"`))).toThrow(
    "Unknown hands command",
  );
  expect(() => validateSurface({ command: "tap", args: [1, 2] }, "web")).toThrow("web surface");
  expect(() => validateSurface({ command: "forward", args: [] }, "phone")).toThrow("phone surface");
  expect(resolveTemperament({ temperament: "hurried" }, "phone").announceWaits).toBe(8_000);
  expect(
    resolveTemperament({ temperament: "hurried", announceWaits: 0 }, "phone").announceWaits,
  ).toBe(0);
});

it("classifies responded, decoration-only, nothing, and slow delayed responses on phone fixtures", async () => {
  const parent = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "newcomer-phone-"));
  try {
    const paths = await sessionPaths(NodePath.join(parent, "phone-worker"));
    await NodeFSP.mkdir(paths.dir);
    await NodeFSP.mkdir(paths.truthDir);
    const view = { width: 402, height: 874 };
    const renderPhone = async (extraSvg = "") =>
      sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${view.width}" height="${view.height}">
            <rect width="${view.width}" height="${view.height}" fill="#ffffff"/>
            <rect x="33" y="795" width="82" height="54" fill="#e5e7eb"/>
            <rect x="140" y="795" width="82" height="54" fill="#e5e7eb"/>
            <rect x="247" y="795" width="82" height="54" fill="#d1d5db"/>
            <rect x="33" y="700" width="120" height="54" fill="#e5e7eb"/>
            ${extraSvg}
          </svg>`,
        ),
      )
        .png()
        .toBuffer();

    const baseTree: AxSnapshot = {
      viewport: view,
      nodes: [
        {
          type: "Application",
          label: "Avalon Flow Dev",
          enabled: true,
          hittable: false,
          ref: "e1",
          rect: { x: 0, y: 0, width: 402, height: 874 },
        },
        {
          type: "Button",
          label: "Work",
          enabled: true,
          hittable: true,
          ref: "e2",
          rect: { x: 33, y: 795, width: 82, height: 54 },
        },
        {
          type: "Button",
          label: "Focus Only",
          enabled: true,
          hittable: true,
          ref: "e3",
          rect: { x: 140, y: 795, width: 82, height: 54 },
        },
        {
          type: "Button",
          label: "Disabled Control",
          enabled: false,
          hittable: true,
          ref: "e4",
          rect: { x: 247, y: 795, width: 82, height: 54 },
        },
        {
          type: "Button",
          label: "Slow Save",
          enabled: true,
          hittable: true,
          ref: "e5",
          rect: { x: 33, y: 700, width: 120, height: 54 },
        },
      ],
    };

    let now = 0;
    let currentTree: AxSnapshot = baseTree;
    let currentPng = await renderPhone();
    let pendingSlowAt: number | null = null;

    const capture = recorder(
      paths,
      {
        view,
        unit: "pt",
        sampleAfterDispatch: true,
        look: async (_timeout, options) => {
          if (pendingSlowAt !== null && now >= pendingSlowAt) {
            pendingSlowAt = null;
            currentTree = {
              ...baseTree,
              nodes: [
                ...baseTree.nodes,
                {
                  type: "StaticText",
                  label: "Saved",
                  enabled: true,
                  hittable: false,
                  ref: "e9",
                  rect: { x: 40, y: 120, width: 100, height: 24 },
                },
              ],
            };
          }
          const comparisonPng = await phoneComparisonPng(
            currentPng,
            view,
            "ios",
            currentTree,
            1,
            options?.maskFocusBox,
          );
          return {
            png: currentPng,
            comparisonPng,
            structure: phoneStructure(currentTree, "ios", view),
            address: "http://127.0.0.1:10600",
            title: "Avalon Flow Dev",
          };
        },
        targetAt: async (point) => phoneTarget(currentTree, "ios", view, point),
        act: async (_input, point) => {
          if (!point) return;
          if (point.x === 70 && point.y === 820) {
            // Working button: updates AX tree with new content.
            currentTree = {
              ...baseTree,
              nodes: [
                ...baseTree.nodes,
                {
                  type: "StaticText",
                  label: "Work opened",
                  enabled: true,
                  hittable: false,
                  ref: "e8",
                  rect: { x: 40, y: 100, width: 120, height: 24 },
                },
              ],
            };
          } else if (point.x === 180 && point.y === 820) {
            // Focus-ring-only button: draws a border ring around button, no AX change.
            currentPng = await renderPhone(
              `<rect x="138" y="793" width="86" height="58" fill="none" stroke="#2563eb" stroke-width="4"/>`,
            );
          } else if (point.x === 280 && point.y === 820) {
            // Disabled-looking control: does nothing at all.
          } else if (point.x === 80 && point.y === 720) {
            // Slow response: arrives 600ms after tap.
            pendingSlowAt = now + 600;
          }
        },
        diagnostics: async () => ({ consoleErrors: [], failedRequests: [], ruleHits: null }),
      },
      {
        now: () => now,
        pause: async (ms) => {
          now += ms;
        },
      },
    );

    await capture({ command: "tap", args: [70, 820], expect: "Opens Work" });
    await capture({ command: "tap", args: [180, 820], expect: "Only draws a focus ring" });
    await capture({ command: "tap", args: [280, 820], expect: "Disabled button does nothing" });
    await capture({ command: "tap", args: [80, 720], expect: "Slow toast arrives after 600ms" });

    const [worked, focusOnly, nothing, slow] = await readLines<Truth>(paths.truth);
    expect(worked).toMatchObject({ outcome: "responded", changed: true, swallowedClick: false });
    expect(focusOnly).toMatchObject({
      outcome: "decoration-only",
      changed: false,
      swallowedClick: true,
    });
    expect(nothing).toMatchObject({ outcome: "nothing", changed: false, swallowedClick: true });
    expect(slow).toMatchObject({ outcome: "responded", changed: true, swallowedClick: false });
    expect(slow?.firstChangeMs).toBeGreaterThanOrEqual(600);
  } finally {
    await NodeFSP.rm(parent, { recursive: true, force: true });
  }
});

it("matches Android AVD names with spaces and short Android app labels", () => {
  expect(matchesDeviceName("android", "Kin Sim Android", "Kin_Sim_Android")).toBe(true);
  expect(matchesDeviceName("android", "Kin Sim Android", "Kin Sim Android")).toBe(true);
  expect(matchesDeviceName("ios", "iPhone 16", "iPhone_16")).toBe(false);
  expect(hasInstalledApp("android", ["Dev (com.gldroger.kin.dev)"], testApp)).toBe(true);
  expect(hasInstalledApp("android", [testApp], testApp)).toBe(true);
  expect(hasInstalledApp("ios", ["Dev (com.gldroger.kin.dev)"], testApp)).toBe(false);
  expect(hasInstalledApp("ios", ["Avalon Flow Dev (com.gldroger.kin.dev)"], testApp)).toBe(true);
});
