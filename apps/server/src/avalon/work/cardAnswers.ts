import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonSendAnswer,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { isPrivateWriteRefused } from "../chat/AvalonChatRepository.ts";
import {
  type ChoiceAheadHandler,
  type ChoiceAnswerHandler,
  type ChoiceDismissHandler,
  type ChoiceRefusedHandler,
  AvalonChatService,
} from "../chat/AvalonChatServiceKey.ts";
import {
  isNotChecked,
  AvalonConnections,
  type StaleAsk,
} from "../connections/ConnectionsService.ts";
import { messageOutsideStamp, questionOutsideStamp, storedStamp } from "../lead/OutsideContent.ts";
import { sendHeldRelay } from "../lead/relayCard.ts";
import { cardDecision } from "../memory/decisions.ts";
import { AvalonMemoryChanges } from "../memory/MemoryChanges.ts";
import { runAgentCreation } from "../lead/agentUpdate.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holds } from "../people/AvalonHandovers.ts";
import { answerCard } from "../questions/openQuestions.ts";
import { dismissQuestion, undismissQuestion } from "../questions/dismissed.ts";
import * as CardActions from "../widgets/cardActions.ts";
import {
  type CardPlan,
  type FilingPlan,
  isCharacterPlan,
  isConnectionNotePlan,
  isPrivateShare,
  isProfilePlan,
  isQuiet,
  isRuleHeld,
  isStalePlan,
  planFor,
} from "../widgets/cardPlans.ts";
import { manageFromCard, publishFromCard } from "../spaceEngine/build/chatCard.ts";
import { takeMailFromCard, takePlanFromCard } from "../spaceEngine/feeds/mailCard.ts";
import { importAhead, importFromCard } from "../spaceEngine/build/importCard.ts";
import { takeLook } from "../spaceEngine/prints/offerLook.ts";
import { iso } from "../dayText.ts";

/** What a card's answer works out before its tap's transaction, for one that would take long. */
export const choiceAhead = Effect.fn("AvalonCardAnswers.ahead")(function* (
  input: Parameters<ChoiceAheadHandler>[0],
) {
  const plan = (yield* planFor(input))?.plan;
  if (plan?.kind === "space_act" && plan.files?.length) {
    const files = yield* Effect.serviceOption(AvalonFiles);
    if (Option.isSome(files)) yield* files.value.ensureTree(input.orgId);
  }
  return plan?.kind === "space_import" ? yield* importAhead(input, plan) : undefined;
});

export const runFilingChoice = Effect.fn("AvalonCardAnswers.filing")(function* (
  input: Pick<Parameters<ChoiceAnswerHandler>[0], "orgId" | "personId" | "via"> & {
    readonly plan: FilingPlan;
  },
) {
  const { orgId, personId, plan } = input;
  if (input.via !== "tap" || !(yield* holds(orgId, personId, "files")))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Ask an owner to review the Files card.",
    });
  if (!plan.apply) return { title: "Left as is", text: "No files changed." };
  const { agentId, wakeupId, people } = plan;
  const files = yield* Effect.serviceOption(AvalonFiles);
  if (Option.isNone(files))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Open Files to make this change.",
    });
  const { batchId } = yield* files.value.filing(
    orgId,
    { _tag: "agent", agentId, wakeupId, people },
    personId,
    plan.changes,
    plan.seal,
  );
  return { title: "Applied", text: "The files are changed as shown.", files: { batchId } };
});

const leavesAsIs = (plan: CardPlan | undefined) =>
  plan?.kind === "agent_create"
    ? !plan.create
    : plan?.kind === "character_keep" ||
      plan?.kind === "profile_keep" ||
      plan?.kind === "connection_note_keep" ||
      plan?.kind === "rule_held_keep";

/**
 * The owner's answer on a choice card Avalon asked for itself, run in the tap's transaction. Work
 * that takes long, such as a receipt's PDF, starts once the tap commits.
 */
