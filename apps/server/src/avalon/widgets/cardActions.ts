import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonDeferralCard,
  AvalonEventId,
  AvalonMemoryItemId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  type AvalonChoiceOutcome,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { cutText, quoteLine } from "../text.ts";
import type { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { SHARED_REFUSAL } from "../lead/Audience.ts";
import { routeShown, runRoute } from "../lead/routeCard.ts";
import { quietShown, runQuiet } from "../lead/quietRunCard.ts";
import { ruleHeldShown, runRuleHeld } from "../arrivals/ruleHeldCard.ts";
import { characterShown, runCharacterCard } from "../lead/characterCard.ts";
import { profileShown, runProfileCard } from "../lead/peopleUpdate.ts";
import { connectionNoteShown, runConnectionNoteCard } from "../connections/ConnectionRows.ts";
import { privateShareShown, runPrivateShare } from "../lead/privateShare.ts";
import { leaverShown, runLeaver } from "../people/leaver.ts";
import { handoverShown, runHandover } from "../people/handoverCard.ts";
import { factCardShown } from "../pulse/factCards.ts";
import { runFactCard } from "../pulse/factCardTaps.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import * as Memory from "../memory/Memory.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { runTaken, takenFor, undoLine } from "../questions/defaultTaken.ts";
import {
  type QuestionRow,
  UNDO_ANSWER_LINE,
  answerCard,
  readQuestion,
  runAnswered,
} from "../questions/openQuestions.ts";
import {
  AvalonDeferralStopSwitch,
  deferralLead,
  deferralWidgetId,
  makeDeferralStarter,
} from "../triggers/deferrals.ts";
import * as BillSenders from "../bills/billMail/billSenders.ts";
import { isHelperRefusal, AvalonRecords } from "../work/AvalonRecords.ts";
import { viewOf } from "../work/leadWork.ts";
import { repeatOf } from "../work/recordRows.ts";
import { teammatesIn } from "../chat/memberAccess.ts";
import { repaidLabel, repaidLine } from "../work/statements/repaidCard.ts";
import {
  type ActionTap as CatalogueTap,
  NOTHING_DONE,
  drawHolds,
  drawsHold,
  drawOf,
  entryFor,
  notAllowed,
  nothingDone,
  prepare,
  recordRow,
  refuse,
  runTap,
  teamMay,
} from "./actionCatalogue.ts";
import {
  ASK_ACTIONS,
  isMailPlan,
  type ActionName,
  type CardActionInput,
  type CardDraw,
  type CardPlan,
  type RunPlan,
  cardHandover,
  isAnswered,
  isCharacterPlan,
  isConnectionNotePlan,
  isProfilePlan,
  isQuiet,
  isRuleHeld,
  isBankAlertPlan,
  isPrivateShare,
  isFactCard,
  isMoneyAskPlan,
  isStalePlan,
  isTaken,
  plansOf,
  takesAsDefault,
} from "./cardPlans.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";

/*
 * The fixed actions an `avalon_ask` option may carry (`CARD_ACTIONS`): each is drawn (`draw`) in the
 * agent's turn and run (`run`) by a person's tap. Every action but `start` and `take_default` is
 * an entry of the action catalogue (`actionCatalogue.ts`), reached by its name; add one there.
 */

type DrawTurn = Parameters<typeof viewOf>[0];
type DrawLead = Pick<DrawTurn, "orgId" | "agentId" | "wakeupId">;
const notFound = (what: string) =>
  new AvalonChatError({ reason: "not_found", message: `No ${what}. Name one from this turn.` });
const PENDING_RUNS = ["heads_up", "asked", "grace"];
const decodeDeferralCard = Schema.decodeOption(Schema.fromJsonString(AvalonDeferralCard));
const decodeChoice = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonChoiceCardState));
const decodeChoiceState = Schema.decodeUnknownOption(AvalonChoiceCardState);
const decodeAwaiting = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
/** The catalogue's name for a plan kind it runs. */
const NAME_OF = new Map(
  Object.entries(ASK_ACTIONS).map(([name, kind]) => [kind, name as ActionName] as const),
);
/** A sealed plan of the catalogue's: its own button and line. */
const catalogueShown = (plan: CardPlan) => {
  const entry = entryFor(plan);
  if (entry === undefined) throw new Error(`${plan.kind} is not in the action catalogue.`);
  return entry.shown(plan);
};

