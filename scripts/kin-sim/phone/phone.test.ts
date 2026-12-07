import { expect, it } from "vite-plus/test";
import { agentDevice } from "../capture/agent-device.ts";
import { brandedIPhone, phoneBuild, requireBrandedIPhone } from "./build.ts";
import { phoneSession } from "./connection.ts";
import { assertPhoneResume } from "./platform.ts";
import { useJavaScriptBundle } from "./metro-manifest.ts";
import { planPhone, phoneRole } from "./plan.ts";
import { requireRenderedAction, requireRenderedWitness } from "./rendered-witness.ts";
import { requireUnobscuredPhoneWitness, requireWitness } from "./witness.ts";
import type { SimScenario } from "../types.ts";

const scenario: SimScenario = {
  id: "test",
  title: "Fixture",
  as: "owner",
  covers: [],
  open: { phone: "kin/{environmentId}/{orgId}/scheduled" },
  settle: { text: "Nothing scheduled yet" },
};

it("rejects prose, external links, and idle without a scenario witness", () => {
  for (const route of ["Home → Chats", "https://example.com/kin", "kin/join · steps"])
    expect(() => planPhone({ ...scenario, open: { phone: route } }, "test-dev")).toThrow(
      "No executable",
    );
  expect(() => planPhone({ ...scenario, settle: "idle" }, "test-dev")).toThrow(
    "No scenario-specific",
  );
  expect(planPhone(scenario, "test-dev").witness).toEqual({ text: "Nothing scheduled yet" });
});

it("accepts the state witness only on a measured non-application node", () => {
  const text = "Nothing scheduled yet";
  const rect = { x: 30, y: 200, width: 140, height: 20 };
  const visible = { type: "StaticText", label: text, ref: "e1", rect };
  expect(() => requireWitness({ nodes: [visible] }, { text })).not.toThrow();
  expect(() => requireWitness({ nodes: [{ ...visible, type: "Application" }] }, { text })).toThrow(
    "No visible phone witness",
  );
  expect(() =>
    requireWitness({ nodes: [{ ...visible, rect: { ...rect, height: 0 } }] }, { text }),
  ).toThrow("No visible phone witness");
  const dock = { ref: "dock", type: "TabBar", rect: { x: 8, y: 791, width: 382, height: 83 } };
  expect(() => requireWitness({ nodes: [visible, dock] }, { text, aboveDock: true })).not.toThrow();
  expect(() =>
    requireWitness(
      { nodes: [{ ...visible, rect: { ...rect, y: 810 } }, dock] },
      { text, aboveDock: true },
    ),
  ).toThrow("No visible phone witness");
});

it("keeps Metro bundle parameters except bytecode and rejects non-local assets", () => {
  const manifest = {
    launchAsset: {
      url: "http://127.0.0.1:18176/index.bundle?platform=ios&transform.bytecode=1&dev=true",
    },
  };
  expect(useJavaScriptBundle(manifest, 18176).launchAsset.url).toEqual(
    "http://127.0.0.1:18176/index.bundle?platform=ios&dev=true",
  );
  expect(manifest.launchAsset.url).toContain("transform.bytecode=1");
  expect(() => useJavaScriptBundle(manifest, 18177)).toThrow("not on the requested loopback");
});

it("checks content frames against the navigation bar, keyboard and dock", () => {
  const screen = [
    { type: "Application", ref: "root", rect: { x: 0, y: 0, width: 402, height: 874 } },
    { type: "NavigationBar", ref: "bar", rect: { x: 0, y: 62, width: 402, height: 54 } },
    { type: "Keyboard", ref: "keyboard", rect: { x: 0, y: 570, width: 402, height: 304 } },
    { type: "TabBar", ref: "dock", rect: { x: 8, y: 790, width: 386, height: 75 } },
  ];
  const text = "Update pending";
  const item = (y: number) => ({
    ref: "pending",
    type: "StaticText",
    label: text,
    rect: { x: 30, y, width: 125, height: 24 },
  });
  const witness = { text, inViewport: true } as const;
  expect(requireWitness({ nodes: [...screen, item(300)] }, witness).ref).toBe("pending");
  for (const y of [-40, 93, 560, 800, 900]) {
    expect(() => requireWitness({ nodes: [...screen, item(y)] }, witness)).toThrow(
      "No visible phone witness",
    );
  }
  expect(() => requireWitness({ nodes: [screen[0]!, screen[3]!, item(800)] }, witness)).toThrow(
    "No visible phone witness",
  );
});

