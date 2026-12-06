import { expect, it } from "vite-plus/test";
import { useJavaScriptBundle } from "./metro-manifest.ts";
import { planPhone } from "./plan.ts";
import { requireWitness } from "./witness.ts";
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
