import {
  AVALON_CHOICE_CARD_ACTION,
  AVALON_CHOICE_CARD_TTL_MS,
  AvalonChatError,
  AvalonChoiceCardState,
  AvalonChoiceOption,
  AvalonText,
  AvalonTrimmedText,
  avalonChoiceActionNote,
  type AvalonPersonId,
  type AvalonReactionEmoji,
  type AvalonSendCard,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { oneLine } from "../text.ts";

import { DOC_BODY_MAX } from "../docs/docBody.ts";
import { DRAFT_KINDS } from "../questions/approval.ts";

/** Why a question with fewer than two answers gets no card, and what to do with it instead. */
export const FEWER_THAN_TWO =
  "A card needs at least two answers, so nothing was asked: send it as a plain message instead.";
/** A card outside one person's direct chat: no question is stored, so nothing times it. */
export const NOTHING_TIMED = "No default and no day were set: this isn't one person's direct chat.";
/** What `avalon_ask` takes: the server assigns option ids, so a lead can't collide them. */
export const AskInput = Schema.Struct({
  question: AvalonChoiceCardState.fields.question,
  options: Schema.Array(
    Schema.Struct({
      label: AvalonChoiceOption.fields.label,
      kind: AvalonChoiceOption.fields.kind,
    }),
  ).check(Schema.isMinLength(2)),
  detail: Schema.optional(AvalonText),
});
const bounded = (max: number) =>
  Schema.optionalKey(AvalonTrimmedText.check(Schema.isMaxLength(max)));

export const AskDraftInput = Schema.Struct({
  kind: Schema.Literals(DRAFT_KINDS),
  for: bounded(120),
});

export const LeadAskInput = Schema.Struct({
  to: bounded(120),
  question: Schema.optionalKey(AvalonTrimmedText),
  detail: Schema.optionalKey(AvalonText.check(Schema.isMaxLength(DOC_BODY_MAX))),
  answers: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        label: AvalonChoiceOption.fields.label,
        kind: Schema.optionalKey(Schema.Literals(["yes", "no"])),
        run: Schema.optionalKey(
          AvalonTrimmedText.check(Schema.isMaxLength(40)).pipe(
            Schema.annotateEncoded({
              description: "done, drop or create_list.",
            }),
          ),
        ),
        action: Schema.optionalKey(Schema.Unknown),
      }),
    ),
  ),
  other: Schema.optionalKey(Schema.Literal(true)),
  fill: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        label: AvalonChoiceOption.fields.label,
        value: Schema.optionalKey(AvalonText.check(Schema.isMaxLength(200))),
      }),
    ),
  ),
  by: Schema.optionalKey(AvalonTrimmedText.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))),
  about: Schema.optionalKey(
    Schema.Array(AvalonTrimmedText.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(8)),
  ),
  draft: Schema.optionalKey(AskDraftInput),
  close: bounded(80),
  answer: bounded(200),
  action: Schema.optionalKey(Schema.Unknown),
  default: Schema.optionalKey(Schema.Unknown),
  options: Schema.optionalKey(Schema.Unknown),
});
/**
 * A card Avalon itself asks may also show a picture of what it asks about, or exactly what a
 * connection would send; `avalon_ask` can't.
 */
export type AskInput = typeof AskInput.Type & {
  readonly image?: { readonly attachmentId: string; readonly mimeType: string };
  readonly spaceDraft?: string;
  readonly send?: AvalonSendCard;
  readonly addressedTo?: AvalonChoiceCardState["addressedTo"];
  /** Asked for someone else: the card's first line (`askedBy` in `openQuestions.ts`). */
  readonly askedBy?: string;
  /** What holds only until it is answered: `detail` opens with it, shown while open. */
  readonly whileOpen?: string;
  /** A sent-up draft's own words, which `detail` also carries: the card renders them. */
  readonly draft?: string;
  /** A long draft's doc and the version that went up: `draft` is its opening. */
  readonly draftDoc?: AvalonChoiceCardState["draftDoc"];
  /** An agent's open question: it takes taps until the question closes. */
  readonly untilAnswered?: true;
  /**
   * The server's button and line for each option that runs a fixed action (`cardActions.ts`), by
   * index: the agent's own label for that option is never shown.
   */
  readonly actions?: ReadonlyArray<
    { readonly label: string; readonly line: string; readonly stopsAgent?: true } | undefined
  >;
  /** Runs in the card's own transaction before it is stored: a refusal stores nothing. */
  readonly recheck?: Effect.Effect<void, AvalonChatError>;
};
export const AskResult = Schema.Struct({
  askId: AvalonTrimmedText,
  to: AvalonTrimmedText,
  where: AvalonTrimmedText,
  buttons: Schema.Array(AvalonTrimmedText),
  note: AvalonTrimmedText,
});

const decode = Schema.decodeUnknownEffect(AvalonChoiceCardState);
const decodeOption = Schema.decodeUnknownOption(AvalonChoiceCardState);
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

/** A label as a person reads it: two that read the same here look the same on any button. */
export const readAs = (label: string) =>
  label
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * An option that runs an action shows the server's button and line and has no yes/no kind, so no
 * reaction can pick it. The lines are in `detail` too, for clients that don't read `action`.
 */