export const answerChoice = (input: Parameters<ChoiceAnswerHandler>[0], scope: Scope.Scope) =>
  answer(input, scope).pipe(
    // Asked in one person's own chat: someone who may no longer decide can still put it away.
    Effect.catchIf(
      (error) =>
        error._tag === "AvalonChatError" &&
        error.reason === "not_allowed" &&
        input.via === "tap" &&
        leavesAsIs(input.plan),
      () => Effect.succeed({ title: "Closed", text: "You can no longer decide this." }),
    ),
  );

const answer = Effect.fn("AvalonCardAnswers.answer")(function* (
  input: Parameters<ChoiceAnswerHandler>[0],
  scope: Scope.Scope,
) {
  const sql = yield* SqlClient.SqlClient;
  const subscriptions =
    input.plan?.kind === "space_manage" && input.plan.change.do === "take_subscriptions";
  if (input.off?.length && !subscriptions)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "No line of this card can be taken off.",
    });
  if (input.plan?.kind === "filing") return yield* runFilingChoice({ ...input, plan: input.plan });
  if (input.plan?.kind === "agent_create") return yield* runAgentCreation(input, input.plan);
  if (input.plan?.kind === "space_publish") {
    if (input.via !== "tap")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Publish a Space from its card's own buttons.",
      });
    return yield* publishFromCard({ ...input, chatId: input.widget.chatId }, input.plan);
  }
  if (input.plan?.kind === "space_manage") {
    if (input.via !== "tap")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Change a Space from its card's own buttons.",
      });
    const { change, version } = input.plan;
    if (change.do === "take_subscriptions")
      return yield* takePlanFromCard(input, {
        space: input.plan.space,
        version,
        sealed: change.plan,
        off: input.off ?? [],
        requestId: `own-plan:${input.widget.widgetId}`,
      });
    return change.do === "take_mail"
      ? yield* takeMailFromCard(input, { ...change, version })
      : yield* manageFromCard(input, { ...input.plan, change });
  }
  if (input.plan?.kind === "print_look") {
    if (input.via !== "tap")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Use a look from its card's own buttons.",
      });
    return yield* takeLook(input, input.plan);
  }
  if (input.plan?.kind === "space_import") {
    if (input.via !== "tap")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Add these from the card's own buttons.",
      });
    return yield* importFromCard(
      { orgId: input.orgId, personId: input.personId, widgetId: input.widget.widgetId },
      input.plan,
    );
  }
  const followOn = <E, R>(message: string, work: Effect.Effect<void, E, R>) =>
    sql
      .withTransaction(work)
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(message, { widgetId: input.widget.widgetId, cause }),
        ),
      );
  if (
    typeof input.widget.state === "object" &&
    input.widget.state !== null &&
    "askId" in input.widget.state
  ) {
    if (input.via !== "tap")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Answer it on the card.",
      });
    // Without a plan, `AvalonAsks.answer` found an agent's plain answer: it is a decision.
    if (input.plan === undefined) {
      yield* followOn("Avalon couldn't prepare the card decision", saveDecision(input, scope));
      return undefined;
    }
    const done = yield* CardActions.run(input, input.plan, {
      chat: yield* AvalonChatService,
    });
    // A connection's Confirm moved its proposal to sending, or stale: the send runs once it commits.
    if (input.plan.kind === "mail_read" && done !== undefined && !isStalePlan(done)) {
      const connections = yield* AvalonConnections;
      yield* sql.afterCommit(
        afterTap(connections.sendAsk(input.orgId, input.plan.connectionAskId), scope),
      );
    }
    if (input.plan.kind === "mail_send")
      yield* sql.afterCommit(afterTap(sendConfirmed(input, input.plan.connectionAskId), scope));
    // In the tap's transaction: if the words can't go, the tap rolls back and tapping again sends.
    if (input.plan.kind === "relay_send") yield* sendHeldRelay(input.orgId, input.plan);
    return done;
  }
  if (
    input.plan !== undefined &&
    (input.plan.kind === "asked" ||
      isProfilePlan(input.plan) ||
      isConnectionNotePlan(input.plan)) &&
    input.via !== "tap"
  )
    return yield* new AvalonChatError({ reason: "not_allowed", message: "Answer it on the card." });
  // Avalon's own route, suggestion, sender, leaver, quiet-run and character cards: no
  // decision to remember.
  if (
    input.plan?.kind === "bill_sender" ||
    input.plan?.kind === "leaver" ||
    input.plan?.kind === "asked" ||
    (input.plan !== undefined &&
      (isQuiet(input.plan) ||
        isRuleHeld(input.plan) ||
        isCharacterPlan(input.plan) ||
        isProfilePlan(input.plan) ||
        isConnectionNotePlan(input.plan) ||
        isPrivateShare(input.plan)))
  )
    return yield* CardActions.run(input, input.plan, {
      chat: yield* AvalonChatService,
    });
  // The option's sealed action runs here, as this tap, before anything the card answers.
  const ran =
    input.plan === undefined
      ? undefined
      : yield* CardActions.run(input, input.plan, {
          chat: yield* AvalonChatService,
        });
  // An agent's open question on this card is answered: its default is never taken.
  const sentBack = yield* answerCard(
    {
      orgId: input.orgId,
      widgetId: input.widget.widgetId,
      personId: input.personId,
      label: input.option.label,
      approves: input.option.kind === "yes",
      via: input.via,
      now: input.now,
    },
    yield* AvalonChatService,
  );
  const asked = yield* (yield* AvalonConnections).answerAsk({
    orgId: input.orgId,
    widgetId: input.widget.widgetId,
    personId: input.personId,
    confirmed: input.option.kind === "yes",
    via: input.via,
    now: input.now,
    ...(input.checkedSent === undefined ? {} : { checkedSent: input.checkedSent }),
  });
  if (asked !== undefined && asked._tag !== "declined")
    yield* sql.afterCommit(afterTap(sendAsked(input, asked), scope));
  // An agent's question the owner level answered is a decision; Avalon's own cards record elsewhere.
  // An Approve that found its long draft changed decided nothing.
  if (asked === undefined && !(sentBack !== undefined && "refused" in sentBack))
    yield* followOn("Avalon couldn't prepare the card decision", saveDecision(input, scope));
  if (ran !== undefined) return ran;
  if (asked?._tag === "declined") return { title: "Not sent", text: "Nothing was sent." };
  return sentBack;
});