const LABEL_MAX = 80;
type PresentedPlan = Exclude<
  CardPlan,
  | { kind: "undo_repaid" }
  | {
      readonly kind:
        | "mail_rule"
        | "space_archive"
        | "space_publish"
        | "space_manage"
        | "filing"
        | "agent_create";
    }
>;
/** The option's button for a plan: the verb and its key, written by the server, never the agent. */
const labelOf = (plan: PresentedPlan): string => {
  switch (plan.kind) {
    case "done":
    case "drop":
    case "create_list":
    case "record_payment":
    case "apply_credit":
    case "mark_repaid":
    case "record_bill":
    case "mark_bill_paid":
    case "correct_payment":
    case "invoice_amount":
    case "owed_expense":
    case "repay_partner":
    case "issue_invoice":
    case "bank_alert_record":
    case "bank_alert_dismiss":
    case "bill_duplicate":
    case "mail_read":
    case "mail_send":
    case "mail_cancel":
    case "relay_send":
    case "space_act":
      return catalogueShown(plan).button;
    case "start":
      return "Start it now";
    case "take_default": {
      const label = `Take the default: ${plan.label}`;
      return cutText(label, LABEL_MAX);
    }
    case "let_talk":
      return routeShown(plan).label;
    case "bill_sender":
      return BillSenders.decisionLabel(plan.state);
    case "leaver":
      return leaverShown(plan).label;
    case "handover":
      return handoverShown(plan).label;
    case "quiet_keep":
    case "quiet_stop":
      return quietShown(plan).label;
    case "rule_held_run":
    case "rule_held_keep":
      return ruleHeldShown(plan).label;
    case "character_apply":
    case "character_keep":
      return characterShown(plan).label;
    case "profile_apply":
    case "profile_keep":
      return profileShown(plan).label;
    case "connection_note_apply":
    case "connection_note_keep":
      return connectionNoteShown(plan).label;
    case "private_send":
    case "private_keep":
      return privateShareShown(plan).label;
    case "waited_answer":
    case "stall_answer":
    case "move_due":
    case "keep_due":
    case "notice_renew":
    case "invoice_choice":
      return factCardShown(plan).label;
    case "undo_default":
      return "Undo";
    case "keep_default":
    case "keep_answer":
      return "Keep it";
    case "undo_answer":
      return "Undo";
  }
};

/** The line a card shows under it: the real verb and target, with its title. */
const lineOf = (plan: PresentedPlan): string => {
  switch (plan.kind) {
    case "done":
    case "drop":
    case "create_list":
    case "record_payment":
    case "apply_credit":
    case "mark_repaid":
    case "record_bill":
    case "mark_bill_paid":
    case "correct_payment":
    case "invoice_amount":
    case "owed_expense":
    case "repay_partner":
    case "issue_invoice":
    case "bank_alert_record":
    case "bank_alert_dismiss":
    case "bill_duplicate":
    case "mail_read":
    case "mail_send":
    case "mail_cancel":
    case "relay_send":
    case "space_act":
      return catalogueShown(plan).line;
    case "start":
      return `Start ${quoteLine(plan.title)} now`;
    case "take_default": {
      const went = `Go with ${quoteLine(plan.label, 40)} on ${quoteLine(plan.question, 60)}`;
      return plan.final === null ? went : `${went}: ${lineOf(plan.final)}`;
    }
    case "let_talk":
      return routeShown(plan).line;
    case "bill_sender":
      return `${BillSenders.decisionLabel(plan.state)} · ${plan.address}`;
    case "leaver":
      return leaverShown(plan).line;
    case "handover":
      return handoverShown(plan).line;
    case "quiet_keep":
    case "quiet_stop":
      return quietShown(plan).line;
    case "rule_held_run":
    case "rule_held_keep":
      return ruleHeldShown(plan).line;
    case "character_apply":
    case "character_keep":
      return characterShown(plan).line;
    case "profile_apply":
    case "profile_keep":
      return profileShown(plan).line;
    case "connection_note_apply":
    case "connection_note_keep":
      return connectionNoteShown(plan).line;
    case "private_send":
    case "private_keep":
      return privateShareShown(plan).line;
    case "waited_answer":
    case "stall_answer":
    case "move_due":
    case "keep_due":
    case "notice_renew":
    case "invoice_choice":
      return factCardShown(plan).line;
    case "undo_default":
      return undoLine(plan);
    case "keep_default":
      return `Keep ${quoteLine(plan.label, 40)}`;
    case "undo_answer":
      return UNDO_ANSWER_LINE;
    case "keep_answer":
      return plan.answer === null ? "Keep it" : `Keep ${quoteLine(plan.answer, 40)}`;
  }
};

