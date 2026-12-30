import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonGithubTrigger } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";

import { boundReview } from "../github/boundReview.ts";

/**
 * A pull request to review by someone who can't write to its repo. Its turn is review-only: a
 * prompt of that pull request and nothing private (`LeadPrompt`), its own shared thread with no
 * web search, one tool, `avalon_github_review` on that pull request as a comment, posted once per
 * head (`reviewAsk.ts` `postReview`), and the owner told by Avalon, never by the model.
 */
export const isOutsideReview = (trigger: Pick<AvalonGithubTrigger, "kind" | "inside">) =>
  !trigger.inside && (trigger.kind === "review" || trigger.kind === "review_request");

/** Under `SHARED_THREAD_PREFIX`, so every shared-thread rule holds; it lists only `REVIEW_TOOLS`. */
export const REVIEW_THREAD_PREFIX = `${STORED_ID.shared}review:`;
/** An asked outside review runs under `REVIEW_THREAD_PREFIX` and may also reply via `avalon_send`. */
export const REVIEW_ASKED_THREAD_PREFIX = `${REVIEW_THREAD_PREFIX}asked:`;

export const REVIEW_SEARCH_REFUSAL = "This review has no web search.";
/** What every tool but the review answers in that turn. */
export const REVIEW_REFUSAL =
  "This turn can only read this pull request's diff with avalon_github_diff and post its one review on it with avalon_github_review. Nothing else ran.";

type Turn = { readonly orgId: AvalonOrgId; readonly wakeupId: string };

/** The outside review this turn was woken for, or undefined (`boundReview`). */
export const outsideReview = Effect.fn("AvalonOutsideReview.of")(function* (turn: Turn) {
  const bound = yield* boundReview(turn);
  return bound?.outside === true ? bound : undefined;
});

export const REVIEW_TOOLS: ReadonlySet<string> = new Set([
  "avalon_github_review",
  "avalon_github_diff",
]);

/**
 * Whether `name` may run in an outside review turn; undefined when the turn isn't one. Where and
 * how the review posts is the write's own check (`postReview`).
 */
export const reviewToolAllowed = Effect.fn("AvalonOutsideReview.allowed")(
  function* (turn: Turn, name: string, _args: unknown) {
    const review = yield* outsideReview(turn);
    if (review === undefined) return undefined;
    return REVIEW_TOOLS.has(name) || (review.asked && name === "avalon_send");
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon outside review check failed; refusing", { cause }).pipe(
      Effect.as<boolean | undefined>(false),
    ),
  ),
);