it("requires the visible host for an AX-hidden loading strip", () => {
  const witness = { host: "RCTView", component: "LoadingStrip" };
  const frame = { x: 0, y: 116, width: 402, height: 4 };
  const node = { ...witness, rect: frame, hidden: false };
  const screen = {
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
    safeArea: { top: 62, right: 0, bottom: 34, left: 0 },
  };
  expect(requireRenderedWitness({ ...screen, nodes: [node] }, witness)).toEqual(frame);
  for (const wrong of [
    { ...node, component: "Progress" },
    { ...node, hidden: true },
    { ...node, rect: { ...frame, y: 30 } },
    { ...node, rect: { ...frame, y: 860 } },
  ]) {
    expect(() => requireRenderedWitness({ ...screen, nodes: [wrong] }, witness)).toThrow(
      "No visible rendered phone witness: LoadingStrip",
    );
  }
});

it("applies the phone's recipe without changing the authored scenario", () => {
  const authored = {
    ...scenario,
    id: "chat-shell.phone.chat.access-ended",
    covers: ["phone.chat.access-ended"],
    open: { phone: "Nonexecutable route prose" },
  };
  const plan = planPhone(authored, "test-dev");
  expect(plan.link).toBe("test-dev://kin/{environmentId}/{orgId}/chats/{chiefChat}");
  expect(plan.scenario.as).toBe("teammate");
  expect(phoneRole(authored)).toBe(plan.scenario.as);
  expect(authored.as).toBe("owner");
  expect(plan.scenario.rules?.at(0)?.id).toBe("kin.chat.subscribe:authorization");
  expect(plan.resolveRoute).toBeTypeOf("function");
  expect(() => planPhone({ ...scenario, covers: ["phone.chat.stand-in"] }, "test-dev")).toThrow(
    "Requires a second isolated host",
  );
});

it("does not count the same visible avatar when its actual rendered face pose differs", () => {
  const host = "RNSVGPath";
  const rect = { x: 80, y: 74, width: 12, height: 8 };
  const tree = {
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
    nodes: [{ host, rect, facePose: "reading" as const }],
  };
  expect(requireRenderedWitness(tree, { facePose: "reading" })).toEqual(rect);
  expect(() => requireRenderedWitness(tree, { facePose: "idle" })).toThrow(
    "No visible rendered phone witness: idle",
  );
});

it("requires both the expected control value and disappearance of a second state", () => {
  const rect = { x: 30, y: 200, width: 140, height: 20 };
  const toggle = { type: "Switch", label: "Deals", value: "0", ref: "e1", rect };
  const sheet = { type: "StaticText", label: "Pinned in this chat", ref: "e2", rect };
  expect(() =>
    requireWitness({ nodes: [toggle] }, { text: "Deals", value: "0", absentText: sheet.label }),
  ).not.toThrow();
  expect(() => requireWitness({ nodes: [toggle] }, { text: "Deals", value: "1" })).toThrow(
    "No visible phone witness",
  );
  expect(() =>
    requireWitness({ nodes: [toggle, sheet] }, { text: "Deals", absentText: sheet.label }),
  ).toThrow("Phone witness still shows");
});

it("requires the native control state and typed value when specified", () => {
  const send = {
    ref: "send",
    type: "Button",
    label: "Send",
    enabled: false,
    rect: { x: 340, y: 660, width: 44, height: 44 },
  };
  const editor = {
    ...send,
    ref: "editor",
    type: "TextView",
    label: "Message",
    enabled: true,
    value: "First line\nSecond line",
  };
  const snapshot = { nodes: [send, editor] };
  expect(() => requireWitness(snapshot, { text: "Send", enabled: false })).not.toThrow();
  expect(() => requireWitness(snapshot, { text: "Send", enabled: true })).toThrow(
    "No visible phone witness",
  );
  expect(() =>
    requireWitness(snapshot, { text: "Message", valueIncludes: "Second line" }),
  ).not.toThrow();
  expect(() => requireWitness(snapshot, { text: "Message", valueIncludes: "Third line" })).toThrow(
    "No visible phone witness",
  );
});

