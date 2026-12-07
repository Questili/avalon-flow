import { expect, it } from "vite-plus/test";
import android from "./fixtures/android-chats.json" with { type: "json" };
import ios from "./fixtures/iphone-chats.json" with { type: "json" };
import { hasInstalledApp, matchesDeviceName, notificationLink, phoneAction } from "./phone.ts";
import { phoneGeometry, phoneTarget } from "./phone-geometry.ts";
import { commandPoint, validateSurface, type Args, type Input } from "./protocol.ts";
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

it("matches Android AVD names with spaces and short Android app labels", () => {
  expect(matchesDeviceName("android", "Kin Sim Android", "Kin_Sim_Android")).toBe(true);
  expect(matchesDeviceName("android", "Kin Sim Android", "Kin Sim Android")).toBe(true);
  expect(matchesDeviceName("ios", "iPhone 16", "iPhone_16")).toBe(false);
  expect(hasInstalledApp("android", ["Dev (com.gldroger.kin.dev)"], testApp)).toBe(true);
  expect(hasInstalledApp("android", [testApp], testApp)).toBe(true);
  expect(hasInstalledApp("ios", ["Dev (com.gldroger.kin.dev)"], testApp)).toBe(false);
  expect(hasInstalledApp("ios", ["Avalon Flow Dev (com.gldroger.kin.dev)"], testApp)).toBe(true);
});