type DrawnTurn = {
  readonly drawn: CardDraw;
  readonly teammates: ReadonlyArray<AvalonPersonId>;
};
type RunInput = CardActionInput & { readonly kind: RunPlan["kind"] };

/** One action that runs by itself, drawn as this turn could do it for this card's readers. */
const drawRun = Effect.fn("AvalonCardActions.drawRun")(function* (
  lead: DrawLead,
  input: RunInput,
  { drawn, teammates }: DrawnTurn,
) {
  const orgId = lead.orgId;
  const ownerTier = Effect.fn("AvalonCardActions.ownerTier")(function* (tool: string) {
    if (
      drawn.ceiling !== "owner" ||
      teammates.length > 0 ||
      !(yield* toolAdmitted(lead, tool, input))
    )
      return yield* notAllowed(SHARED_REFUSAL);
  });
  switch (input.kind) {
    case "start": {
      yield* ownerTier("avalon_defer");
      // The tap checks this again; a card never offers a start Avalon can't make now.
      if (yield* (yield* AvalonDeferralStopSwitch).isStopped(orgId))
        return yield* refuse(
          "Avalon Flow's deferred work is stopped, so a card can't start it now.",
        );
      const sql = yield* SqlClient.SqlClient;
      const [run] = yield* sql<{ state: string; dueAt: number | null }>`SELECT state,
            due_at AS "dueAt" FROM avalon_deferral_runs
          WHERE org_id = ${orgId} AND item_id = ${input.target}`;
      if (run === undefined) return yield* notFound(`deferral ${input.target.slice(0, 40)}`);
      if (!PENDING_RUNS.includes(run.state) || run.dueAt === null)
        return yield* refuse("That deferral isn't due, so it can't start now.");
      const memory = yield* Effect.serviceOption(Memory.Memory);
      const item = Option.isNone(memory)
        ? Option.none()
        : yield* memory.value
            .readItemQuietly(orgId, AvalonMemoryItemId.make(input.target), "triggers")
            .pipe(Effect.option);
      if (Option.isNone(item) || item.value.head.kind !== "deferral")
        return yield* notFound(`deferral ${input.target.slice(0, 40)}`);
      return {
        kind: "start",
        itemId: input.target,
        dueAt: run.dueAt,
        title: (yield* deferralCard(orgId, input.target))?.title ?? input.target,
        chat: item.value.head.chat ?? null,
        sourceEvent: item.value.head.source_event ?? null,
        draw: drawn,
      } as const satisfies RunPlan;
    }
    default: {
      const name = NAME_OF.get(input.kind);
      if (name === undefined) return yield* refuse("That action can't be offered here.");
      const prepared = yield* prepare(
        name,
        { target: input.target },
        { by: "agent", lead, turn: { drawn, teammates } },
      );
      return prepared.plan as RunPlan;
    }
  }
});