/**
 * After a Confirm refused for its sent-mail tick: a card that doesn't show the warning that stands
 * is redrawn with it, so the person has the box to tick.
 */
export const refusedChoice = Effect.fn("AvalonCardAnswers.refused")(function* (
  input: Parameters<ChoiceRefusedHandler>[0],
) {
  if (!isNotChecked(input.error)) return;
  const chat = yield* AvalonChatService;
  yield* (yield* AvalonConnections).redrawWarning(input.orgId, input.widgetId, (card) =>
    chat
      .setSendCard({ ...card, orgId: input.orgId, widgetId: AvalonWidgetId.make(card.widgetId) })
      .pipe(
        Effect.mapError((cause) =>
          isChatError(cause)
            ? cause
            : new AvalonChatError({
                reason: "unavailable",
                message: "Avalon Flow is unavailable.",
              }),
        ),
      ),
  );
});

/**
 * A person's Dismiss on a card, or their Undo of it, in the tap's transaction. A question it asks
 * closes as dismissed, and the Undo opens it again.
 */
export const dismissChoice = Effect.fn("AvalonCardAnswers.dismiss")(function* (
  input: Parameters<ChoiceDismissHandler>[0],
) {
  const card = { orgId: input.orgId, widgetId: input.widget.widgetId, personId: input.personId };
  if (input.undo) yield* undismissQuestion({ ...card, dismissedAt: input.dismissedAt });
  else yield* dismissQuestion({ ...card, now: input.now });
});

/**
 * The outside-read stamp of the turn that wrote this card, if any: an ask's stored stamp,
 * the card's posting turn (non-ask cards like list proposals), or the original question's
 * stamp/turn (re-raised, reopened, or undo-note cards).
 */
