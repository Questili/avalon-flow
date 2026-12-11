import { describe, expect, it } from "vite-plus/test";

import type { ModelSelection } from "./modelSelection.ts";
import { kinLaneTier, kinRouteModel, type KinModelRouteInput } from "./kinModelRouting.ts";
import { kinHeavyModel } from "./kinProviders.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { DEFAULT_KIN_BACKGROUND_MODEL_SELECTION } from "./kinSessionSettings.ts";

const pick = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const flagship = pick("claudeAgent", "flagship-model");
const light = pick("claudeAgent", "light-model");
const other = pick("codex", "other-model");
const drivers: Record<string, string> = { claudeAgent: "claudeAgent", codex: "codex" };
const route = (input: Partial<KinModelRouteInput>) =>
  kinRouteModel({
    lane: "background",
    flagship,
    routineSetting: light,
    driverOf: (selection) => drivers[selection.instanceId],
    otherProviders: false,
    ...input,
  });

describe("kinRouteModel", () => {
  it("keeps lead and complex work on the agent's own model", () => {
    expect(kinLaneTier("lead")).toBe("flagship");
    expect(kinLaneTier("complex")).toBe("flagship");
    expect(route({ lane: "lead" })).toEqual({ model: flagship, tier: "flagship" });
    expect(route({ lane: "complex" })).toEqual({ model: flagship, tier: "flagship" });
  });

  it("sends routine, background and triage work to the routine model", () => {
    for (const lane of ["routine", "background", "triage"] as const)
      expect(route({ lane })).toEqual({ model: light, tier: "routine" });
  });

  it("uses the built-in routine model when the host never chose one", () => {
    expect(route({ routineSetting: undefined }).model).toEqual(
      DEFAULT_KIN_BACKGROUND_MODEL_SELECTION,
    );
  });

  it("uses the agent's own model when the host chose each agent's own", () => {
    expect(route({ routineSetting: null })).toEqual({ model: flagship, tier: "flagship" });
  });

  it("still routes when only one model is configured for both", () => {
    expect(route({ routineSetting: flagship })).toEqual({ model: flagship, tier: "routine" });
  });

  it("never forces a provider agents may not use", () => {
    const refused = route({ routineSetting: other });
    expect(refused.model).toEqual(flagship);
    expect(refused.passedOver).toContain("codex");
    expect(route({ routineSetting: other, otherProviders: true }).model).toEqual(other);
    expect(route({ routineSetting: pick("gone", "x") }).model).toEqual(flagship);
  });

  it("falls back to the agent's own model when the routine one can't run now", () => {
    const signedOut = route({ problemOf: () => "Signed out." });
    expect(signedOut).toEqual({ model: flagship, tier: "flagship", passedOver: "Signed out." });
  });
});

describe("kinHeavyModel", () => {
  it("marks a provider's heaviest models by their ids", () => {
    expect(kinHeavyModel("claudeAgent", "claude-opus-5-5")).toBe(true);
    expect(kinHeavyModel("claudeAgent", "claude-haiku-5-5")).toBe(false);
    expect(kinHeavyModel("codex", "gpt-6.2-sol")).toBe(true);
    expect(kinHeavyModel("unknown", "claude-opus-5-5")).toBe(false);
  });
});
