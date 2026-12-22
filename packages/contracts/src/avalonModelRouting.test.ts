import { describe, expect, it } from "vite-plus/test";

import type { ModelSelection } from "./modelSelection.ts";
import {
  avalonLaneTier,
  avalonRouteModel,
  type AvalonModelRouteInput,
} from "./avalonModelRouting.ts";
import { avalonHeavyModel } from "./avalonProviders.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION } from "./avalonSessionSettings.ts";

const pick = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const flagship = pick("claudeAgent", "flagship-model");
const light = pick("claudeAgent", "light-model");
const other = pick("codex", "other-model");
const drivers: Record<string, string> = { claudeAgent: "claudeAgent", codex: "codex" };
const route = (input: Partial<AvalonModelRouteInput>) =>
  avalonRouteModel({
    lane: "background",
    flagship,
    routineSetting: light,
    driverOf: (selection) => drivers[selection.instanceId],
    otherProviders: false,
    ...input,
  });

describe("avalonRouteModel", () => {
  it("keeps lead and complex work on the agent's own model", () => {
    expect(avalonLaneTier("lead")).toBe("flagship");
    expect(avalonLaneTier("complex")).toBe("flagship");
    expect(route({ lane: "lead" })).toEqual({ model: flagship, tier: "flagship" });
    expect(route({ lane: "complex" })).toEqual({ model: flagship, tier: "flagship" });
  });

  it("sends routine, background and triage work to the routine model", () => {
    for (const lane of ["routine", "background", "triage"] as const)
      expect(route({ lane })).toEqual({ model: light, tier: "routine" });
  });

  it("uses the built-in routine model when the host never chose one", () => {
    expect(route({ routineSetting: undefined }).model).toEqual(
      DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION,
    );
  });

  it("uses the agent's own model when the host chose each agent's own", () => {
    expect(route({ routineSetting: null })).toEqual({ model: flagship, tier: "flagship" });
  });

  it("still routes when only one model is configured for both", () => {
    expect(route({ routineSetting: flagship })).toEqual({ model: flagship, tier: "routine" });
  });

  it("never forces a provider agents may not use", () => {
    expect(route({ routineSetting: other }).model).toEqual(other);
    const refused = route({ routineSetting: pick("gone", "x") });
    expect(refused.model).toEqual(flagship);
    expect(refused.passedOver).toContain("gone");
    expect(route({ routineSetting: other, otherProviders: true }).model).toEqual(other);
  });

  it("falls back to the agent's own model when the routine one can't run now", () => {
    const signedOut = route({ problemOf: () => "Signed out." });
    expect(signedOut).toEqual({ model: flagship, tier: "flagship", passedOver: "Signed out." });
  });
});

describe("avalonHeavyModel", () => {
  it("marks a provider's heaviest models by their ids", () => {
    expect(avalonHeavyModel("claudeAgent", "claude-opus-5-5")).toBe(true);
    expect(avalonHeavyModel("claudeAgent", "claude-haiku-5-5")).toBe(false);
    expect(avalonHeavyModel("codex", "gpt-6.2-sol")).toBe(true);
    expect(avalonHeavyModel("unknown", "claude-opus-5-5")).toBe(false);
  });
});
