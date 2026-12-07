import { expect, it } from "vite-plus/test";
import { androidAxInPoints, androidDock, androidPhoneType, androidViewport } from "./android-ax.ts";
import {
  fixtureButton,
  hasFixtureAddress,
  phoneSession,
  type AxNode,
  type AxSnapshot,
} from "./connection.ts";
import { PhoneRecipeRefusal, planPhone } from "./plan.ts";
import { requirePhoneAppearance, requireRenderedWitness } from "./rendered-witness.ts";
import { androidPhoneLedger } from "./report.ts";
import {
  assertPhoneResume,
  pairingDeepLink,
  phoneLoopback,
  phoneMetroHost,
  phoneOpenFlags,
  phonePlatform,
} from "./platform.ts";
import { requireWitness } from "./witness.ts";
import { agentDevice } from "../capture/agent-device.ts";
import { BRAND_CACHE, brandCacheDirectory } from "../brand/copy.ts";
import { assertWireRule } from "../core/rules.ts";
import { phoneCase } from "../scenarios/chat-shell/phone.ts";
import { billBatchRule } from "./overrides/shell-a/collections.ts";
import storeUpdate from "../scenarios/chat-shell/phone/update/store.ts";
import agentPageGone from "../scenarios/other/agent-page-gone.ts";
import noHost from "../scenarios/other/no-host.ts";
import subscriptionsBusy from "../scenarios/other/subscriptions-busy.ts";
import type { SimScenario } from "../types.ts";

const app = "com.example.kin.dev";
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const node = (fields: Partial<AxNode>): AxNode => ({
  type: "android.view.View",
  ref: "e1",
  bundleId: app,
  rect: rect(20, 130, 250, 46),
  ...fields,
});
const snapshot = (nodes: readonly AxNode[]): AxSnapshot => ({
  nodes,
  appBundleId: app,
  viewport: { width: 1080, height: 2400 },
  androidSnapshot: { pixelDensity: 2.625 },
});

it("uses the chosen Android loopback without changing the iOS default", () => {
  expect(phonePlatform({})).toBe("ios");
  expect(phonePlatform({ KIN_SIM_PHONE_PLATFORM: "android" })).toBe("android");
  expect(() => phonePlatform({ KIN_SIM_PHONE_PLATFORM: "other" })).toThrow("ios or android");
  expect(phoneLoopback("ios")).toBe("127.0.0.1");
  expect(phoneMetroHost("android")).toBe("10.0.2.2");
  expect(phoneMetroHost("android", "127.0.0.1")).toBe("127.0.0.1");
  expect(() => phoneMetroHost("ios", "10.0.2.2")).toThrow("local loopback");
  expect(phoneOpenFlags("android")).toEqual(["--no-test-ime"]);
  const session = phoneSession({
    KIN_SIM_PHONE_PLATFORM: "android",
    KIN_SIM_PHONE_METRO_HOST: "127.0.0.1",
    KIN_SIM_AGENT_DEVICE: "/bound",
    KIN_SIM_PHONE_SCHEME: "kin-dev",
    KIN_SIM_METRO_PORT: "18186",
    KIN_SIM_APP_ID: app,
  });
  expect(session.platform).toBe("android");
  expect(session.link("kin")).toBe("kin-dev://kin");
});

it("changes the outer scheme of a verified fixture link and rejects the wrong fixture", () => {
  const cfg = { platform: "android" as const, scheme: "kin-dev" };
  const link =
    "t3code-dev://connections/new?pairingUrl=http%3A%2F%2F10.0.2.2%3A5020%2Fpair%23token%3Dfixture";
  expect(pairingDeepLink(link, cfg, 5020, true)).toBe(link.replace("t3code-dev:", "kin-dev:"));
  expect(() => pairingDeepLink(link, cfg, 5021, true)).toThrow("outside the named fixture");
  expect(() => pairingDeepLink(link, { ...cfg, platform: "ios" }, 5020, true)).toThrow(
    "outside the named fixture",
  );
});

