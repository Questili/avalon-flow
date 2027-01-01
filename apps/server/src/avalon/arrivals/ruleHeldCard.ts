import {
  AvalonChatError,
  AvalonPersonId,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { turnThreadSql } from "../lead/turnThread.ts";
import { requireOwnerZone } from "../work/recordRows.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { type CardPlan, type RuleHeldPlan, sealPlans } from "../widgets/cardPlans.ts";
import { ruleMaker, ruleSetter } from "./ruleAccess.ts";
import { monthlyMailRuleLimit } from "./ruleLimit.ts";
import { notRunYet, releasedMail, releaseLimitHeld } from "./ruleLifecycle.ts";
import { mailRulesMoved } from "./ruleRunStore.ts";
import { yesNo } from "../widgets/choiceCard.ts";

type HeldRule = {
  readonly orgId: AvalonOrgId;
  readonly ruleId: string;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
};

const mails = (count: number) => (count === 1 ? "1 email" : `${count} emails`);

const ruleHeldShown = (plan: RuleHeldPlan) =>
  plan.why === "sender_failed"
    ? plan.kind === "rule_held_run"
      ? {
          label: "Run them",
          line: "The rule runs on them; its agent is told the sender check failed",
        }
      : { label: "Not now", line: "They stay held in the rule's history in Settings" }
    : plan.kind === "rule_held_run"
      ? {
          label: "Allow more runs",
          line: "The rule runs again this month, held mail first; its limit doesn't change",
        }
      : { label: "Not now", line: "It stays held until next month" };

/**
 * Avalon's own choice card in a lead's chat, its answers sealed: it waits in Needs you and never
 * rings. False when Avalon can't post one here, so the caller can say it another way.
 */
const askAvalonCard = Effect.fn("AvalonMailRules.askAvalonCard")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
  readonly clientMessageId: string;
  readonly question: string;
  readonly detail?: string;
  readonly choices: ReadonlyArray<{
    readonly plan: CardPlan;
    readonly label: string;
    readonly line: string;
  }>;
  readonly at: number;
}) {
  const chat = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chat)) return false;
  const sql = yield* SqlClient.SqlClient;
  const [lead] = yield* sql<{ threadId: string; ownerPersonId: string }>`SELECT
      ${turnThreadSql(sql, "l", sql`${input.chatId}`)} AS "threadId",
      a.owner_person_id AS "ownerPersonId" FROM avalon_leads l
    JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
    WHERE l.org_id = ${input.orgId} AND l.agent_id = ${input.agentId}`;
  if (lead === undefined) return false;
  const threadId = ThreadId.make(lead.threadId);
  const { choices } = input;
  return yield* Effect.gen(function* () {
    const card = yield* chat.value.ask(
      {
        _tag: "agent",
        hostPosted: true,
        orgId: input.orgId,
        agentId: input.agentId,
        ownerPersonId: AvalonPersonId.make(lead.ownerPersonId),
        threadId,
      },
      {
        chatId: input.chatId,
        clientMessageId: input.clientMessageId,
        question: input.question,
        ...(input.detail === undefined ? {} : { detail: input.detail }),
        options: yesNo(choices),
        actions: choices.map(({ label, line }) => ({ label, line })),
        silent: true,
        untilAnswered: true,
        mailRule: true,
      },
    );
    yield* sealPlans({
      orgId: input.orgId,
      chatId: input.chatId,
      widgetId: card.widgetId,
      plans: choices.map(({ plan }, i) => ({ optionId: `option-${i + 1}`, plan })),
      now: input.at,
    });
    return true;
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Avalon couldn't post its own card", cause).pipe(Effect.as(false)),
    ),
  );
});

const open = (
  rule: HeldRule,
  input: {
    readonly why: RuleHeldPlan["why"];
    readonly month: string | null;
    readonly heldThrough: number | null;
    readonly label: string;
    readonly clientId: string;
    readonly question: string;
    readonly at: number;
  },
) =>
  askAvalonCard({
    orgId: rule.orgId,
    agentId: rule.agentId,
    chatId: rule.chatId,
    clientMessageId: input.clientId,
    question: input.question,
    choices: (["rule_held_run", "rule_held_keep"] as const).map((kind) => {
      const plan: RuleHeldPlan = {
        kind,
        ruleId: rule.ruleId,
        why: input.why,
        month: input.month,
        label: input.label,
        heldThrough: input.heldThrough,
      };
      return { plan, ...ruleHeldShown(plan) };
    }),
    at: input.at,
  });

/** One card for a rule's mail held because its sender check failed, until it is answered. */
export const askAboutFailedSenders = Effect.fn("AvalonMailRules.askAboutFailedSenders")(function* (
  rule: HeldRule,
  label: string,
  at: number,
) {
  const sql = yield* SqlClient.SqlClient;
  // Arrival ids are hashes: the newest hold is by its time.
  const [held] = yield* sql<{ count: number; newest: number; arrivalId: string }>`SELECT
      COUNT(*) OVER () AS count, rule_held_at AS newest, arrival_id AS "arrivalId"
    FROM avalon_arrivals WHERE org_id = ${rule.orgId} AND rule_id = ${rule.ruleId}
      AND rule_state = 'held_unverified' AND event_id IS NULL
    ORDER BY rule_held_at DESC, arrival_id DESC LIMIT 1`;
  if (held === undefined) return;
  const [asked] = yield* sql<{ last: number | null; open: number | null }>`SELECT
      MAX(json_extract(p.plan_json, '$.heldThrough')) AS last, MAX(w.closed_at IS NULL) AS open
    FROM avalon_card_plans p JOIN avalon_widgets w ON w.org_id = p.org_id AND w.widget_id = p.widget_id
    WHERE p.org_id = ${rule.orgId} AND p.option_id = 'option-1'
      AND json_extract(p.plan_json, '$.kind') = 'rule_held_run'
      AND json_extract(p.plan_json, '$.ruleId') = ${rule.ruleId}
      AND json_extract(p.plan_json, '$.why') = 'sender_failed'`;
  if (asked?.open === 1 || (asked?.last != null && held.newest <= asked.last)) return;
  yield* open(rule, {
    why: "sender_failed",
    month: null,
    heldThrough: held.newest,
    label,
    clientId: `mail-rule-held:${rule.ruleId}:${held.arrivalId}`,
    question: `${label}: ${mails(held.count)} for this mail rule failed the sender check, so ${held.count === 1 ? "it is" : "they are"} held. Run ${held.count === 1 ? "it" : "them"} anyway?`,
    at,
  });
});

