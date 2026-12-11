import { kinHeavyModel, kinLaneTier, type KinWorkLane } from "@t3tools/contracts";
import { mFallback, msg, type M } from "gt-i18n";

/** What a model costs to run, in the owner's words: where it's chosen, and where plans are paid. */
export const KIN_MODEL_COST = {
  signIns: msg(
    "Paying for an AI plan here? A personal plan is for one person signing in, and its limits are shared by everything they use it for. For agents that work for the team all day, a company API key gives steadier limits and a bill you can predict.",
  ),
  heavyRoutine: msg(
    "This is one of the heaviest models, and background checks run often, so it uses up your allowance quickly. A lighter model handles them well; keep the heavier one for each agent's own work.",
  ),
  heavyAgent: msg(
    "Heavier models use up your allowance faster. Background checks can run on a lighter model instead, set under Agents in Settings on the web or desktop app.",
  ),
} as const;

/**
 * Advice under a model picker when the model is one of its provider's heaviest: a warning on
 * routine work, a quiet note on an agent's own. Null for any other model.
 */
export function kinModelCostAdvice(
  input: {
    readonly lane: KinWorkLane;
    readonly driver: string | undefined;
    readonly model: string;
  },
  resolve: M = mFallback,
): { readonly tone: "warning" | "quiet"; readonly text: string } | null {
  if (!kinHeavyModel(input.driver, input.model)) return null;
  return kinLaneTier(input.lane) === "routine"
    ? { tone: "warning", text: resolve(KIN_MODEL_COST.heavyRoutine) }
    : { tone: "quiet", text: resolve(KIN_MODEL_COST.heavyAgent) };
}