it("accepts duplicate native nodes for one sign-out button only on Android", () => {
  const first = node({ label: "Sign out", kind: "button" });
  const duplicate = { ...first, ref: "e2" };
  expect(fixtureButton(snapshot([first, duplicate]), "Sign out", true)).toBe(first);
  expect(fixtureButton(snapshot([first, duplicate]), "Sign out", false)).toBeUndefined();
  expect(
    fixtureButton(snapshot([first, { ...duplicate, rect: rect(0, 0, 20, 20) }]), "Sign out", true),
  ).toBeUndefined();
  const composeButton = node({ index: 17, kind: "button" });
  const label = node({ index: 18, parentIndex: 17, kind: "text", label: "Sign out" });
  expect(fixtureButton(snapshot([composeButton, label]), "Sign out", true)).toBe(composeButton);
  expect(fixtureButton(snapshot([composeButton, label]), "Sign out", false)).toBeUndefined();
  expect(
    fixtureButton(
      snapshot([composeButton, { ...label, bundleId: "com.android.systemui" }]),
      "Sign out",
      true,
    ),
  ).toBeUndefined();
});

it("links Android's separate sign-out name and address to the same list row", () => {
  const name = "Ambermill Studio test host";
  const address = "10.0.2.2:15160";
  const nameNode = node({ label: name, parentIndex: 50 });
  const addressNode = node({ label: address, parentIndex: 50 });
  expect(hasFixtureAddress({ nodes: [nameNode, addressNode] }, name, address, true)).toBe(false);
  expect(hasFixtureAddress(snapshot([nameNode, addressNode]), name, address, true)).toBe(true);
  expect(
    hasFixtureAddress(
      snapshot([nameNode, { ...addressNode, parentIndex: 51 }]),
      name,
      address,
      true,
    ),
  ).toBe(false);
  expect(
    hasFixtureAddress(
      snapshot([nameNode, { ...nameNode, parentIndex: 51 }, addressNode]),
      name,
      address,
      true,
    ),
  ).toBe(false);
  expect(
    hasFixtureAddress(snapshot([node({ label: name + ", " + address })]), name, address, false),
  ).toBe(true);
});

it("uses Android role, text, resource ID and real viewport geometry", () => {
  const caption = node({ kind: "text", label: "The brief", identifier: `${app}:id/brief` });
  const underneath = node({ kind: "button", label: "Bottom row", rect: rect(20, 2315, 200, 52) });
  const status = node({
    bundleId: "com.android.systemui",
    systemBar: "status",
    rect: rect(0, 0, 1080, 64),
  });
  const tree = snapshot([caption, underneath, status]);
  const safe = { left: 0, right: 0, top: 48, bottom: 24 };
  expect(androidViewport(tree, safe)).toEqual({ left: 0, right: 1080, top: 126, bottom: 2337 });
  expect(androidPhoneType(caption, "StaticText")).toBe(true);
  expect(requireWitness(tree, { id: "brief", type: "StaticText", inViewport: true }, safe)).toBe(
    caption,
  );
  expect(() => requireWitness(tree, { text: "Bottom row", inViewport: true }, safe)).toThrow(
    "No visible",
  );
  expect(() => requireWitness(tree, { text: "The brief", minimumHeight: 20 })).toThrow(
    "No visible",
  );
  const normalized = androidAxInPoints(tree, { width: 411.428, height: 914.285 });
  expect(normalized.viewport.width).toBe(411.428);
  expect(normalized.nodes[0]?.rect?.height).toBe(46 / 2.625);
});

it("rejects a visible app witness behind an Android permission dialog", () => {
  const visible = node({ label: "The brief" });
  const permission = node({ bundleId: "com.google.android.permissioncontroller", label: "Allow" });
  expect(() => requireWitness(snapshot([visible, permission]), { text: "The brief" })).toThrow(
    "Android system UI",
  );
  expect(
    requireWitness(snapshot([visible, { ...permission, visibleToUser: false }]), {
      text: "The brief",
    }),
  ).toEqual(visible);
});

it("checks Android text even when the same node has a different accessibility label", () => {
  const prompt = node({ label: "Draft", text: "Final proof ready" });
  const tree = snapshot([prompt]);
  expect(requireWitness(tree, { text: "proof ready" })).toEqual(prompt);
  expect(() => requireWitness(tree, { text: "Draft", absentText: "proof ready" })).toThrow(
    "Phone witness still shows: proof ready",
  );
});