it("rejects a dev error overlay even when the expected card is in the AX tree", () => {
  const rect = { x: 32, y: 200, width: 140, height: 20 };
  expect(() =>
    requireWitness(
      {
        nodes: [
          { ref: "card", type: "StaticText", label: "A card", rect },
          {
            ref: "error",
            type: "Button",
            label: "4, [legend-list] Error: Detected overlapping key",
            rect,
          },
        ],
      },
      { text: "A card" },
    ),
  ).toThrow("Development error overlay");
});

it("refuses a clipped text sliver when a readable height is required", () => {
  const text = "Undone: nothing was recorded.";
  const clipped = {
    type: "StaticText",
    ref: "e1",
    label: text,
    rect: { x: 20, y: 810, width: 270, height: 2 },
  };
  expect(() => requireWitness({ nodes: [clipped] }, { text, minimumHeight: 12 })).toThrow(
    "No visible phone witness",
  );
  const readable = { ...clipped, rect: { ...clipped.rect, height: 24 } };
  expect(() => requireWitness({ nodes: [readable] }, { text, minimumHeight: 12 })).not.toThrow();
});

it("an omitted row needs a positive page witness and rejects a present row", () => {
  const rect = { x: 0, y: 100, width: 200, height: 40 };
  const more = { ref: "more", type: "StaticText", label: "More", rect };
  const receipts = { ref: "fold", type: "Button", label: "Receipts. 1 receipt", rect };
  const witness = { text: "More", withoutText: ["Receipts"] };
  expect(() => requireWitness({ nodes: [more] }, witness)).not.toThrow();
  expect(() => requireWitness({ nodes: [receipts] }, witness)).toThrow(
    "No visible phone witness: More",
  );
  expect(() => requireWitness({ nodes: [more, receipts] }, witness)).toThrow(
    "Unexpected phone witness: Receipts",
  );
});

it("can require a readable rendered label hidden by accessibility grouping", () => {
  const text = "For the intended reader";
  const rect = { x: 20, y: 160, width: 250, height: 19 };
  const area = { safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 } };
  const tree = { ...area, nodes: [{ host: "RCTText", text, rect }] };
  expect(requireRenderedWitness(tree, { text, minimumHeight: 14 })).toEqual(rect);
  expect(() => requireRenderedWitness(tree, { text, minimumHeight: 20 })).toThrow(
    "No visible rendered phone witness",
  );
  expect(() => requireRenderedWitness(tree, { text: "For a different reader" })).toThrow(
    "No visible rendered phone witness",
  );
});

it("resolves a rendered action only when it is unique and readable", () => {
  const label = "Copy text";
  const rect = { x: 20, y: 160, width: 100, height: 24 };
  const node = { host: "RCTView", action: true, label, rect };
  const tree = {
    measurable: 1,
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
  };
  expect(requireRenderedAction({ ...tree, nodes: [node] }, label)).toEqual(rect);
  expect(() => requireRenderedAction({ ...tree, nodes: [node, node] }, label)).toThrow(
    "Expected one enabled rendered phone action",
  );
  expect(() =>
    requireRenderedAction({ ...tree, nodes: [{ ...node, disabled: true }] }, label),
  ).toThrow("Expected one enabled rendered phone action");
  expect(() =>
    requireRenderedAction({ ...tree, nodes: [{ ...node, hidden: true }] }, label),
  ).toThrow("No visible rendered phone witness");
});

