import type { AvalonFailure } from "@t3tools/client-runtime/avalon/avalonAnswers";

/**
 * The tap a card offers beside a request it made: Allow before asking, Try again after a request
 * that got no answer, and nothing after a refusal, so the refused action never leads.
 */
export function avalonAllowTap(problem: AvalonFailure | null): "allow" | "retry" | null {
  if (problem === null) return "allow";
  return problem.retry ? "retry" : null;
}