it("detects the shared Android dock using tab children", () => {
  const dock = node({ index: 10, rect: rect(0, 2127, 1080, 210) });
  const children = ["Chats", "Tasks"].map((label, index) =>
    node({ index, label, kind: "text", parentIndex: 10, rect: rect(index * 220, 2253, 87, 42) }),
  );
  const tree = snapshot([
    dock,
    ...children,
    node({ label: "Settled", rect: rect(10, 1200, 60, 50) }),
  ]);
  expect(androidDock(tree)).toEqual(dock.rect);
  expect(requireWitness(tree, { type: "TabBar" }).rect).toEqual(dock.rect);
  expect(requireWitness(tree, { text: "Settled", aboveDock: true }).label).toBe("Settled");
  expect(androidDock(snapshot([dock, children[0]!]))).toBeUndefined();
  const scenario = phoneCase("phone.home.docked");
  const android = planPhone(scenario, "kin-dev", "android");
  expect(requireWitness(tree, android.witness).rect).toEqual(dock.rect);
  expect(planPhone(scenario, "kin-dev", "ios").witness).toMatchObject({
    text: "Tasks",
    type: "Button",
  });
});

it("refuses Android-only gaps during planning without restricting the iOS plan", () => {
  const recipe: SimScenario = {
    id: "fixture",
    title: "Fixture",
    as: "owner",
    covers: [],
    open: { phone: "kin" },
    settle: { text: "Visible" },
  };
  expect(planPhone(recipe, "kin-dev", "android").witness).toEqual({ text: "Visible" });
  expect(() => planPhone({ ...recipe, timeZone: "UTC" }, "kin-dev", "android")).toThrow(
    PhoneRecipeRefusal,
  );
  expect(() =>
    planPhone({ ...recipe, steps: [{ do: "tap", target: "css:button" }] }, "kin-dev", "android"),
  ).toThrow("no Android device equivalent");
  expect(planPhone({ ...recipe, timeZone: "UTC" }, "kin-dev").scenario.timeZone).toBe("UTC");
  for (const [open, settle, reason] of [
    [{}, recipe.settle, "No phone route"],
    [{ phone: "Open the Tasks list" }, recipe.settle, "No executable native deep link"],
    [recipe.open, { ms: 0 }, "No scenario-specific on-screen witness"],
  ] as const) {
    expect(() => planPhone({ ...recipe, open, settle }, "kin-dev", "android")).toThrow(
      expect.objectContaining({
        _tag: "PhoneRecipeRefusal",
        message: expect.stringContaining(reason),
      }),
    );
    expect(() => planPhone({ ...recipe, open, settle }, "kin-dev")).toThrow(reason);
  }
});

it("uses the store link and button for the platform without opening the link", () => {
  for (const [platform, label, store] of [
    ["ios", "Open the App Store", "https://apps.apple.com/"],
    ["android", "Open Google Play", "https://play.google.com/"],
  ] as const) {
    const plan = planPhone(storeUpdate, "kin-dev", platform);
    expect(plan.witness).toMatchObject({ text: label, inViewport: true });
    expect(plan.scenario.rules?.[0]?.action).toMatchObject({
      kind: "replace",
      value: { link: expect.stringContaining(store) },
    });
    expect(plan.steps).toEqual([]);
  }
});

it("refuses the unmeasurable Android avatar host and keeps it as an iPhone witness", () => {
  for (const [id, refusal, ios] of [
    ["phone.avatar.kinds", "no verified avatar host", { host: "RNSVGPath" }],
    ["phone.chat.bar-working", "no measurable KinFitted avatar host", { component: "KinFitted" }],
  ] as const) {
    const scenario = phoneCase(id);
    expect(() => planPhone(scenario, "kin-dev", "android")).toThrow(refusal);
    expect(planPhone(scenario, "kin-dev", "ios").witness.rendered).toEqual(ios);
  }
});

