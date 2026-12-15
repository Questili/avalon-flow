import type { KinOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { GitHubReviewPlan } from "../widgets/cardPlans.ts";

/** A held review's button and the line under it: what it does, and where. */
export const reviewShown = (plan: GitHubReviewPlan) =>
  plan.post
    ? { button: "Post it", line: `Post the review on ${plan.repo}#${plan.number}` }
    : { button: "Don't post", line: `Don't post the review on ${plan.repo}#${plan.number}` };

/** The turn's receipt for a held review; a tap moves it `tapped`, then `posting`, then the link. */
const receiptKey = (plan: GitHubReviewPlan) =>
  `github-review:card:${plan.repo.toLowerCase()}#${plan.number}`;

/** Whether nobody answered this review yet: no tap has claimed it. */
export const reviewWaits = Effect.fn("KinGitHubReviewCard.waits")(function* (
  orgId: KinOrgId,
  plan: GitHubReviewPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM kin_lead_tool_calls WHERE org_id = ${orgId}
    AND wakeup_id = ${plan.wakeupId} AND call_key = ${receiptKey(plan)}`;
  return rows.length === 0;
});

/** In the tap's transaction: claims the review once, so it posts at most once after the commit. */
export const claimReview = Effect.fn("KinGitHubReviewCard.claim")(function* (
  orgId: KinOrgId,
  plan: GitHubReviewPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const claimed = yield* sql`INSERT INTO kin_lead_tool_calls (org_id, wakeup_id, call_key,
      request_hash)
    VALUES (${orgId}, ${plan.wakeupId}, ${receiptKey(plan)}, ${plan.post ? "tapped" : "declined"})
    ON CONFLICT DO NOTHING RETURNING call_key`;
  return claimed.length > 0;
});

/** After the tap committed: takes the claim to post, once; false when it was taken already. */
export const startPosting = Effect.fn("KinGitHubReviewCard.startPosting")(function* (
  orgId: KinOrgId,
  plan: GitHubReviewPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const moved = yield* sql`UPDATE kin_lead_tool_calls SET request_hash = 'posting'
    WHERE org_id = ${orgId} AND wakeup_id = ${plan.wakeupId} AND call_key = ${receiptKey(plan)}
      AND request_hash = 'tapped' RETURNING call_key`;
  return moved.length > 0;
});

export const settlePosting = Effect.fn("KinGitHubReviewCard.settlePosting")(function* (
  orgId: KinOrgId,
  plan: GitHubReviewPlan,
  outcome: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_lead_tool_calls SET request_hash = ${outcome}
    WHERE org_id = ${orgId} AND wakeup_id = ${plan.wakeupId} AND call_key = ${receiptKey(plan)}`;
});