const cardOutsideSource = Effect.fn("AvalonCardAnswers.cardOutsideSource")(function* (
  input: Pick<Parameters<ChoiceAnswerHandler>[0], "orgId" | "widget" | "plan">,
) {
  const { orgId, widget, plan } = input;
  if (
    typeof widget.state === "object" &&
    widget.state !== null &&
    "askId" in widget.state &&
    typeof widget.state.askId === "string"
  )
    return yield* storedStamp(orgId, `ask-source:${widget.state.askId}`);
  const direct = yield* messageOutsideStamp(orgId, widget.messageId);
  if (direct !== undefined) return direct;
  const planQuestionId =
    plan !== undefined && "questionId" in plan && typeof plan.questionId === "string"
      ? plan.questionId
      : undefined;
  if (planQuestionId !== undefined) return yield* questionOutsideStamp(orgId, planQuestionId);
  const sql = yield* SqlClient.SqlClient;
  const [question] = yield* sql<{ questionId: string }>`SELECT question_id AS "questionId"
    FROM avalon_questions
    WHERE org_id = ${orgId}
      AND (widget_id = ${widget.widgetId} OR raise_widget_id = ${widget.widgetId})
    ORDER BY asked_at DESC, question_id LIMIT 1`;
  return question === undefined
    ? undefined
    : yield* questionOutsideStamp(orgId, question.questionId);
});

/** Saves the answer to memory once the tap commits, when the owner or a co-owner gave it. */
const saveDecision = Effect.fn("AvalonCardAnswers.saveDecision")(function* (
  input: Parameters<ChoiceAnswerHandler>[0],
  scope: Scope.Scope,
) {
  const memory = yield* Effect.serviceOption(AvalonMemoryChanges);
  if (Option.isNone(memory) || !(yield* ownerLevel(input.orgId, input.personId))) return;
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ handle: string }>`SELECT handle FROM avalon_people
    WHERE org_id = ${input.orgId} AND person_id = ${input.personId}`;
  const outsideSource = input.outsideSource ?? (yield* cardOutsideSource(input));
  const decision = cardDecision({
    orgId: input.orgId,
    widget: input.widget,
    label: input.option.label,
    by: person?.handle ?? input.personId,
    ...(outsideSource === undefined ? {} : { outsideSource }),
  });
  if (decision !== undefined)
    yield* sql.afterCommit(afterTap(memory.value.recordDecision(input.orgId, decision), scope));
});

const isChatError = Schema.is(AvalonChatError);

/** A send card's outcome line, and the same mail on a fresh card when it came back. */
const showOutcome = Effect.fn("AvalonCardAnswers.outcome")(function* (
  orgId: AvalonOrgId,
  widgetId: string,
  state: "sending" | "sent" | "failed",
  why: string | null,
  back: { readonly fresh?: StaleAsk | undefined; readonly outdated?: StaleAsk | undefined },
  now: number,
  answer?: AvalonSendAnswer,
) {
  const chat = yield* AvalonChatService;
  const connections = yield* AvalonConnections;
  const card = { orgId, widgetId: AvalonWidgetId.make(widgetId) };
  // Printed before anything is drawn: no transaction waits on it.
  const { reason, fresh } =
    back.outdated === undefined || why === null
      ? { reason: why, fresh: back.fresh }
      : yield* connections.remade(orgId, back.outdated, why);
  const said =
    fresh === undefined || reason === null
      ? reason
      : yield* connections.freshOutcome(orgId, fresh, reason);
  const at = iso(yield* Clock.currentTimeMillis);
  const outcome = { state, reason: said, at, ...(answer === undefined ? {} : { answer }) };
  // A chat that turned shared since the Confirm refuses the owner-only write: the status still
  // lands, without its reason or who an answer went to, and the mail is not drawn there again.
  const told = yield* chat.setSendOutcome({ ...card, outcome }).pipe(
    Effect.as(true),
    Effect.catchIf(isPrivateWriteRefused, () =>
      chat
        .setSendOutcome({ ...card, outcome: { state, reason: null, at }, audience: "chat" })
        .pipe(Effect.as(false)),
    ),
  );
  if (state === "sending") return;
  // Another card for the same mail takes the warning that this try may have gone, or loses it.
  const redrawn = yield* connections.openWarnings(orgId, widgetId);
  for (const one of redrawn)
    yield* chat
      .setSendCard({ ...one, orgId, widgetId: AvalonWidgetId.make(one.widgetId) })
      .pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Avalon couldn't redraw a card for the same mail", { cause }),
        ),
      );
  yield* drawAgain(orgId, told ? fresh : undefined, now);
});