it("requires the simulated read failure alongside Android's rendered copy", () => {
  for (const [scenario, androidText, iosText] of [
    [noHost, "Avalon Flow isn't on that computer", "No server with Avalon Flow"],
    [
      subscriptionsBusy,
      "Couldn't load subscriptions",
      "Couldn't load subscriptions. Avalon Flow isn't answering right now. Try again in a moment.",
    ],
  ] as const) {
    const android = planPhone(scenario, "kin-dev", "android");
    expect(android.witness).toMatchObject({ text: androidText, inViewport: true });
    expect(android.ruleHits).toEqual(scenario.rules?.map(({ id }) => id));
    const ios = planPhone(scenario, "kin-dev", "ios");
    expect(ios.witness).toMatchObject({ text: iosText });
    expect(ios.ruleHits).toBeUndefined();
  }
  expect(planPhone(agentPageGone, "kin-dev", "android").witness).toEqual({
    text: "That isn't there any more.",
    inViewport: true,
    scroll: "down",
  });
  expect(planPhone(agentPageGone, "kin-dev", "ios").witness).toMatchObject({
    text: "That isn't there any more.",
    inViewport: true,
    scroll: "down",
    alongside: [{ text: "Couldn't load this agent", exact: true, inViewport: true }],
  });
});

it("sends encoded attention fixtures through the simulator rule validator", () => {
  for (const id of [
    "phone.attention.aside-note",
    "phone.attention.aside-liftable",
    "phone.attention.item",
    "phone.attention.item-no-open",
  ]) {
    for (const platform of ["ios", "android"] as const) {
      const rules = planPhone(phoneCase(id), "kin-dev", platform).scenario.rules;
      expect(rules?.some(({ match }) => match.method === "kin.pulse.subscribe")).toBe(true);
      for (const rule of rules ?? []) expect(() => assertWireRule(rule)).not.toThrow();
    }
  }
});

it("sends an open draft expense through the bill-batch fixture", () => {
  const rule = billBatchRule("kin-default-owner", "sim-finance-chat", false, "CAD");
  expect(() => assertWireRule(rule)).not.toThrow();
  expect(rule.action).toMatchObject({
    kind: "replace",
    value: {
      bills: expect.arrayContaining([
        expect.objectContaining({
          read: expect.objectContaining({ currency: "CAD", date: "2026-12-06" }),
          expense: expect.objectContaining({ state: "open" }),
        }),
      ]),
    },
  });
  const dismissed = billBatchRule("kin-default-owner", "sim-finance-chat", true, "CAD");
  expect(() => assertWireRule(dismissed)).not.toThrow();
  expect(dismissed.action).toMatchObject({ kind: "replace", value: { bills: [] } });
});

it("checks the requested Android theme and font multiplier on the rendered tree", () => {
  const dark = { theme: "dark", screen: { fontScale: 3.2 } };
  expect(() => requirePhoneAppearance(dark, "dark", "largest", "android")).not.toThrow();
  expect(() => requirePhoneAppearance(dark, "light", "largest", "android")).toThrow("light");
  expect(() => requirePhoneAppearance(dark, "dark", "normal", "android")).toThrow("normal");
  const scale2 = { theme: "light", screen: { fontScale: 2 } };
  expect(() => requirePhoneAppearance(scale2, "light", "largest", "android")).not.toThrow();
  expect(() => requirePhoneAppearance(scale2, "light", "largest", "ios")).toThrow("largest");
});

it("checks the Android Fabric spinner at its actual rendered bounds", () => {
  const visible = rect(4, 50, 25, 25);
  const tree = {
    safeAreaFrame: rect(0, 0, 400, 800),
    safeArea: { top: 40, left: 0, right: 0, bottom: 24 },
    nodes: [{ host: "AndroidProgressBar", rect: visible }],
  };
  const spinner = { host: "ActivityIndicatorView" };
  expect(requireRenderedWitness(tree, spinner, "android")).toBe(visible);
  expect(() => requireRenderedWitness(tree, spinner, "ios")).toThrow("No visible");
  expect(() =>
    requireRenderedWitness(
      { ...tree, safeArea: { ...tree.safeArea, top: 80 } },
      spinner,
      "android",
    ),
  ).toThrow("No visible");
});