it("scopes layered rendered witnesses to the visible surface that owns them", () => {
  const rect = { x: 72, y: 62, width: 151, height: 44 };
  const tree = {
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
    nodes: [
      { id: 0, parent: null, host: "RCTView", label: "Chief of staff.", rect },
      { id: 1, parent: 0, host: "RNSVGSvgView", rect: { ...rect, y: 53 } },
      { id: 2, parent: 0, host: "RCTView", rect },
      { id: 3, parent: 2, host: "RNSVGSvgView", rect: { ...rect, y: 53 } },
      { id: 4, parent: null, host: "RNSVGSvgView", rect },
    ],
  };
  const witness = { label: "Chief of staff.", descendants: { host: "RNSVGSvgView", atLeast: 2 } };
  expect(requireRenderedWitness(tree, witness)).toEqual(rect);
  expect(() =>
    requireRenderedWitness({ ...tree, nodes: tree.nodes.filter((n) => n.id !== 3) }, witness),
  ).toThrow("No visible rendered phone witness");
});

it("selects the requested live confirmation rather than a same-labelled background button", async () => {
  const dialog = {
    type: "Group",
    ref: "dialog",
    label: "Undo payment?",
    rect: { x: 41, y: 365, width: 320, height: 172 },
  };
  const back = {
    type: "Button",
    ref: "back",
    label: "Undo",
    rect: { x: 16, y: 590, width: 370, height: 49 },
  };
  const confirm = {
    ...back,
    ref: "confirm",
    rect: { x: 205, y: 473, width: 140, height: 48 },
  };
  const cancel = { ...confirm, ref: "cancel", label: "Cancel", rect: { ...confirm.rect, x: 56 } };
  const commands: ReadonlyArray<string>[] = [];
  let nodes = [dialog, back, confirm, cancel];
  const device = agentDevice(["bound"], "example.dev", async (_, args) => {
    commands.push(args);
    return args[0] === "snapshot" ? { nodes, refsGeneration: 8 } : undefined;
  });
  await device.tap("ax-dialog-button:Undo payment?|Undo");
  expect(commands.at(-1)).toEqual(["press", "@confirm~s8", "--json"]);
  nodes = [back, confirm, cancel];
  await expect(device.tap("ax-dialog-button:Undo payment?|Undo")).rejects.toThrow(
    "Expected one visible phone confirmation",
  );
  nodes = [dialog, back, confirm, { ...confirm, ref: "other" }, cancel];
  await expect(device.tap("ax-dialog-button:Undo payment?|Undo")).rejects.toThrow(
    "No unique phone confirmation button",
  );
});

it("treats a coincident rendered menu and its child as one control, not coincident siblings", () => {
  const rect = { x: 21, y: 355, width: 44, height: 44 };
  const menu = { id: 20, host: "MenuView", action: true, label: "Add attachment", rect };
  const child = { ...menu, id: 21, parent: 20, host: "RCTView" };
  const frame = {
    measurable: 2,
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
    nodes: [menu, child],
  };
  expect(requireRenderedAction(frame, "Add attachment")).toEqual(rect);
  expect(() =>
    requireRenderedAction({ ...frame, nodes: [menu, { ...child, parent: 19 }] }, "Add attachment"),
  ).toThrow("Expected one enabled rendered phone action");
});

it("uses a visible field label to disambiguate two same-labelled rendered Send actions", () => {
  const field = {
    host: "RCTTextView",
    label: "What should the printer change?",
    rect: { x: 40, y: 348, width: 322, height: 76 },
  };
  const send = {
    host: "RCTView",
    label: "Send",
    action: true,
    rect: { x: 278, y: 434, width: 72, height: 34 },
  };
  const composer = { ...send, rect: { ...send.rect, y: 580 } };
  const frame = {
    measurable: 3,
    safeAreaFrame: { x: 0, y: 0, width: 402, height: 874 },
    nodes: [field, send, composer],
  };
  expect(requireRenderedAction(frame, "Send", "label:What should the printer change?")).toEqual(
    send.rect,
  );
  expect(() => requireRenderedAction(frame, "Send")).toThrow(
    "Expected one enabled rendered phone action",
  );
});

it("distinguishes a missing Undo button from help text that mentions Undo", () => {
  const rect = { x: 30, y: 200, width: 140, height: 20 };
  const nodes = [
    { type: "StaticText", label: "Check the print proofs", ref: "record", rect },
    { type: "StaticText", label: "Undo puts back what it replaced.", ref: "help", rect },
  ];
  const witness = { text: "Check the print proofs", absentLabels: ["Undo"] };
  expect(() => requireWitness({ nodes }, witness)).not.toThrow();
  expect(() =>
    requireWitness(
      { nodes: [...nodes, { type: "Button", label: "Undo", ref: "undo", rect }] },
      witness,
    ),
  ).toThrow("Unexpected phone control or text: Undo");
});

