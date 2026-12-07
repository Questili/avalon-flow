import type { KinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import type { KinCardNotice } from "@t3tools/client-runtime/kin/kinDeferralPresentation";

/**
 * The tap a card offers beside a request it made: Allow before asking, Try again after a request
 * that got no answer, and nothing after a refusal, so the refused action never leads.
 */
export function kinAllowTap(problem: KinFailure | null): "allow" | "retry" | null {
  if (problem === null) return "allow";
  return problem.retry ? "retry" : null;
}

/** After a refused tap the failure leads, and the card's main button steps back. */
export const kinMainButtonTone = (notice: KinCardNotice | null): "primary" | "outline" =>
  notice?.kind === "error" ? "outline" : "primary";
