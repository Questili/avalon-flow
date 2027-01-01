import { AVALON_COMPOSER_COPY, AVALON_MESSAGE_MAX_LENGTH } from "./avalonOutbox.ts";
import {
  decodeAvalonAskBlocks,
  AVALON_ASK_BLOCKS_VERSION,
  AVALON_ASK_SUBMIT_ACTION,
  type AvalonAskBlock,
  type AvalonAskButton,
  type AvalonAskSubmit,
} from "@t3tools/contracts/avalonAsk";
import {
  AVALON_CHOICE_DISMISS_ACTION,
  avalonIsPeopleChat,
  avalonOwnerLevel,
  type AvalonAskRefAsked,
  type AvalonChoiceCardState,
  type AvalonChoiceOption,
  type AvalonMessage,
  type AvalonPersonAccess,
  type AvalonPersonId,
  type AvalonWaitingItem,
  type AvalonWidget,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { mSource, msg, type M } from "gt-i18n";

import { type AvalonCardBar, avalonQuestionBar } from "./avalonCardBar.ts";

import {
  avalonChoiceActInput,
  avalonChoiceCardState,
  avalonChoiceCardView,
  avalonChoiceDismissible,
  type AvalonChoiceCardView,
} from "./avalonChoicePresentation.ts";

export type { AvalonAskInPlaceCard, AvalonAsksGetResult } from "./avalonAskRead.ts";

// Only a card that carries blocks is decoded again as an ask; every other card draws as before.
export const avalonHasAskBlocks = (widget: AvalonWidget | undefined): widget is AvalonWidget =>
  typeof widget?.state === "object" && widget.state !== null && "blocks" in widget.state;

/** Who looks at the card, as the session knows them; the host decides at the tap. */
export interface AvalonAskViewer {
  readonly personId: AvalonPersonId | null;
  readonly access: AvalonPersonAccess | null;
}

/**
 * Whom the card asks: named people, or anyone at the owner level when the tap comes.
 */
export type AvalonAskAddressee =
  | { readonly kind: "person"; readonly personIds: ReadonlyArray<AvalonPersonId> }
  | { readonly kind: "owner_level" };

export type AvalonAskShowView =
  | { readonly kind: "text"; readonly text: string; readonly heading: boolean }
  | {
      readonly kind: "table";
      readonly rows: ReadonlyArray<{
        readonly label: string;
        readonly value: string;
        readonly was: string | null;
      }>;
    }
  /** A block this build doesn't know: its plain words. */
  | { readonly kind: "fallback"; readonly text: string };

export type AvalonAskInputView =
  | {
      readonly kind: "value";
      readonly id: string;
      readonly label: string;
      /** The host's suggestion: what an untouched field submits. */
      readonly suggestion: string | null;
      readonly format: "text" | "amount" | "date" | "email" | "number";
    }
  | { readonly kind: "words"; readonly id: string; readonly label: string }
  | { readonly kind: "fallback"; readonly text: string };

export interface AvalonAskButtonView {
  readonly id: string;
  readonly label: string;
  /** The one primary button; drawn first, the rest stay quiet. */
  readonly main: boolean;
  /** The card's own type for this answer (`avalonQuestionBar`). */
  readonly kind: "yes" | "no" | null;
  readonly refusal: AvalonChoiceOption["refusal"] | null;
  readonly does: "answer" | "submit" | "action";
  /** The host's facts line, drawn above the button so the button is read last. */
  readonly line: string | null;
  /** The host marks it as the owner's or co-owner's own tap. */
  readonly protected: boolean;
  /** Whether this viewer is offered the tap; the host refuses any other. */
  readonly mayTap: boolean;
}

interface AvalonAskWho {
  readonly addressedTo: AvalonAskAddressee;
  /** Whether this viewer is offered the card's taps at all. */
  readonly mayTap: boolean;
  /** Who answered, by name then; null while open or from a host that doesn't say. */
  readonly answeredBy: { readonly personId: AvalonPersonId; readonly name: string | null } | null;
  /** "Dispatch is told you answered.": who hears of an answer given outside the asking chat. */
  readonly told: string | null;
}

export type AvalonAskView =
  | (AvalonAskWho & {
      readonly kind: "blocks";
      readonly show: ReadonlyArray<AvalonAskShowView>;
      readonly ask: ReadonlyArray<AvalonAskInputView>;
      /** Main first, then the host's order. */
      readonly buttons: ReadonlyArray<AvalonAskButtonView>;
      /** The host's one status line, such as "Owner or co-owner". */
      readonly status: string | null;
      /** What was asked, kept for the card once it ends. */
      readonly question: string;
      /** An answer in words: the person's own, as the host took them. */
      readonly answerWords: string | null;
      /** How it was answered: Dismiss, a tap on the card (with any words filled in), or a reply. */
      readonly answeredHow: "dismissed" | "card" | "reply" | null;
    })
  /** Draw the card's question, detail and options as before (`avalonChoiceCardView`). */
  | (AvalonAskWho & { readonly kind: "legacy" });

/** What the card is, apart from who looks at it. */
export interface AvalonAskCard {
  readonly addressedTo: AvalonAskAddressee;
  /** Closed by the host: answered, dismissed, replaced or expired. */
  readonly closed: boolean;
}

/** Whom a card asks: the host's `addressedTo`, else (an older card) whom it awaits. */
const avalonAskAddressee = (
  state: Pick<AvalonChoiceCardState, "addressedTo">,
  widget: Pick<AvalonWidget, "awaiting">,
): AvalonAskAddressee => {
  const to = state.addressedTo;
  if (to === undefined) return { kind: "person", personIds: widget.awaiting };
  return to.kind === "owner_level" ? to : { kind: "person", personIds: [to.personId] };
};

// Decoded, an unknown block has only `type` and `fallback`, so a field tells the known ones apart.
const showView = (block: AvalonAskBlock): AvalonAskShowView => {
  if ("text" in block) return { kind: "text", text: block.text, heading: block.heading === true };
  if ("rows" in block) {
    return {
      kind: "table",
      rows: block.rows.map((row) => ({ label: row.label, value: row.value, was: row.was ?? null })),
    };
  }
  return { kind: "fallback", text: block.fallback };
};

const inputView = (block: AvalonAskBlock): AvalonAskInputView => {
  if (!("id" in block)) return { kind: "fallback", text: block.fallback };
  if (block.type === "value") {
    return {
      kind: "value",
      id: block.id,
      label: block.label,
      suggestion: block.value ?? null,
      format: block.format ?? "text",
    };
  }
  return { kind: block.type, id: block.id, label: block.label };
};

const doesOf = (button: AvalonAskButton): AvalonAskButtonView["does"] =>
  typeof button.does === "string" ? button.does : "action";

/** Who hears of an answer, and how an ask's line in the asking chat ended: never the answer. */
const AVALON_ASK_TOLD_COPY = {
  told: (to: string, name: string | null) =>
    `${to} is told ${name === null ? "you" : name} answered.`,
  answered: "Answered",
  withdrawn: "Withdrawn",
  replaced: "Replaced by a newer question",
  expired: (day: string) => `No answer by ${day}`,
  moot: "No longer needed",
  stale: "Nothing was done",
} as const;

function who(
  state: AvalonChoiceCardState,
  viewer: AvalonAskViewer,
  card: AvalonAskCard,
): AvalonAskWho {
  const open =
    !card.closed &&
    state.answer === null &&
    state.dismissed === undefined &&
    state.replaced !== true;
  const addressed =
    card.addressedTo.kind === "owner_level"
      ? avalonOwnerLevel(viewer.access ?? undefined)
      : viewer.personId !== null && card.addressedTo.personIds.includes(viewer.personId);
  const answeredBy =
    state.decidedBy !== undefined
      ? { personId: state.decidedBy.personId, name: state.decidedBy.name }
      : state.answer === null
        ? null
        : { personId: state.answer.personId, name: null };
  const told =
    state.toldTo === undefined || answeredBy === null
      ? null
      : AVALON_ASK_TOLD_COPY.told(
          state.toldTo,
          answeredBy.personId === viewer.personId ? null : answeredBy.name,
        );
  return { addressedTo: card.addressedTo, mayTap: open && addressed, answeredBy, told };
}

/** How a private ask ended, on its line in the asking chat; null while it is open. */
export function avalonAskRefStatus(message: Pick<AvalonMessage, "askRef">): string | null {
  const ended = message.askRef?.ended;
  if (ended === undefined) return null;
  if (ended.stale === true) return AVALON_ASK_TOLD_COPY.stale;
  if (ended.ending === "expired")
    return AVALON_ASK_TOLD_COPY.expired(
      formatAvalonWhen(Date.parse(ended.at), "day", { zone: "UTC" }),
    );
  return AVALON_ASK_TOLD_COPY[ended.ending];
}

/** The asking chat's line for an owner card from there: what it asks, in the reader's language. */
export function avalonAskRefAskedLine(asked: AvalonAskRefAsked, resolve: M = mSource): string {
  const { agent } = asked;
  switch (asked.what) {
    case "payment":
      return resolve(msg`${{ agent }} asked the owners to confirm a payment.`);
    case "email":
      return resolve(msg`${{ agent }} asked the owners to approve an email.`);
    case "calendar":
      return resolve(msg`${{ agent }} asked the owners to confirm a calendar change.`);
    case "delete":
      return resolve(msg`${{ agent }} asked the owners to confirm a delete.`);
    case "access":
      return resolve(msg`${{ agent }} asked the owners to confirm an access change.`);
    case "action":
      return resolve(msg`${{ agent }} asked the owners to confirm an action.`);
  }
}

/** Whom an ask card asks, at its top, in the same words on web and phone. */
export const AVALON_ASK_FOR_COPY = {
  forOwners: "For owners",
  forPerson: (name: string) => `For ${name}`,
  forYou: "For you",
} as const;

/** Whether the card names whom it asks: not to the one person it asks, in their direct chat. */
export function avalonAskForShown(
  addressedTo: AvalonAskAddressee,
  viewerPersonId: AvalonPersonId | null,
  direct: boolean,
): boolean {
  return !(
    direct &&
    viewerPersonId !== null &&
    addressedTo.kind === "person" &&
    addressedTo.personIds.length === 1 &&
    addressedTo.personIds[0] === viewerPersonId
  );
}

/** Said on an ask card in a chat others read, before anyone answers: the card shows its answer. */
export const AVALON_ASK_SHARED_COPY = msg("Everyone in this chat will see your answer.");

/** Only where the chat is known not to be one person's own (`direct` false), to one who may answer. */
export const avalonAskSharedShown = (direct: boolean | undefined, mayTap: boolean) =>
  direct === false && mayTap;

/**
 * Whether a card's chat is a 1:1 chat (agent direct chat or 1:1 people chat); undefined while that
 * chat is not read yet, so a card shows its neutral form instead of a guess.
 */
export const avalonChatDirect = (
  chat: { readonly kind: string; readonly teamId?: string | null } | null | undefined,
) =>
  chat == null
    ? undefined
    : chat.kind === "direct" ||
      avalonIsPeopleChat({ kind: chat.kind, teamId: chat.teamId ?? null });

export const AVALON_ASK_WORDS_COPY = {
  send: "Send",
  cancel: "Cancel",
  placeholder: "Your answer",
  openHint: "Opens a box for your own words",
} as const;

/**
 * A card whose only input is its words ("Something else"): the box stays shut until that one
 * submit button is tapped, then opens under the buttons with its own Send. Null for any other.
 */
export function avalonAskWordsOnTap(
  view: Pick<Extract<AvalonAskView, { kind: "blocks" }>, "ask" | "buttons">,
): {
  readonly input: Extract<AvalonAskInputView, { kind: "words" }>;
  readonly button: AvalonAskButtonView;
} | null {
  const inputs = view.ask;
  const submits = view.buttons.filter((button) => button.does === "submit");
  const [input] = inputs;
  const [button] = submits;
  return inputs.length === 1 && input?.kind === "words" && submits.length === 1 && button
    ? { input, button }
    : null;
}

/** An ask's buttons as its bar (`avalonQuestionBar`). */
export const avalonAskBar = (
  view: Extract<AvalonAskView, { kind: "blocks" }>,
  dismissible: boolean,
  resolve: M = mSource,
): AvalonCardBar => {
  const words = avalonAskWordsOnTap(view)?.button.id;
  return avalonQuestionBar(
    view.buttons.map((one) => ({ ...one, words: one.id === words, disabled: !one.mayTap })),
    dismissible,
    resolve,
  );
};

/**
 * One card's view for web and phone alike: its blocks when this build draws them, else `legacy`
 * for the question and options. Only the host's words are drawn; the host decides every tap.
 */
export function avalonAskView(
  state: AvalonChoiceCardState,
  viewer: AvalonAskViewer,
  card: AvalonAskCard,
): AvalonAskView {
  const asked = who(state, viewer, card);
  const blocks = state.blocks === undefined ? null : decodeAvalonAskBlocks(state.blocks);
  if (blocks === null || blocks.v > AVALON_ASK_BLOCKS_VERSION) return { ...asked, kind: "legacy" };
  const indexOf = (does: AvalonAskButtonView["does"]) =>
    blocks.buttons.findIndex((button) => doesOf(button) === does);
  const answers = blocks.buttons.filter((button) => doesOf(button) === "answer");
  const isChoice = answers.length > 1;
  const yes = state.options.find((option) => option.kind === "yes")?.optionId;
  const marked = blocks.buttons.findIndex((button) => button.main === true);
  // Several answers stand level: a host marks the first of them, which recommends nothing.
  const refusals = state.options.filter((option) => option.kind === "no").length;
  const level =
    yes === undefined &&
    answers.length - refusals > 1 &&
    (marked === -1 || doesOf(blocks.buttons[marked]!) === "answer");
  const main = level
    ? -1
    : marked !== -1
      ? marked
      : indexOf("submit") !== -1
        ? indexOf("submit")
        : isChoice
          ? blocks.buttons.findIndex((button) => button.id === yes)
          : indexOf("answer");
  const ownerLevel = avalonOwnerLevel(viewer.access ?? undefined);
  const optionOf = (id: string) => state.options.find((option) => option.optionId === id);
  const buttons = blocks.buttons.map((button, index): AvalonAskButtonView => ({
    id: button.id,
    label: button.label,
    main: index === main,
    does: doesOf(button),
    // A card posted before its default buttons carried their line keeps it on the option.
    line: button.line ?? optionOf(button.id)?.action?.line ?? null,
    kind: optionOf(button.id)?.kind ?? null,
    refusal: optionOf(button.id)?.refusal ?? null,
    protected: button.protected === true,
    mayTap: asked.mayTap && (button.protected !== true || ownerLevel),
  }));
  return {
    ...asked,
    kind: "blocks",
    show: blocks.show.map(showView),
    ask: blocks.ask.map(inputView),
    buttons: [...buttons.filter((button) => button.main), ...buttons.filter((b) => !b.main)],
    status: ownersStatusRepeat(card.addressedTo, blocks.status?.text)
      ? null
      : (blocks.status?.text ?? null),
    question: oneLine(state.question),
    answerWords: state.answerWords?.trim() || null,
    answeredHow:
      state.answer?.optionId === AVALON_CHOICE_DISMISS_ACTION
        ? "dismissed"
        : state.answer !== null
          ? "card"
          : state.answerWords !== undefined
            ? "reply"
            : null,
  };
}

// The host's owner-level status says what the card's "For owner or co-owner" line already does.
const ownersStatusRepeat = (addressedTo: AvalonAskAddressee, status: string | undefined) =>
  addressedTo.kind === "owner_level" &&
  status?.trim().toLowerCase() === AVALON_ASK_FOR_COPY.forOwners.slice("For ".length).toLowerCase();

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** An ended ask, in two lines: what was asked, and what came of it. */
export interface AvalonAskEndedView {
  readonly question: string;
  readonly outcome: string;
}

const AVALON_ASK_ENDED_COPY = {
  youDismissed: msg("You dismissed this."),
  theyDismissed: (name: string) => msg`${{ name }} dismissed this.`,
  youAnswered: (value: string) => msg`You answered: “${{ value }}”`,
  theyAnswered: (name: string, value: string) => msg`${{ name }} answered: “${{ value }}”`,
} as const;

/**
 * The ended card's two lines. `settled` is what the choice card already knows: the chosen label
 * and whose it was, the host's outcome, and its closed line ("Withdrawn by Finance.").
 */
export function avalonAskEnded(
  view: Extract<AvalonAskView, { kind: "blocks" }>,
  viewerPersonId: AvalonPersonId | null,
  settled: {
    readonly answer: { readonly label: string; readonly personId: AvalonPersonId } | null;
    readonly outcome: { readonly text: string } | null;
    readonly closedLine: string;
  },
  resolve: M = mSource,
): AvalonAskEndedView {
  const by =
    view.answeredBy ?? (settled.answer === null ? null : { ...settled.answer, name: null });
  const mine = by !== null && by.personId === viewerPersonId;
  const who = by === null ? null : mine ? "You" : (by.name ?? "Someone");
  const came = settled.outcome?.text.trim() ?? "";
  const says = came !== "" && came !== settled.answer?.label;
  const outcome =
    view.answeredHow === "dismissed" && who !== null
      ? resolve(
          mine ? AVALON_ASK_ENDED_COPY.youDismissed : AVALON_ASK_ENDED_COPY.theyDismissed(who),
        )
      : view.answeredHow === "card" && view.answerWords !== null && who !== null && !says
        ? resolve(
            mine
              ? AVALON_ASK_ENDED_COPY.youAnswered(view.answerWords)
              : AVALON_ASK_ENDED_COPY.theyAnswered(who, view.answerWords),
          )
        : view.answeredHow !== "card" && view.answerWords !== null && who !== null
          ? `${who} replied: “${view.answerWords}”`
          : says
            ? came
            : settled.answer !== null && who !== null
              ? `${who} chose “${oneLine(settled.answer.label)}”.`
              : settled.closedLine;
  return { question: view.question, outcome };
}

/** `avalonAskView` for a card as it arrives; null for anything but a choice card. */
export function avalonAskWidgetView(
  widget: AvalonWidget,
  viewer: AvalonAskViewer,
): AvalonAskView | null {
  const state = widget.type === "choice" ? avalonChoiceCardState(widget) : null;
  return state === null
    ? null
    : avalonAskView(state, viewer, {
        addressedTo: avalonAskAddressee(state, widget),
        closed: widget.closedAt !== null,
      });
}

/** Actions that give someone access. */
const GIVES_ACCESS: ReadonlySet<string> = new Set(["space.open"]);
/**
 * Whether a button gives access that only the card says whole. A row on Home cuts its words, and what
 * a tap gives is never cut beside the button that gives it.
 */
const saysItOnCard = (widget: AvalonWidget, view: Extract<AvalonAskView, { kind: "blocks" }>) =>
  decodeAvalonAskBlocks(avalonChoiceCardState(widget)?.blocks)?.buttons.some(
    ({ does }) => typeof does === "object" && GIVES_ACCESS.has(does.action),
  ) === true && view.buttons.some((one) => one.kind !== "no" && one.line === null);

/** The longest question a row on Home shows uncut. */
const HOME_QUESTION_MAX = 300;
/** Whether a row on Home shows its question and first lines uncut, so that answers may stand there. */
export const avalonHomeRowWhole = (row: Pick<AvalonWaitingItem, "askId" | "question">) =>
  row.askId !== undefined && (row.question?.length ?? 0) <= HOME_QUESTION_MAX;

/** Words alone: the host strips a line's Markdown lead from a row's first lines. */
const bareWords = (text: string) => oneLine(text.replace(/^[\s#>*-]+/gm, " "));

/**
 * Whether the row says everything its card does. Nobody answers on Home what Home didn't show them:
 * a row holds only the card's first lines, and no picture, list or draft.
 */
function rowSaysAll(
  row: Pick<AvalonWaitingItem, "askId" | "question" | "excerpt">,
  choice: AvalonChoiceCardView,
  view: Extract<AvalonAskView, { kind: "blocks" }>,
) {
  if (!avalonHomeRowWhole(row)) return false;
  if (choice.image ?? choice.draft ?? choice.picks ?? choice.spaceDraft) return false;
  const shown = bareWords(`${row.question ?? ""}\n${row.excerpt ?? ""}`);
  const said = [
    view.question,
    ...(view.show.length === 0 ? [choice.detail ?? ""] : []),
    ...view.show.flatMap((block) =>
      block.kind === "table"
        ? block.rows.flatMap((one) => [one.label, one.value, one.was ?? ""])
        : [block.text],
    ),
  ];
  return said.every((text) => shown.includes(bareWords(text)));
}

/**
 * An open ask's bar on Home: the answers one tap gives beside the row's own words. Null for one that
 * is answered on its whole card: a mail to read, something to fill in, or more than the row says.
 */
export function avalonHomeAskBar(
  widget: AvalonWidget,
  view: AvalonAskView,
  viewerPersonId: AvalonPersonId | null,
  row: Pick<AvalonWaitingItem, "askId" | "question" | "excerpt">,
  resolve: M = mSource,
): AvalonCardBar | null {
  const choice = avalonChoiceCardView(widget);
  if (choice === null || choice.send !== null || view.kind !== "blocks") return null;
  if (!rowSaysAll(row, choice, view) || saysItOnCard(widget, view)) return null;
  const words = avalonAskWordsOnTap(view);
  const buttons = view.buttons.filter((one) => one.id !== words?.button.id);
  if (buttons.length === 0 || buttons.some((one) => one.does === "submit")) return null;
  return avalonAskBar(
    { ...view, ask: [], buttons },
    avalonChoiceDismissible(choice, "open", viewerPersonId),
    resolve,
  );
}

/** What the person typed, by input id. */
export type AvalonAskFilled = Readonly<Record<string, string>>;

/** What a fill card's submit sends: typed values, else the host's suggestion for untouched ones. */
function avalonAskSubmit(
  ask: ReadonlyArray<AvalonAskInputView>,
  buttonId: string,
  filled: AvalonAskFilled,
): AvalonAskSubmit {
  const values: Record<string, string> = {};
  let words: string | undefined;
  for (const input of ask) {
    if (input.kind === "fallback") continue;
    const typed = filled[input.id];
    if (input.kind === "value") {
      const value = typed ?? input.suggestion;
      if (value !== null) values[input.id] = value;
    } else if (typed !== undefined && typed.trim() !== "") {
      words = typed;
    }
  }
  return {
    button: buttonId,
    ...(Object.keys(values).length === 0 ? {} : { values }),
    ...(words === undefined ? {} : { words }),
  };
}

/**
 * What a tap sends: an answer or an action is the card's `choose` with the button's id (the host
 * maps an action to its sealed plan); a submit sends what the ask blocks hold.
 */
export function avalonAskTapInput(
  target: { readonly widgetId: AvalonWidget["widgetId"]; readonly revision: number },
  view: Extract<AvalonAskView, { kind: "blocks" }>,
  button: AvalonAskButtonView,
  filled: AvalonAskFilled,
  clientActionId: string,
): AvalonWidgetsActInput {
  if (button.does !== "submit") return avalonChoiceActInput(target, button.id, clientActionId);
  return {
    widgetId: target.widgetId,
    revision: target.revision,
    actionId: AVALON_ASK_SUBMIT_ACTION,
    value: avalonAskSubmit(view.ask, button.id, filled),
    clientActionId,
  };
}

/** Where a group chat's ask line stands: the line for everyone, the card for the asked person. */
export type AvalonAskInPlace =
  | { readonly kind: "line" }
  | { readonly kind: "card"; readonly askId: string };

/** Only the asked person reads the card in place, and only from `avalon.asks.get`. */
export function avalonAskInPlace(
  message: Pick<AvalonMessage, "askRef">,
  viewer: Pick<AvalonAskViewer, "personId">,
): AvalonAskInPlace {
  const ref = message.askRef;
  // An owner-level ask is read from Home; its `personId` is only the card's home.
  if (
    ref === undefined ||
    "ownerLevel" in ref ||
    viewer.personId === null ||
    ref.personId !== viewer.personId
  ) {
    return { kind: "line" };
  }
  return { kind: "card", askId: ref.askId };
}

const answerLengthFormat = new Intl.NumberFormat();
/** Why typed words can't go as they are: longer than any message may be. Null when they can. */
export function avalonAskWordsTooLong(words: string): string | null {
  return words.length <= AVALON_MESSAGE_MAX_LENGTH
    ? null
    : AVALON_COMPOSER_COPY.tooLong(
        answerLengthFormat.format(words.length),
        answerLengthFormat.format(AVALON_MESSAGE_MAX_LENGTH),
      );
}