/** `showOutcome`, telling the agent of a mail that was to come back and is still owed its card. */
const showSettled = Effect.fn("AvalonCardAnswers.settled")(function* (
  ...args: Parameters<typeof showOutcome>
) {
  const [orgId, , , , { outdated }] = args;
  if (outdated === undefined) return yield* showOutcome(...args);
  const { notBack } = yield* AvalonConnections;
  const tell = notBack(orgId, outdated.row.askId);
  yield* showOutcome(...args).pipe(
    Effect.tapCause(() => tell),
    Effect.andThen(tell),
  );
});

const drawAgain = Effect.fn("AvalonCardAnswers.drawAgain")(function* (
  orgId: AvalonOrgId,
  fresh: StaleAsk | undefined,
  now: number,
) {
  if (fresh === undefined) return;
  const chat = yield* AvalonChatService;
  const connections = yield* AvalonConnections;
  const sql = yield* SqlClient.SqlClient;
  // The fresh proposal and its card commit together, or neither does.
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const again = yield* connections.freshAsk(orgId, fresh, now);
      if (again === undefined) return;
      if (again.open !== undefined) return yield* again.open;
      const drawn = yield* chat.ask(again.agent, {
        chatId: again.chatId,
        clientMessageId: `${STORED_ID.connectionAsk}${again.askId}`,
        question: again.card.question,
        detail: again.card.detail,
        options: [
          { label: "Confirm", kind: "yes" },
          { label: "Cancel", kind: "no" },
        ],
        send: again.card.send,
        ...(again.addressedTo === undefined ? {} : { addressedTo: again.addressedTo }),
      });
      yield* again.bind(drawn.widgetId);
    }),
  );
});

/**
 * After the owner's Confirm on a send card: the card says sending, then sent or failed with
 * the reason. A card whose file changed, or whose send failed, says so and the same mail follows.
 */
const sendAsked = Effect.fn("AvalonCardAnswers.send")(function* (
  input: Parameters<ChoiceAnswerHandler>[0],
  asked: Exclude<
    NonNullable<Effect.Success<ReturnType<AvalonConnections["Service"]["answerAsk"]>>>,
    { _tag: "declined" }
  >,
) {
  const connections = yield* AvalonConnections;
  const widgetId = input.widget.widgetId;
  if (asked._tag === "stale")
    return yield* showSettled(input.orgId, widgetId, "failed", asked.reason, asked, input.now);
  yield* showOutcome(input.orgId, widgetId, "sending", null, {}, input.now);
  const done = yield* connections.sendAsk(input.orgId, asked.askId);
  yield* showSettled(input.orgId, widgetId, done.state, done.reason, done, input.now, done.answer);
});

/** After a Confirm on an ask's card: what the tap left its proposal as, sent or shown failed. */
const sendConfirmed = Effect.fn("AvalonCardAnswers.sendConfirmed")(function* (
  input: Parameters<ChoiceAnswerHandler>[0],
  connectionAskId: string,
) {
  const asked = yield* (yield* AvalonConnections).confirmed(input.orgId, connectionAskId);
  if (asked !== undefined) yield* sendAsked(input, asked);
});

/** At start, before any new tap: sends a restart cut off end as failed, with the mail again. */
export const resumeInterruptedSends = Effect.fn("AvalonCardAnswers.resume")(function* (
  orgId: AvalonOrgId,
  startedAt: number,
) {
  const outcomes = yield* (yield* AvalonConnections).interruptedSends(orgId, startedAt);
  for (const one of outcomes)
    yield* showSettled(orgId, one.widgetId, one.state, one.reason, one, startedAt, one.answer).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't reopen a cut-off send", { cause }),
      ),
    );
});

/** Runs once the tap committed, on its own; a failure is logged, and asking again makes it. */
const afterTap = <A, E, R>(effect: Effect.Effect<A, E, R>, scope: Scope.Scope) =>
  effect.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon couldn't finish a card's work", { cause }),
    ),
    Effect.forkIn(scope),
    Effect.asVoid,
  );