/** "Take the default" of an open question of this agent's, with that default's own action. */
const drawDefault = Effect.fn("AvalonCardActions.drawDefault")(function* (
  lead: DrawLead,
  target: string,
  turn: DrawnTurn,
) {
  const orgId = lead.orgId;
  const row = yield* readQuestion(orgId, target);
  if (row === undefined || row.agentId !== lead.agentId || row.state !== "open")
    return yield* notFound(`open question ${target.slice(0, 40)} of yours`);
  const option = row.options.find((one) => one.label === row.defaultLabel);
  if (option === undefined || row.defaultLabel === null)
    return yield* refuse("That question has no default to take.");
  if (turn.teammates.some((person) => person !== row.personId))
    return yield* notAllowed(SHARED_REFUSAL);
  const source = yield* defaultSource(orgId, row, option.optionId);
  if (source === undefined)
    return yield* refuse("That question's card is gone or answered, so there's no default.");
  const sealed = source.final;
  if (
    sealed?.kind === "let_talk" ||
    sealed?.kind === "filing" ||
    sealed?.kind === "agent_create" ||
    sealed?.kind === "space_archive" ||
    sealed?.kind === "space_publish" ||
    sealed?.kind === "space_manage" ||
    sealed?.kind === "space_act" ||
    sealed?.kind === "mail_rule" ||
    sealed?.kind === "bill_sender" ||
    sealed?.kind === "bill_duplicate" ||
    sealed?.kind === "leaver" ||
    sealed?.kind === "handover" ||
    sealed?.kind === "relay_send" ||
    sealed?.kind === "undo_repaid" ||
    sealed?.kind === "correct_payment" ||
    sealed?.kind === "invoice_amount" ||
    sealed?.kind === "owed_expense" ||
    sealed?.kind === "repay_partner" ||
    sealed?.kind === "issue_invoice" ||
    (sealed !== undefined &&
      (isFactCard(sealed) ||
        isQuiet(sealed) ||
        isRuleHeld(sealed) ||
        isBankAlertPlan(sealed) ||
        isCharacterPlan(sealed) ||
        isProfilePlan(sealed) ||
        isConnectionNotePlan(sealed) ||
        isPrivateShare(sealed) ||
        isMailPlan(sealed)))
  )
    return yield* refuse("That question has no default to take.");
  if (sealed?.kind === "take_default")
    return yield* refuse(
      `That question's default only takes another question's default. Offer what it runs directly${
        sealed.final === null ? "" : `: ${sealed.final.kind} ${actionOf(sealed.final).target}`
      }.`,
    );
  // Its action is drawn again for this turn and this card's readers; it may not differ.
  const final = sealed ?? null;
  if (final !== null) {
    const fresh = yield* drawRun(lead, actionOf(final), turn);
    const drawn =
      final.kind === "mark_repaid" && final.asExpense ? ordinaryExpenseOption(fresh)?.plan : fresh;
    if (drawn === undefined || !sameAction(final, drawn))
      return yield* refuse(`${lineOf(final)}: that changed since it was offered.`);
  }
  return {
    kind: "take_default",
    questionId: row.questionId,
    question: row.question,
    widgetId: source.widgetId,
    optionId: option.optionId,
    label: row.defaultLabel,
    final,
    draw: turn.drawn,
  } as const;
});

/**
 * Resolves an option's action in the agent's turn, as that turn could do it: refused here when
 * it couldn't. The plan names exactly what a tap runs; `label` and `line` are what the card shows.
 */
export const draw = Effect.fn("AvalonCardActions.draw")(function* (
  lead: DrawTurn,
  chatId: AvalonChatId,
  input: CardActionInput,
) {
  const turn = { drawn: yield* drawOf(lead), teammates: yield* teammatesIn(lead.orgId, chatId) };
  const plan =
    input.kind === "take_default"
      ? yield* drawDefault(lead, input.target, turn)
      : yield* drawRun(lead, { kind: input.kind, target: input.target }, turn);
  return { plan, label: labelOf(plan), line: lineOf(plan) };
});

export const ordinaryExpenseOption = (repayment: CardPlan) => {
  if (repayment.kind !== "mark_repaid" || repayment.expense === undefined || repayment.asExpense)
    return undefined;
  const plan = { ...repayment, asExpense: true as const };
  return { plan, label: repaidLabel(plan), line: repaidLine(plan) };
};

/** The action a sealed plan runs, as an agent names it. */
const actionOf = (plan: RunPlan): RunInput => ({
  kind: plan.kind,
  target:
    plan.kind === "start"
      ? plan.itemId
      : plan.kind === "create_list"
        ? plan.proposalId
        : plan.kind === "record_payment"
          ? [plan.bankKey, ...(plan.splits?.map((part) => part.key) ?? [plan.key])].join(" ")
          : plan.kind === "apply_credit"
            ? `${plan.receipt} ${plan.key}`
            : plan.kind === "mark_bill_paid"
              ? (plan.key ?? plan.bill.key)
              : plan.key,
});
/** The same action on the same thing at the same revision, whoever drew it and whatever it's labelled. */
const sameAction = (a: CardPlan, b: CardPlan) =>
  JSON.stringify({ ...a, draw: null, heldMeeting: undefined }) ===
  JSON.stringify({ ...b, draw: null, heldMeeting: undefined });

/**
 * A question's card while it still offers its person the default option, by its sealed id, and
 * that option's own plan from the card it was asked on. Undefined once either card is gone.
 */