it("rejects a known clipped painted witness even when its full accessibility label exists", () => {
  const witness = { text: "Too many chats are open", unobscured: true } as const;
  const clipped = { kind: "text-frame-clipped", text: witness.text, box: [0, 0, 20, 10] } as const;
  expect(() => requireUnobscuredPhoneWitness(witness, [clipped])).toThrow(
    "Phone witness was obscured in the rendered frame",
  );
  expect(() =>
    requireUnobscuredPhoneWitness(witness, [
      { kind: "text-frame-overlap-candidate", texts: [witness.text, "other"], box: clipped.box },
    ]),
  ).toThrow("Phone witness was obscured");
  expect(() =>
    requireUnobscuredPhoneWitness(witness, [
      { ...clipped, text: "unrelated text" },
      { ...clipped, kind: "truncation-candidate" },
    ]),
  ).not.toThrow();
});

it("selects fixed branded iPhone identities and leaves the stock client selectable", () => {
  const env = { KIN_SIM_AGENT_DEVICE: "/bound", KIN_SIM_METRO_PORT: "18176" };
  expect(phoneSession(env)).toMatchObject({
    build: "unbranded",
    app: "com.t3tools.t3code.dev",
    scheme: "t3code-dev",
  });
  const branded = { ...env, KIN_SIM_PHONE_BUILD: "avalon-flow-ios-dev" };
  const selected = phoneSession(branded);
  expect(selected).toMatchObject({
    build: brandedIPhone.variant,
    app: brandedIPhone.app,
    scheme: brandedIPhone.scheme,
  });
  expect(selected.link("kin")).toBe("kin-dev://kin");
  expect(
    phoneBuild({ KIN_SIM_APP_ID: brandedIPhone.app, KIN_SIM_PHONE_SCHEME: brandedIPhone.scheme })
      .build,
  ).toBe("unknown");
  expect(() => phoneBuild({ ...branded, KIN_SIM_APP_ID: "com.t3tools.t3code.dev" })).toThrow(
    "requires com.gldroger.kin.dev",
  );
  expect(() => phoneBuild({ ...branded, KIN_SIM_PHONE_SCHEME: "t3code-dev" })).toThrow("kin-dev");
  expect(() => phoneBuild({ ...branded, KIN_SIM_PHONE_PLATFORM: "android" })).toThrow(
    "requires an iOS device",
  );
  const nativeApp = {
    id: brandedIPhone.app,
    name: brandedIPhone.name,
    buildNumber: brandedIPhone.buildNumber,
  };
  expect(() => requireBrandedIPhone(nativeApp)).not.toThrow();
  expect(() => requireBrandedIPhone({ ...nativeApp, buildNumber: "1" })).toThrow(
    "installed Avalon Flow iOS development client",
  );
  expect(() =>
    requireBrandedIPhone({ ...nativeApp, id: "com.t3tools.t3code.dev", name: "T3 Code Dev" }),
  ).toThrow("installed Avalon Flow iOS development client");
});

it("never resumes legacy or explicit stock poses into a branded iPhone run", () => {
  const pose = { surface: "phone", hostNameAudit: "passed" } as const;
  expect(() => assertPhoneResume("ios", "unverified", true, [pose], "unbranded")).not.toThrow();
  expect(() => assertPhoneResume("ios", "unverified", true, [pose], brandedIPhone.variant)).toThrow(
    "same native build",
  );
  expect(() =>
    assertPhoneResume(
      "ios",
      "unverified",
      true,
      [{ ...pose, phoneBuild: "unbranded" }],
      brandedIPhone.variant,
    ),
  ).toThrow("same native build");
  expect(() =>
    assertPhoneResume(
      "ios",
      "unverified",
      true,
      [{ ...pose, phoneBuild: brandedIPhone.variant }],
      brandedIPhone.variant,
    ),
  ).not.toThrow();
});
