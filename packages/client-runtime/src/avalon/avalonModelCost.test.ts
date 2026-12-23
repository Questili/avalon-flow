import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { AVALON_MODEL_COST, avalonModelCostAdvice } from "./avalonModelCost.ts";

describe("avalonModelCostAdvice", () => {
  it("warns when a heavy model runs routine work", () => {
    for (const lane of ["routine", "background", "triage"] as const)
      expect(
        avalonModelCostAdvice({ lane, driver: "claudeAgent", model: "claude-opus-5-5" }),
      ).toEqual({ tone: "warning", text: mSource(AVALON_MODEL_COST.heavyRoutine) });
  });

  it("notes the cost quietly on an agent's own work", () => {
    expect(
      avalonModelCostAdvice({ lane: "lead", driver: "claudeAgent", model: "claude-opus-5-5" }),
    ).toEqual({ tone: "quiet", text: mSource(AVALON_MODEL_COST.heavyAgent) });
  });

  it("says nothing for a lighter model or an unknown provider", () => {
    expect(
      avalonModelCostAdvice({
        lane: "background",
        driver: "claudeAgent",
        model: "claude-haiku-5-5",
      }),
    ).toBeNull();
    expect(
      avalonModelCostAdvice({ lane: "background", driver: undefined, model: "claude-opus-5-5" }),
    ).toBeNull();
  });
});