const defaultSource = Effect.fn("AvalonCardActions.defaultSource")(function* (
  orgId: AvalonOrgId,
  row: QuestionRow,
  optionId: string,
) {
  const asked = row.widgetId;
  const shown = row.raiseWidgetId ?? row.widgetId;
  if (asked === null || shown === null || row.defaultLabel === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const cards = yield* sql<{
    widgetId: string;
    state: string;
    awaiting: string;
    closedAt: string | null;
  }>`SELECT widget_id AS "widgetId", state_json AS state, awaiting_json AS awaiting,
      closed_at AS "closedAt"
    FROM avalon_widgets WHERE org_id = ${orgId} AND chat_id = ${row.chatId}
      AND type = 'choice' AND widget_id IN ${sql.in([...new Set([asked, shown])])}
    ORDER BY widget_id`;
  const live = cards.find((one) => one.widgetId === shown);
  if (live === undefined || live.closedAt !== null || !cards.some((one) => one.widgetId === asked))
    return undefined;
  const state = Option.getOrUndefined(decodeChoice(live.state));
  const awaiting = Option.getOrElse(decodeAwaiting(live.awaiting), (): ReadonlyArray<string> => []);
  if (
    state === undefined ||
    state.answer !== null ||
    !awaiting.includes(row.personId) ||
    !state.options.some((one) => one.optionId === optionId && one.label === row.defaultLabel)
  )
    return undefined;
  const final = (yield* plansOf(orgId, shown)).get(optionId);
  return {
    widgetId: shown,
    final: final === undefined || isTaken(final) || isAnswered(final) ? undefined : final,
  };
});

/**
 * A raised question's action option, drawn again as a new card's would be: for the people its
 * card was drawn for, the chat's readers now and the record as it is now. Undefined when that
 * draw no longer holds, so the raised card leaves the option off.
 */
const revOf = (plan: CardPlan) => {
  const record = plan.kind === "take_default" ? plan.final : plan;
  return record !== null && "rev" in record ? record.rev : undefined;
};

export const redraw = Effect.fn("AvalonCardActions.redraw")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  sealed: CardPlan,
) {
  if (
    sealed.kind === "let_talk" ||
    sealed.kind === "filing" ||
    sealed.kind === "agent_create" ||
    sealed.kind === "space_archive" ||
    sealed.kind === "space_publish" ||
    sealed.kind === "space_manage" ||
    sealed.kind === "space_act" ||
    sealed.kind === "mail_rule" ||
    sealed.kind === "bill_sender" ||
    sealed.kind === "bill_duplicate" ||
    sealed.kind === "leaver" ||
    sealed.kind === "handover" ||
    sealed.kind === "relay_send" ||
    sealed.kind === "undo_repaid" ||
    sealed.kind === "correct_payment" ||
    sealed.kind === "invoice_amount" ||
    sealed.kind === "owed_expense" ||
    sealed.kind === "repay_partner" ||
    sealed.kind === "issue_invoice" ||
    isMailPlan(sealed) ||
    isFactCard(sealed) ||
    isTaken(sealed) ||
    isAnswered(sealed) ||
    isQuiet(sealed) ||
    isRuleHeld(sealed) ||
    isBankAlertPlan(sealed) ||
    isCharacterPlan(sealed) ||
    isProfilePlan(sealed) ||
    isConnectionNotePlan(sealed) ||
    isPrivateShare(sealed)
  )
    return undefined;
  const lead = {
    orgId,
    agentId: AvalonAgentId.make(sealed.draw.agentId),
    wakeupId: sealed.draw.wakeupId,
  };
  const turn = { drawn: sealed.draw, teammates: yield* teammatesIn(orgId, chatId) };
  const plan = yield* Effect.gen(function* () {
    const one =
      sealed.kind === "take_default"
        ? yield* drawDefault(lead, sealed.questionId, turn)
        : yield* drawRun(lead, actionOf(sealed), turn);
    return Option.some(one);
  }).pipe(
    Effect.catchTags({ AvalonChatError: () => Effect.succeed(Option.none<PresentedPlan>()) }),
  );
  if (Option.isNone(plan)) return undefined;
  const one =
    sealed.kind === "mark_repaid" && sealed.asExpense
      ? ordinaryExpenseOption(plan.value)?.plan
      : plan.value;
  if (one === undefined) return undefined;
  if (
    sealed.kind === "mark_repaid" &&
    one.kind === "mark_repaid" &&
    sealed.expense?.recordId !== one.expense?.recordId
  )
    return undefined;
  if ("recordId" in one && "recordId" in sealed && one.recordId !== sealed.recordId)
    return undefined;
  // The question's own words were written about the record as it was: changed since, it is left off.
  if (revOf(one) !== revOf(sealed)) return undefined;
  return { plan: one, label: labelOf(one), line: lineOf(one) };
});

