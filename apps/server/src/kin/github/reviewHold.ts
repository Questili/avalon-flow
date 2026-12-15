import {
  KinAgentId,
  KinChatError,
  type KinChatId,
  KinMessageId,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { KinChatService } from "../chat/KinChatServiceKey.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { outsideStamp, readsOnlyGitHub } from "../lead/OutsideContent.ts";
import { isSealed } from "../replay/sealed.ts";
import { shortHash } from "../shortHash.ts";
import { cutText } from "../text.ts";
import type { GitHubReviewPlan } from "../widgets/cardPlans.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import { companyRepo } from "./githubWatchStore.ts";
import { ghApiLayer, KinGitHubApi, ownerGitHubReview, type sendReview } from "./GitHubWatch.ts";
import { reviewShown, settlePosting, startPosting } from "./reviewCard.ts";

/** `kin_github_review`'s answer while its review waits on the owner's card. */
export const REVIEW_WAITING = {
  status: "waiting" as const,
  next: "Nothing is posted yet: it waits on a card for the owner's tap, because this turn read outside text. Don't post it another way. Say in one sentence that it waits for the owner.",
};

type Lead = { readonly orgId: KinOrgId; readonly agentId: string; readonly wakeupId: string };

/**
 * Whether a review this turn wrote waits for the owner's tap: the turn read something private,
 * sensitive, or outside text beyond GitHub's own. A review turn that read only GitHub posts itself.
 */
export const reviewNeedsTap = Effect.fn("KinGitHubReviewHold.needsTap")(function* (lead: Lead) {
  if (yield* turnSensitive(lead.orgId, lead.wakeupId)) return true;
  if ((yield* privateTo(lead)) !== null) return true;
  const stamp = yield* outsideStamp(lead);
  return stamp !== undefined && !readsOnlyGitHub(stamp);
});

/** The review on a card for the owner level, its full text and where it goes; nothing is posted. */
export const holdReview = Effect.fn("KinGitHubReviewHold.hold")(function* (
  lead: Lead,
  input: Parameters<typeof sendReview>[1],
  head?: string,
) {
  if (yield* isSealed) return undefined;
  if ((yield* (yield* KinGitHubApi).connected()) === null) return undefined;
  const body = input.body;
  if (body === undefined)
    return yield* new KinChatError({ reason: "invalid_state", message: "A review needs a body." });
  const ours = yield* companyRepo(lead.orgId, input.repo);
  if (ours === undefined)
    return yield* new KinChatError({
      reason: "not_allowed",
      message:
        "That repo isn't the company's. Ask the owner in chat before posting there, then post with gh in a turn the owner started.",
    });
  const event = input.event ?? "COMMENT";
  const comments = (input.comments ?? []).map(({ path, line, body }) => ({ path, line, body }));
  const where = `${ours.repo}#${input.number}`;
  const plans = [true, false].map((post): GitHubReviewPlan => ({
    kind: "github_review",
    post,
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
    repo: ours.repo,
    number: input.number,
    ...(head === undefined ? {} : { head }),
    event,
    body,
    comments,
  }));
  const parts = [
    `Goes to pull request ${where} on GitHub, ${event === "REQUEST_CHANGES" ? "asking for changes" : "as a comment"}, under your name. It was written after reading text from outside, so it waits for you.`,
    body,
    ...comments.map((one) => `${one.path}, line ${one.line}:\n${one.body}`),
  ];
  const detail = parts.join("\n\n");
  const labels = plans.map((plan) => reviewShown(plan).button);
  const chat = yield* Effect.serviceOption(KinChatService);
  if (Option.isNone(chat))
    return yield* new KinChatError({
      reason: "unavailable",
      message: "Avalon Flow couldn't show the review to the owner. Nothing was posted.",
    });
  yield* chat.value.openHostAsk({
    source: "host",
    orgId: lead.orgId,
    agentId: KinAgentId.make(lead.agentId),
    to: { level: "owner" },
    about: [where],
    clientId: `kin-github-review:${lead.wakeupId}:${where.toLowerCase()}`,
    render: () => ({
      question: cutText(`Post this review on ${where}?`, 240),
      detail,
      // Shown whole as plain text: the words that would go out, then each line comment.
      blocks: {
        v: 1,
        show: parts.map((text) => ({
          type: "text" as const,
          text,
          fallback: cutText(text, 600),
        })),
        ask: [],
        buttons: labels.map((label, i) => ({
          id: `option-${i + 1}`,
          label,
          does: "answer" as const,
        })),
      },
      options: labels.map((label) => ({ label, kind: undefined })),
      plans: plans.map((plan) => ({
        plan,
        label: reviewShown(plan).button,
        line: reviewShown(plan).line,
      })),
    }),
  });
  return REVIEW_WAITING;
});

/** Once a Post it tap committed: posts the review once and says how it went in the card's chat. */
export const postHeldReview = Effect.fn("KinGitHubReviewHold.post")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
  plan: GitHubReviewPlan,
) {
  if (!plan.post || !(yield* startPosting(orgId, plan))) return;
  const where = `${plan.repo}#${plan.number}`;
  const sent = yield* ownerGitHubReview(
    { orgId, agentId: plan.agentId },
    {
      repo: plan.repo,
      number: plan.number,
      body: plan.body,
      event: plan.event,
      ...(plan.comments.length === 0 ? {} : { comments: plan.comments }),
    },
    plan.head,
  ).pipe(Effect.provide(ghApiLayer), Effect.result);
  const posted = Result.isSuccess(sent) ? sent.success : undefined;
  yield* settlePosting(orgId, plan, posted?.url ?? "failed");
  const said =
    posted !== undefined
      ? `Posted the review on ${where}${posted.url === undefined ? "." : `: ${posted.url}`}`
      : Result.isFailure(sent)
        ? `The review on ${where} wasn't posted: ${sent.failure.message}`
        : `The review on ${where} wasn't posted: GitHub isn't connected. Connect it in Settings, Connections.`;
  yield* (yield* KinChatService).notice({
    orgId,
    chatId,
    audience: "owner",
    messageId: KinMessageId.make(
      `kin-github-review-held:${shortHash(`${orgId}:${plan.wakeupId}:${where}`, 32)}`,
    ),
    body: said,
  });
});
