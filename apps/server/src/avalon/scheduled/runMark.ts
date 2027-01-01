export const OVERLAPPING_RUN = "The last run was still going.";
export const HANDED_OFF = "handed to agent";
export const NOTHING_TO_REPORT = "Nothing new to report";

export type ScheduledRunOutcome =
  | {
      readonly outcome: "queued" | "posted" | "failed";
      readonly reason?: string | undefined;
      readonly countsAsFailure?: boolean | undefined;
    }
  | {
      readonly outcome: "skipped";
      readonly hold: true;
      readonly reason?: string | undefined;
      readonly countsAsFailure?: boolean | undefined;
    }
  | {
      readonly outcome: "skipped";
      readonly reason: typeof NOTHING_TO_REPORT | typeof HANDED_OFF | typeof OVERLAPPING_RUN;
      readonly countsAsFailure?: false | undefined;
    }
  | {
      readonly outcome: "skipped";
      readonly countsAsFailure: boolean;
      readonly reason?: string | undefined;
    };

export type HandlerRunResult = {
  readonly code?: string | undefined;
  readonly chatId?: unknown;
  readonly afterCommit?: unknown;
  readonly settledOnHandoff?: true | "agent" | undefined;
  readonly hold?: true | undefined;
  /** A look that found nothing, or couldn't look: not a run, so none is listed. */
  readonly quiet?: true | undefined;
} & ScheduledRunOutcome;

export type ScheduledRunMark =
  | { readonly kind: "posted" }
  | { readonly kind: "nothing_new" }
  | { readonly kind: "handed_off" }
  | { readonly kind: "overlap" }
  | { readonly kind: "omit" }
  | { readonly kind: "noted"; readonly reason: string }
  | { readonly kind: "failed"; readonly reason: string };

const UNRECORDED = "The scheduled run did not finish.";

export const markFrom = (result: HandlerRunResult): ScheduledRunMark => {
  if (result.outcome === "posted" || result.settledOnHandoff === true) return { kind: "posted" };
  if (result.outcome === "queued")
    return result.settledOnHandoff === "agent" ? { kind: "handed_off" } : { kind: "omit" };
  if (result.hold === true || result.quiet === true) return { kind: "omit" };
  if (result.outcome === "failed")
    return {
      kind: result.countsAsFailure === false ? "noted" : "failed",
      reason: result.reason ?? UNRECORDED,
    };
  if (result.reason === OVERLAPPING_RUN && result.countsAsFailure !== true)
    return { kind: "overlap" };
  if (result.reason === NOTHING_TO_REPORT && result.countsAsFailure !== true)
    return { kind: "nothing_new" };
  if (result.reason === HANDED_OFF && result.countsAsFailure !== true)
    return { kind: "handed_off" };
  if (result.countsAsFailure === false)
    return { kind: "noted", reason: result.reason ?? UNRECORDED };
  return { kind: "failed", reason: result.reason ?? UNRECORDED };
};