const deferralCard = Effect.fn("AvalonCardActions.deferralCard")(function* (
  orgId: AvalonOrgId,
  itemId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
    WHERE org_id = ${orgId} AND widget_id = ${deferralWidgetId(orgId, itemId)}`;
  return row === undefined ? undefined : Option.getOrUndefined(decodeDeferralCard(row.state));
});

export type ActionTap = CatalogueTap;
type RunDeps = {
  readonly records: AvalonRecords["Service"];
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
  const money = moneyPlanOf(plan);
  if (money !== undefined && outcome !== undefined) yield* recordMoney(tap, money, outcome);
  return outcome;
});

/** A plan whose tap records company money: a money action, or an invoice picked for a credit. */
const moneyPlanOf = (plan: CardPlan) => {
  const ran = plan.kind === "take_default" ? plan.final : plan;
  return ran !== null &&
    (isMoneyAskPlan(ran) || (ran.kind === "invoice_choice" && ran.payment !== null))
    ? ran
    : undefined;
};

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
      plan.kind === "owed_expense"
        ? "money.own_expense"
        : cardHandover([plan]) === "books"
          ? "money.books"
          : "money.confirm",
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
  if (plan.kind === "space_archive") return yield* notAllowed("Answer on the archive card.");
  if (plan.kind === "space_publish") return yield* notAllowed("Answer on the publish card.");
  if (plan.kind === "space_manage") return yield* notAllowed("Answer on the Space's own card.");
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
  if (plan.kind === "undo_repaid") return yield* runOne(tap, plan, deps, []);
  if (isFactCard(plan)) return yield* runFactCard(tap, plan, deps.records);
  if (isQuiet(plan)) return yield* runQuiet(tap, plan);
  if (isRuleHeld(plan)) return yield* runRuleHeld(tap, plan);
  if (isCharacterPlan(plan)) return yield* runCharacterCard(tap, plan);
  if (isProfilePlan(plan)) return yield* runProfileCard(tap, plan);
  if (isConnectionNotePlan(plan)) return yield* runConnectionNoteCard(tap, plan);
  if (isPrivateShare(plan)) return yield* runPrivateShare(tap, plan);
  if (isAnswered(plan)) return yield* runAnswered(tap, plan, deps.chat);
  if (isTaken(plan))
    return yield* runTaken(
      {
        orgId: tap.orgId,
        personId: tap.personId,
        chatId: tap.widget.chatId,
        widgetId: tap.widget.widgetId,
      },
      plan,
    );
  if (plan.kind !== "take_default") return yield* runOne(tap, plan, deps, []);
  const row = yield* readQuestion(tap.orgId, plan.questionId);
  if (row !== undefined && row.personId !== tap.personId)
    return yield* notAllowed("Only the person it was asked of can answer this question.");
  if (
    row === undefined ||
    row.state !== "open" ||
    row.agentId !== plan.draw.agentId ||
    row.defaultLabel !== plan.label
  )
    return nothingDone(`${quoteLine(plan.question)} isn't open as it was`);
  if ((yield* defaultSource(tap.orgId, row, plan.optionId))?.widgetId !== plan.widgetId)
    return nothingDone(`the card that asked ${quoteLine(plan.question)} is gone or changed`);
  const why = yield* drawHolds(tap.orgId, plan.draw);
  if (why !== undefined) return nothingDone(why);
  // Both draws must still hold: the card that asked, and this one that takes its default.
  const done =
    plan.final === null
      ? undefined
      : yield* runOne(tap, plan.final, deps, [plan.draw], [plan.widgetId]);
  if (done?.title === NOTHING_DONE) return done;
  yield* answerCard(
    {
      orgId: tap.orgId,
      widgetId: plan.widgetId,
      personId: tap.personId,
      label: plan.label,
      now: tap.now,
    },
    deps.chat,
  );
  const went = {
    title: `Went with ${quoteLine(plan.label, 40)}`,
    text: "Answered on a later card.",
  };
  for (const widgetId of new Set([row.widgetId, row.raiseWidgetId]))
    if (widgetId !== null && widgetId !== tap.widget.widgetId)
      yield* deps.chat.closeReplaced({
        orgId: tap.orgId,
        widgetId: AvalonWidgetId.make(widgetId),
        outcome: went,
      });
  return (
    done ?? { title: went.title, text: `Answered ${quoteLine(plan.question)} with its default.` }
  );
});

