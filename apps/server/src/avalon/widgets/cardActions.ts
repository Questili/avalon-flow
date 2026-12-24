import { AvalonChoiceCardState, type AvalonChoiceOutcome } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { runRoute } from "../lead/routeCard.ts";
import { runQuiet } from "../lead/quietRunCard.ts";
import { runRuleHeld } from "../arrivals/ruleHeldCard.ts";
import { runCharacterCard } from "../lead/characterCard.ts";
import { runProfileCard } from "../lead/peopleUpdate.ts";
import { runConnectionNoteCard } from "../connections/ConnectionRows.ts";
import { runPrivateShare } from "../lead/privateShare.ts";
import { runLeaver } from "../people/leaver.ts";
import { runHandover } from "../people/handoverCard.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { runAsked } from "./askedRun.ts";
import { runAnswered } from "../questions/openQuestions.ts";
import * as BillSenders from "../bills/billMail/billSenders.ts";
import {
  type ActionTap as CatalogueTap,
  NOTHING_DONE,
  entryFor,
  notAllowed,
  runTap,
} from "./actionCatalogue.ts";
import {
  ASK_ACTIONS,
  type CardPlan,
  isAnswered,
  isCharacterPlan,
  isConnectionNotePlan,
  isProfilePlan,
  isQuiet,
  isRuleHeld,
  isPrivateShare,
  isMoneyAskPlan,
  isStalePlan,
} from "./cardPlans.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";
const decodeChoiceState = Schema.decodeUnknownOption(AvalonChoiceCardState);

export type ActionTap = CatalogueTap;
type RunDeps = {
  readonly chat: Pick<
    AvalonChatService["Service"],
    "closeReplaced" | "reopenClosed" | "notice" | "setDocCardChangesFirst" | "setDocCardChanged"
  >;
};

/**
 * Runs a sealed plan for a person's tap, inside the tap's transaction. The tapper's own right to
 * do it now is required, and refuses the tap (the card stays open for someone who may); a change
 * since the draw, or a drawer who no longer could, closes the card with what was not done. A
 * failure after a write fails the tap, so its transaction leaves nothing behind.
 */
export const run = Effect.fn("AvalonCardActions.run")(function* (
  tap: ActionTap,
  plan: CardPlan,
  deps: RunDeps,
) {
  const outcome = yield* runPlan(tap, plan, deps);
  if (isMoneyAskPlan(plan)) yield* recordMoney(tap, plan, outcome);
  return outcome;
});

/**
 * A tap that recorded company money, kept as one governed operation sealed over the plan it ran.
 * The card's sealed plan and its ending stay the hold (`Ask.tla`); the record commits or rolls
 * back with the tap, and a tap that did nothing records nothing.
 */
const recordMoney = Effect.fnUntraced(function* (
  tap: ActionTap,
  plan: CardPlan,
  outcome: AvalonChoiceOutcome,
) {
  if (outcome.title === NOTHING_DONE || outcome.refused === true || isStalePlan(outcome)) return;
  const payloadHash = yield* payloadHashOf(plan);
  const ops = yield* Operations.resolve();
  // Its access check refuses an agent or a demoted tapper, which fails the tap and rolls back both.
  yield* ops
    .run(
      "money.books",
      {
        orgId: tap.orgId,
        actor: { kind: "person", personId: tap.personId },
        via: `card:${tap.widget.widgetId}`,
        chatId: tap.widget.chatId,
        tappedBy: tap.personId,
      },
      {
        operation:
          Object.entries(ASK_ACTIONS).find(([, kind]) => kind === plan.kind)?.[0] ??
          `money.${plan.kind}`,
        target: tap.widget.widgetId,
        args: { payloadHash },
        execute: () => Effect.void,
      },
    )
    .pipe(
      Effect.catchTags({
        EnvironmentAuthorizationError: (error) => Effect.fail(notAllowed(error.message)),
      }),
    );
});

const runPlan = Effect.fn("AvalonCardActions.runPlan")(function* (
  tap: ActionTap,
  plan: CardPlan,
  deps: RunDeps,
) {
  if (plan.kind === "let_talk") return yield* runRoute(tap, plan);
  if (plan.kind === "filing") return yield* notAllowed("Answer on the Files card.");
  if (plan.kind === "agent_create") return yield* notAllowed("Answer on the new agent card.");
  if (plan.kind === "space_publish") return yield* notAllowed("Answer on the publish card.");
  if (plan.kind === "space_import") return yield* notAllowed("Answer on the import card.");
  if (plan.kind === "space_manage") return yield* notAllowed("Answer on the Space's own card.");
  if (plan.kind === "print_look") return yield* notAllowed("Answer on the preview's own card.");
  if (plan.kind === "mail_rule") return yield* notAllowed("Answer the mail rule on its own card.");
  if (plan.kind === "bill_sender") {
    yield* BillSenders.decide(
      tap.orgId,
      tap.personId,
      plan.address,
      plan.state,
      tap.widget.widgetId,
    );
    return BillSenders.decisionOutcome(plan.state, plan.address);
  }
  if (plan.kind === "leaver") return yield* runLeaver(tap, plan, deps.chat);
  if (plan.kind === "handover") return yield* runHandover(tap, plan);
  if (plan.kind === "asked") return yield* runAsked(tap, plan);
  if (isQuiet(plan)) return yield* runQuiet(tap, plan);
  if (isRuleHeld(plan)) return yield* runRuleHeld(tap, plan);
  if (isCharacterPlan(plan)) return yield* runCharacterCard(tap, plan);
  if (isProfilePlan(plan)) return yield* runProfileCard(tap, plan);
  if (isConnectionNotePlan(plan)) return yield* runConnectionNoteCard(tap, plan);
  if (isPrivateShare(plan)) return yield* runPrivateShare(tap, plan);
  if (isAnswered(plan)) return yield* runAnswered(tap, plan, deps.chat);
  const entry = entryFor(plan);
  if (entry === undefined) return yield* notAllowed("That action can't run from a card.");
  const ownerLevelAsk = Option.exists(
    decodeChoiceState(tap.widget.state),
    (card) => card.askId !== undefined && card.addressedTo?.kind === "owner_level",
  );
  return yield* runTap(entry, plan, {
    tap,
    chat: deps.chat,
    owner: yield* ownerLevel(tap.orgId, tap.personId),
    draws:
      "draw" in plan ? [ownerLevelAsk ? { ...plan.draw, people: [tap.personId] } : plan.draw] : [],
    answering: [tap.widget.widgetId],
    values: tap.checkedSent === undefined ? {} : { checkedSent: tap.checkedSent },
  });
});
