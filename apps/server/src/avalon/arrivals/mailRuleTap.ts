import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonMailRuleCardState } from "@t3tools/contracts/avalonMailRules";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { MailRuleTapHandler } from "../chat/AvalonChatService.ts";
import { planFor } from "../widgets/cardPlans.ts";
import { AvalonMailRules } from "./AvalonMailRules.ts";
import {
  checkMailRuleMaker,
  companyMailRuleMailbox,
  mailRuleDirectLead,
  prepareMailRule,
} from "./ruleDraft.ts";
import { mailRuleFilter } from "./ruleMatch.ts";

const decodeCard = Schema.decodeUnknownEffect(AvalonMailRuleCardState);
const decodeCardOption = Schema.decodeUnknownOption(AvalonMailRuleCardState);
const changed = new AvalonChatError({
  reason: "widget_changed",
  message:
    "This mail rule card no longer matches what Avalon Flow showed, so nothing was turned on.",
});
const stale = new AvalonChatError({
  reason: "widget_changed",
  message: "This mail rule card has changed, so open the latest card.",
});

export const mailRuleTap = Effect.fn("AvalonMailRules.answerCard")(function* ({
  identity,
  widget,
  revision,
  action,
  tapId,
}: Parameters<MailRuleTapHandler>[0]) {
  const { orgId, personId } = identity;
  const seal = (yield* planFor({
    orgId,
    chatId: widget.chatId,
    widgetId: widget.widgetId,
    optionId: "turn_on",
  }))?.plan;
  if (seal?.kind !== "mail_rule") return yield* changed;
  if (seal.personId !== personId)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only the person this mail rule card was drawn for can answer it.",
    });
  if (widget.closedAt !== null)
    return yield* Option.getOrUndefined(decodeCardOption(widget.state))?.decision.status ===
    "replaced"
      ? new AvalonChatError({
          reason: "widget_changed",
          message: "A newer mail rule card replaced this one, so nothing was turned on.",
        })
      : new AvalonChatError({
          reason: "widget_changed",
          message: "This mail rule card was already answered.",
        });
  if (widget.revision !== revision) return yield* stale;
  if ((yield* Clock.currentTimeMillis) >= seal.shown.expiresAt)
    return yield* new AvalonChatError({
      reason: "widget_changed",
      message: "This mail rule card has expired, so ask for a new one.",
    });
  const state = yield* decodeCard(widget.state).pipe(Effect.mapError(() => changed));
  const { mailbox, lead, what, match, monthlyCap } = state;
  const { shown } = seal;
  const prepared = yield* prepareMailRule(state).pipe(Effect.mapError(() => changed));
  if (
    state.decision.status !== "proposed" ||
    state.contentSha256 !== shown.contentSha256 ||
    prepared.contentSha256 !== shown.contentSha256 ||
    monthlyCap !== shown.monthlyCap ||
    state.expiresAt !== shown.expiresAt ||
    mailbox.connectionId !== shown.mailbox.connectionId ||
    mailbox.label !== shown.mailbox.label ||
    lead.agentId !== shown.lead.agentId ||
    lead.name !== shown.lead.name ||
    state.fromAscii.length !== match.from.length ||
    !match.from.every((sender, index) => mailRuleFilter(sender).spelling === state.fromAscii[index])
  )
    return yield* changed;
  // Not now is the safe direction, so it stays open after the mailbox or lead went away.
  if (action === "not_now")
    return { ...state, decision: { status: "dismissed" } } satisfies AvalonMailRuleCardState;
  yield* checkMailRuleMaker(orgId, personId, mailbox.connectionId).pipe(
    Effect.catchTags({
      AvalonChatError: () =>
        new AvalonChatError({
          reason: "not_allowed",
          message: "You can no longer read this mailbox, so nothing was turned on.",
        }),
    }),
  );
  const currentMailbox = yield* companyMailRuleMailbox(orgId, mailbox.connectionId).pipe(
    Effect.catchTags({
      AvalonChatError: () =>
        new AvalonChatError({
          reason: "invalid_state",
          message:
            "This mailbox is no longer a connected company mailbox, so nothing was turned on.",
        }),
    }),
  );
  const destination = yield* mailRuleDirectLead(orgId, personId, lead.agentId, widget.chatId).pipe(
    Effect.catchTags({
      AvalonChatError: () =>
        new AvalonChatError({
          reason: "invalid_state",
          message:
            "The lead or chat on this mail rule card is no longer available, so nothing was turned on.",
        }),
    }),
  );
  // A rename draws no later card, so the person needs a new proposal, not the latest card.
  if (currentMailbox.label !== mailbox.label || destination.name !== lead.name)
    return yield* new AvalonChatError({
      reason: "widget_changed",
      message:
        "This mail rule card shows an old name for its mailbox or lead, so ask for a new one.",
    });
  const service = yield* AvalonMailRules;
  const rule = yield* service.createFromTap(
    [identity],
    {
      orgId,
      connectionId: mailbox.connectionId,
      agentId: lead.agentId,
      chatId: widget.chatId,
      match,
      what,
      monthlyCap,
      tapId,
    },
    shown.contentSha256,
  );
  return {
    ...state,
    decision: {
      status: "on",
      ruleId: rule.ruleId,
      ...(rule.setterName.trim() === "" ? {} : { by: { personId, name: rule.setterName.trim() } }),
    },
  } satisfies AvalonMailRuleCardState;
});