/** Why closing this task does more than Undo puts back: its next comes, or its hand-back clears. */
const outgrowsUndo = (row: {
  readonly repeat: string | null;
  readonly handedBack: number | null;
}) =>
  repeatOf(row.repeat) !== undefined
    ? ("repeats" as const)
    : row.handedBack !== null
      ? ("handed_back" as const)
      : undefined;

/** Why Avalon won't take a done or drop as a question's default at its day, known when it is asked. */
export const untakenAtDay = Effect.fn("AvalonCardActions.untakenAtDay")(function* (
  orgId: AvalonOrgId,
  plan: CardPlan,
) {
  if (!takesAsDefault(plan)) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ repeat: string | null; handedBack: number | null }>`SELECT
      repeat_json AS repeat,
      CASE WHEN state IN ('done', 'dropped') THEN NULL ELSE handed_back_at END AS "handedBack"
    FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${plan.recordId}`;
  return row === undefined ? undefined : outgrowsUndo(row);
});

/**
 * A question's sealed done or drop, taken at its day as the asker, marked as its default
 * (`takenFor`), while the task is as offered and its drawer still could. False otherwise, or when
 * closing does more than Undo puts back: a repeating task's next (`AvalonRecords.spawnNext`), a
 * handed-back one's mark; or when putting it back would be refused.
 */
export const takeAtDay = Effect.fn("AvalonCardActions.takeAtDay")(function* (
  orgId: AvalonOrgId,
  plan: CardPlan,
  question: Pick<
    QuestionRow,
    "questionId" | "agentId" | "chatId" | "widgetId" | "raiseWidgetId" | "askedAt"
  >,
  records: AvalonRecords["Service"],
) {
  if (!takesAsDefault(plan) || plan.draw.agentId !== question.agentId) return false;
  const state = plan.kind === "done" ? "done" : "dropped";
  const row = yield* recordRow(orgId, { recordId: plan.recordId });
  if (row === undefined || row.rev !== plan.rev) return false;
  const sql = yield* SqlClient.SqlClient;
  const [more] = yield* sql<{
    repeat: string | null;
    handedBack: number | null;
    waitingKind: string | null;
    waitingId: string | null;
  }>`SELECT repeat_json AS repeat,
      CASE WHEN state IN ('done', 'dropped') THEN NULL ELSE handed_back_at END AS "handedBack",
      waiting_on_kind AS "waitingKind", waiting_on_id AS "waitingId" FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
  if (more === undefined || outgrowsUndo(more) !== undefined) return false;
  // Undo writes back who it waited on, which `update` checks is still here to wait on.
  if (more.waitingKind !== null && more.waitingId !== null) {
    const waits =
      more.waitingKind === "agent"
        ? { _tag: "agent" as const, agentId: AvalonAgentId.make(more.waitingId) }
        : { _tag: "person" as const, personId: AvalonPersonId.make(more.waitingId) };
    const back = yield* records
      .principalExists(orgId, waits, "to wait on")
      .pipe(Effect.as(true), Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }));
    if (!back) return false;
  }
  if ((yield* drawHolds(orgId, plan.draw)) !== undefined) return false;
  if (!(yield* teamMay(orgId, plan.draw, row, state))) return false;
  // A person's change since it was asked, or since it was offered, waits for its person.
  return yield* records
    .update(
      orgId,
      {
        actor: { _tag: "agent", agentId: question.agentId },
        via: "lead",
        chatId: question.chatId,
        // Its own cards say what Avalon went with, not that the task closed under them.
        answering: [question.widgetId, question.raiseWidgetId].filter((id) => id !== null),
        since: { at: question.askedAt, woke: [] },
      },
      row.key,
      { state },
      plan.rev,
      takenFor(question.questionId),
    )
    .pipe(
      Effect.as(true),
      Effect.catchIf(
        (error) => error.reason === "conflict" || isHelperRefusal(error),
        () => Effect.succeed(false),
      ),
    );
});

/** A start the queue refused after its run moved: the whole tap rolls back, and says so. */
const notStarted = (title: string) =>
  new AvalonChatError({
    reason: "conflict",
    message: `${quoteLine(title)} couldn't start just now, so nothing changed. Try again.`,
  });

