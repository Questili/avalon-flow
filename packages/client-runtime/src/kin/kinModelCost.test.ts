import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { KIN_MODEL_COST, kinModelCostAdvice } from "./kinModelCost.ts";

describe("kinModelCostAdvice", () => {
  it("warns when a heavy model runs routine work", () => {
    for (const lane of ["routine", "background", "triage"] as const)
      expect(kinModelCostAdvice({ lane, driver: "claudeAgent", model: "claude-opus-5-5" })).toEqual(
        { tone: "warning", text: mFallback(KIN_MODEL_COST.heavyRoutine) },
      );
  });

  it("notes the cost quietly on an agent's own work", () => {
    expect(
      kinModelCostAdvice({ lane: "lead", driver: "claudeAgent", model: "claude-opus-5-5" }),
    ).toEqual({ tone: "quiet", text: mFallback(KIN_MODEL_COST.heavyAgent) });
  });

  it("says nothing for a lighter model or an unknown provider", () => {
    expect(
      kinModelCostAdvice({ lane: "background", driver: "claudeAgent", model: "claude-haiku-5-5" }),
    ).toBeNull();
    expect(
      kinModelCostAdvice({ lane: "background", driver: undefined, model: "claude-opus-5-5" }),
    ).toBeNull();
  });
});