export const choiceCardState = (input: AskInput): AvalonChoiceCardState => {
  const options = input.options.map((option, index) => {
    const action = input.actions?.[index];
    return {
      optionId: `option-${index + 1}`,
      label: action?.label ?? option.label,
      // A send card's Confirm and Cancel keep theirs: clients find Confirm by it (no reaction
      // answers an ask).
      ...(option.kind === undefined || (action !== undefined && input.send === undefined)
        ? {}
        : { kind: option.kind }),
      ...(action === undefined
        ? {}
        : {
            action: {
              line: action.line,
              ...(action.stopsAgent === true ? { stopsAgent: true as const } : {}),
            },
          }),
    };
  });
  const note = avalonChoiceActionNote(options);
  const own = input.detail === undefined || input.detail.trim() === "" ? null : input.detail;
  const detail = note === "" ? own : own === null ? note : `${own}\n\n${note}`;
  return {
    question: input.question,
    detail,
    options,
    ...(input.image === undefined ? {} : { image: input.image }),
    ...(input.send === undefined ? {} : { send: input.send }),
    ...(input.addressedTo === undefined ? {} : { addressedTo: input.addressedTo }),
    ...(input.askedBy === undefined ? {} : { askedBy: input.askedBy }),
    ...(input.whileOpen === undefined ? {} : { whileOpen: input.whileOpen }),
    ...(input.draft === undefined ? {} : { draft: input.draft }),
    ...(input.draftDoc === undefined ? {} : { draftDoc: input.draftDoc }),
    ...(input.spaceDraft === undefined ? {} : { spaceDraft: input.spaceDraft }),
    ...(input.untilAnswered === true ? { untilAnswered: true as const } : {}),
    answer: null,
  };
};

/**
 * Unanswered cards take taps for a day after they were posted (`AVALON_CHOICE_CARD_TTL_MS`); an
 * open question's card takes them until the question closes it.
 */
export const choiceExpired = (widget: Pick<AvalonWidget, "updatedAt" | "state">, now: number) =>
  !(Predicate.hasProperty(widget.state, "untilAnswered") && widget.state.untilAnswered === true) &&
  now - Date.parse(widget.updatedAt) >= AVALON_CHOICE_CARD_TTL_MS;

/**
 * Sealed card-plan kinds whose stored outcome is built solely from server-fixed words and names
 * the reader already sees, so it may be appended to the person's tap line in recent chat.
 * Closed by default: every other card keeps only its plain tap line.
 */
const RECENT_CHAT_OUTCOME_PLAN_KINDS: ReadonlySet<string> = new Set(["create_list"]);

/** The card's stored outcome line, only when its executed sealed plan kind is allow-listed. */
export const choiceOutcomeText = (
  widget: Pick<AvalonWidget, "type" | "state">,
  planKind: string | undefined,
): string | undefined => {
  if (widget.type !== "choice") return undefined;
  if (planKind === undefined || !RECENT_CHAT_OUTCOME_PLAN_KINDS.has(planKind)) return undefined;
  const card = Option.getOrUndefined(decodeOption(widget.state));
  if (card?.outcome === undefined || card.send !== undefined) return undefined;
  const text = oneLine(card.outcome.text).trim();
  if (text !== "") return text;
  const title = oneLine(card.outcome.title).trim();
  return title === "" ? undefined : title;
};

/** Appends a card's stored outcome to a tap line, leaving the line unchanged when there is none. */
export const withChoiceOutcome = (line: string, outcome?: string) => {
  const trimmed = outcome === undefined ? "" : oneLine(outcome).trim();
  return trimmed === "" ? line : `${line}: ${trimmed}`;
};

/** The owner's tap as the lead reads it: their reply, in words, plus its outcome when settled. */
export const choiceResumeText = (label: string, question: string, outcome?: string) =>
  withChoiceOutcome(`Chose "${label}" on "${question}"`, outcome);

/** The option a tap names, and its text. Fixed by the card, so a replayed tap reads the same. */
export const readChoice = Effect.fn("AvalonChoiceCard.read")(function* (
  widget: AvalonWidget,
  tap: { readonly actionId: string; readonly value?: unknown },
) {
  const card = yield* decode(widget.state).pipe(
    Effect.mapError(() => invalid("Invalid widget state.")),
  );
  if (tap.actionId !== AVALON_CHOICE_CARD_ACTION) return yield* invalid("Unknown card action.");
  const option = card.options.find((candidate) => candidate.optionId === tap.value);
  if (option === undefined) return yield* invalid("Unknown option.");
  return { card, option, text: choiceResumeText(option.label, card.question) };
});

/**
 * The answered state, or why this tap can't settle the card. A choice is ordinary chat input and
 * never grants anything, unlike the signed approval, level and review cards.
 */
export const settleChoice = Effect.fn("AvalonChoiceCard.settle")(function* (
  widget: AvalonWidget,
  choice: Effect.Success<ReturnType<typeof readChoice>>,
  // `emoji` is set when an owner's yes/no reaction picked the option instead of a tap.
  by: {
    readonly personId: AvalonPersonId;
    readonly now: number;
    readonly emoji: AvalonReactionEmoji | null;
  },
) {
  if (choice.card.answer !== null)
    return yield* new AvalonChatError({
      reason: "widget_changed",
      message: "This question was already answered.",
    });
  if (!widget.awaiting.includes(by.personId))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Chat operation not allowed.",
    });
  if (choiceExpired(widget, by.now)) return yield* invalid("This question expired.");
  return {
    ...choice.card,
    answer: {
      optionId: choice.option.optionId,
      personId: by.personId,
      via: by.emoji === null ? "tap" : "reaction",
      emoji: by.emoji,
      answeredAt: DateTime.formatIso(DateTime.makeUnsafe(by.now)),
    },
  } satisfies AvalonChoiceCardState;
});