/**
 * One sealed action, as this tap: a catalogue entry's check and run, or a deferral's start. The
 * draws it stands on are its own and those of any card it answers for.
 */
const runOne = Effect.fn("AvalonCardActions.runOne")(function* (
  tap: ActionTap,
  plan: Exclude<CardPlan, { readonly kind: "take_default" }>,
  deps: RunDeps,
  also: ReadonlyArray<CardDraw>,
  alsoAnswering: ReadonlyArray<string> = [],
) {
  const { orgId, personId } = tap;
  const ownerLevelAsk = Option.exists(
    decodeChoiceState(tap.widget.state),
    (card) => card.askId !== undefined && card.addressedTo?.kind === "owner_level",
  );
  const own =
    "draw" in plan ? [ownerLevelAsk ? { ...plan.draw, people: [personId] } : plan.draw] : [];
  const draws = [...own, ...also];
  const owner = yield* ownerLevel(orgId, personId);
  const entry = entryFor(plan);
  if (entry !== undefined)
    return yield* runTap(entry, plan, {
      tap,
      records: deps.records,
      chat: deps.chat,
      owner,
      draws,
      answering: [tap.widget.widgetId, ...alsoAnswering],
      values: tap.checkedSent === undefined ? {} : { checkedSent: tap.checkedSent },
    });
  switch (plan.kind) {
    case "start": {
      if (!owner || tap.memberId === undefined)
        return yield* notAllowed("Only an owner can start this.");
      const sql = yield* SqlClient.SqlClient;
      const [runRow] = yield* sql<{ state: string; dueAt: number | null }>`SELECT state,
          due_at AS "dueAt" FROM avalon_deferral_runs
        WHERE org_id = ${orgId} AND item_id = ${plan.itemId}`;
      if (
        runRow === undefined ||
        !PENDING_RUNS.includes(runRow.state) ||
        runRow.dueAt !== plan.dueAt
      )
        return nothingDone(`${quoteLine(plan.title)} isn't waiting to start any more`);
      const why = yield* drawsHold(orgId, draws);
      if (why !== undefined) return nothingDone(why);
      if (yield* (yield* AvalonDeferralStopSwitch).isStopped(orgId))
        return nothingDone("Avalon Flow's deferred work is stopped");
      const card = yield* deferralCard(orgId, plan.itemId);
      if (card === undefined) return nothingDone(`${quoteLine(plan.title)} is no longer open`);
      const item = {
        ...(plan.chat === null ? {} : { chat: AvalonChatId.make(plan.chat) }),
        ...(plan.sourceEvent === null
          ? {}
          : { source_event: AvalonEventId.make(plan.sourceEvent) }),
      };
      if ((yield* deferralLead(sql, orgId, item)) === undefined)
        return nothingDone("no agent can take it now");
      // The same start a fire or a [Start now] makes: one `deferral.due`, keyed by the due fire.
      // It returns false only before it writes; a refusal after the run moved fails the tap.
      const started = yield* (yield* makeDeferralStarter)({
        orgId,
        itemId: AvalonMemoryItemId.make(plan.itemId),
        dueAt: plan.dueAt,
        card,
        provenance: { _tag: "human", personId, memberId: tap.memberId },
        at: tap.now,
        now: tap.now,
        from: runRow.state,
        item,
      }).pipe(
        Effect.catchTags({
          AvalonEventQueueConflict: () => Effect.fail(notStarted(plan.title)),
          AvalonEventQueueRetiredAgent: () => Effect.fail(notStarted(plan.title)),
          AvalonEventQueueUnknownAgent: () => Effect.fail(notStarted(plan.title)),
          AvalonEventQueueUnknownEvent: () => Effect.fail(notStarted(plan.title)),
        }),
      );
      if (!started) return nothingDone(`${quoteLine(plan.title)} couldn't start`);
      return { title: "Started", text: `Started ${quoteLine(plan.title)}.` };
    }
    default:
      return yield* notAllowed("That action can't run from a card.");
  }
});