/** The rule's one notice at its monthly limit, as a card when Avalon can ask; false when it can't. */
export const askAboutLimit = (
  rule: HeldRule,
  input: { readonly label: string; readonly month: string; readonly notice: string },
  at: number,
) =>
  open(rule, {
    why: "monthly_limit",
    month: input.month,
    heldThrough: null,
    label: input.label,
    clientId: `mail-rule-limit:${rule.ruleId}:${input.month}:${at}`,
    question: `${input.notice} Allow more runs this month?`,
    at,
  });

export const runRuleHeld = Effect.fn("AvalonMailRules.runHeldCard")(function* (
  tap: ActionTap,
  plan: RuleHeldPlan,
) {
  const { orgId } = tap;
  const personId = AvalonPersonId.make(tap.personId);
  const sql = yield* SqlClient.SqlClient;
  const [rule] = yield* sql<{
    state: string;
    month: string | null;
    cap: number;
    saidBy: string;
    connectionId: string;
    matchJson: string;
  }>`SELECT state, month, monthly_cap AS cap, said_by AS "saidBy",
      connection_id AS "connectionId", match_json AS "matchJson" FROM avalon_mail_rules
    WHERE org_id = ${orgId} AND rule_id = ${plan.ruleId}`;
  // A limit is the company's to raise; held senders are also the rule's own maker's to release.
  const owner = (yield* ruleSetter(orgId, personId))?.owner === true;
  const maker =
    plan.why === "sender_failed" &&
    rule?.saidBy === personId &&
    (yield* ruleMaker(orgId, personId, rule.connectionId))?.reads === true;
  if (!owner && !maker)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message:
        plan.why === "sender_failed"
          ? "Only an owner or the person who set up this rule can answer this."
          : "Only an owner can answer this.",
    });
  if (rule === undefined || rule.state === "removed")
    return {
      title: "No longer needed",
      text: `${plan.label}: this mail rule was removed.`,
    } satisfies AvalonChoiceOutcome;
  if (plan.kind === "rule_held_keep")
    return plan.why === "sender_failed"
      ? { title: "Kept holding", text: "The held mail stays in the rule's history in Settings." }
      : { title: "Left stopped", text: "The rule runs again next month." };
  // Its mail would be held again as paused, for good, so the card waits until the rule is on.
  const paused = new AvalonChatError({
    reason: "invalid_state",
    message: `${plan.label}: this mail rule is paused. Resume it in Settings → Connections, then answer this.`,
  });
  if (plan.why === "monthly_limit") {
    const current = monthlyMailRuleLimit(
      { month: rule.month, fired: 0, monthlyCap: rule.cap },
      tap.now,
      yield* requireOwnerZone(orgId),
    );
    if (current.month !== plan.month)
      return {
        title: "That month has ended",
        text: "The rule's runs started again with the new month, so nothing changed.",
      } satisfies AvalonChoiceOutcome;
    if (rule.state !== "on") return yield* paused;
    // `fired` counts toward the limit; Settings counts the month's runs themselves (`ruleRunStore.ts`).
    const reset = yield* sql`UPDATE avalon_mail_rules SET fired = 0, cap_told = NULL
      WHERE org_id = ${orgId} AND rule_id = ${plan.ruleId} AND month = ${plan.month}
      RETURNING rule_id`;
    if (reset.length === 0)
      return { title: "Nothing changed", text: "The rule hasn't run this month." };
  } else if (rule.state !== "on") return yield* paused;
  const released =
    plan.why === "monthly_limit"
      ? yield* releaseLimitHeld({ orgId, ruleId: plan.ruleId, ...rule })
      : // Run releases only the mail its card told of; mail held since waits for the next card.
        (yield* sql`UPDATE avalon_arrivals SET ${releasedMail(sql)}
          WHERE org_id = ${orgId} AND rule_id = ${plan.ruleId} AND rule_state = 'held_unverified'
            ${plan.heldThrough === null ? sql`` : sql`AND rule_held_at <= ${plan.heldThrough}`}
            AND ${notRunYet(sql)}
          RETURNING arrival_id`).length;
  yield* mailRulesMoved(orgId);
  const held = released === 0 ? "" : ` ${mails(released)} held runs first.`;
  return plan.why === "sender_failed"
    ? ({
        title: "Running them",
        text: `${mails(released)} ${released === 1 ? "runs" : "run"} with the next mail check.`,
      } satisfies AvalonChoiceOutcome)
    : ({
        title: "Allowed more runs",
        text: `It can run ${rule.cap === 1 ? "once" : `${rule.cap} times`} more this month.${held}`,
      } satisfies AvalonChoiceOutcome);
});