it("checks a visible Expo Compose spinner through its measured progressbar wrapper", () => {
  const progressbar = { id: 1, host: "RCTView", role: "progressbar", rect: rect(4, 50, 25, 25) };
  const composeHost = { id: 2, parent: 1, host: "ViewManagerAdapter_ExpoUI_HostView" };
  const spinnerHost = {
    parent: 2,
    host: "ViewManagerAdapter_ExpoUI_LoadingIndicatorView",
    rect: null,
  };
  const tree = {
    safeAreaFrame: rect(0, 0, 400, 800),
    safeArea: { top: 40, left: 0, right: 0, bottom: 24 },
    nodes: [progressbar, composeHost, spinnerHost],
  };
  const witness = { host: "ActivityIndicatorView" };
  expect(requireRenderedWitness(tree, witness, "android")).toEqual(progressbar.rect);
  expect(() =>
    requireRenderedWitness({ ...tree, nodes: [progressbar, composeHost] }, witness, "android"),
  ).toThrow("No visible");
  expect(() =>
    requireRenderedWitness(
      { ...tree, nodes: [progressbar, composeHost, { ...spinnerHost, hidden: true }] },
      witness,
      "android",
    ),
  ).toThrow("No visible");
});

it("keeps separate phone platform and renderer evidence when resuming", () => {
  const clean = {
    surface: "phone",
    phonePlatform: "android",
    timing: { renderer: "SwiftShader" },
    hostNameAudit: "passed",
  } as const;
  expect(() => assertPhoneResume("android", "SwiftShader", true, [clean])).not.toThrow();
  expect(() => assertPhoneResume("ios", "unverified", false, [clean])).toThrow("same platform");
  expect(() => assertPhoneResume("android", "host", true, [clean])).toThrow("same platform");
  expect(() => assertPhoneResume("ios", "unverified", false, [{ surface: "phone" }])).not.toThrow();
});

it("opens Android with the real keyboard and prefers the actionable node over duplicate text", async () => {
  const calls: string[][] = [];
  const device = agentDevice(
    ["/bound"],
    app,
    async (_, args) => {
      calls.push([...args]);
      return snapshot([
        node({ kind: "text", label: "Settings" }),
        node({ kind: "button", label: "Settings", visibleToUser: false, ref: "e3" }),
        node({ kind: "button", label: "Settings", bundleId: "com.android.systemui", ref: "e4" }),
        node({ kind: "button", text: "Settings", ref: "e2" }),
      ]);
    },
    "android",
  );
  await device.open("kin-dev://kin");
  await device.tap("ax-contains:Settings");
  expect(calls).toEqual([
    ["open", app, "kin-dev://kin", "--no-test-ime", "--json"],
    ["snapshot", "--json"],
    ["press", "@e2", "--json"],
  ]);
});

it("waits once for an Android label when the first native snapshot misses it", async () => {
  const calls: string[][] = [];
  let ready = false;
  const device = agentDevice(
    ["/bound"],
    app,
    async (_, args) => {
      calls.push([...args]);
      if (args[0] === "wait") ready = true;
      if (args[0] === "snapshot") {
        return snapshot(ready ? [node({ label: "Check the proof" })] : []);
      }
      return undefined;
    },
    "android",
  );
  await device.longpress!("ax-contains:Check the proof");
  expect(calls).toEqual([
    ["snapshot", "--json"],
    ["wait", "text", "Check the proof", "5000", "--json"],
    ["snapshot", "--json"],
    ["longpress", "@e1", "650", "--json"],
  ]);
});

it("allows a local absolute brand cache and keeps the existing default", () => {
  expect(brandCacheDirectory()).toBe(BRAND_CACHE);
  expect(brandCacheDirectory("/some/../cache")).toBe("/cache");
  expect(() => brandCacheDirectory("relative")).toThrow("must be absolute");
});

it("reports accepted and refused Android poses with renderer-qualified timings", () => {
  const pose = {
    surface: "phone",
    phonePlatform: "android",
    theme: "light",
    size: "normal",
    scenario: "proof",
    title: "Proof",
    as: "owner",
    covers: [],
  } as const;
  const timing = { renderer: "SwiftShader", milliseconds: 2040 };
  const report = androidPhoneLedger({
    version: 1,
    commit: "fixture",
    capturedAt: "2026-12-06",
    captures: [{ ...pose, shot: "shot.png", kit: "kit.json", kitSummary: {}, timing }],
    failed: [{ ...pose, theme: "dark", refused: true, error: "An Android limit", timing }],
  });
  expect(report).toContain("1 accepted, 1 refused, 0 failed.");
  expect(report).toContain("Accepted | SwiftShader | 2.04 s");
  expect(report).toContain("Refused | SwiftShader | 2.04 s | An Android limit");
});
