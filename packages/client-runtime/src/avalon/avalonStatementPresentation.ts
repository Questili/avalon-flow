import { avalonFailureText } from "./avalonAnswers.ts";
import {
  AVALON_STATEMENT_CARD_ROWS,
  AVALON_STATEMENT_PASSWORD_CARD,
  AvalonChatError,
  AVALON_STATEMENT_REVIEW_CARD,
  AvalonStatementPasswordCard,
  AvalonStatementReviewCard,
  type EnvironmentId,
  type AvalonOrgId,
  type AvalonStatementApplyInput,
  type AvalonStatementRereadInput,
  type AvalonStatementRereadResult,
  type AvalonStatementResult,
  type AvalonStatementRowChoice,
  type AvalonStatementRowsInput,
  type AvalonStatementRowsResult,
  type AvalonStatementSection,
  type AvalonStatementSelectChange,
  type AvalonStatementSelectInput,
  type AvalonStatementSelection,
  type AvalonStatementTarget,
  type AvalonStatementUndoInput,
  type AvalonWidget,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";

import { AVALON_SEND_FAILED_TEXT } from "./avalonDeferralPresentation.ts";

/**
 * A statement's two cards. The owner's ticks and picks live on the server, keyed to the review
 * they were made on, so Confirm applies them whole, rows this device never loaded included. A
 * tap shows at once and is sent in order; the server's reply is the card from then on.
 */

export interface AvalonStatementReviewView {
  readonly orgId: AvalonOrgId;
  readonly card: AvalonStatementReviewCard;
}
export interface AvalonStatementPasswordView {
  readonly orgId: AvalonOrgId;
  readonly card: AvalonStatementPasswordCard;
}

const isAvalonChatError = Schema.is(AvalonChatError);
const decodeReview = Schema.decodeUnknownOption(AvalonStatementReviewCard);
const decodePassword = Schema.decodeUnknownOption(AvalonStatementPasswordCard);

export function avalonStatementReviewView(widget: AvalonWidget): AvalonStatementReviewView | null {
  if (widget.type !== AVALON_STATEMENT_REVIEW_CARD) return null;
  const card = decodeReview(widget.state);
  return Option.isSome(card) ? { orgId: widget.orgId, card: card.value } : null;
}

export function avalonStatementPasswordView(
  widget: AvalonWidget,
): AvalonStatementPasswordView | null {
  if (widget.type !== AVALON_STATEMENT_PASSWORD_CARD) return null;
  const card = decodePassword(widget.state);
  return Option.isSome(card) ? { orgId: widget.orgId, card: card.value } : null;
}

type ReviewCard = AvalonStatementReviewCard;
type MatchedRow = ReviewCard["matched"][number];
type ChooseRow = ReviewCard["choose"][number];
type UnmatchedRow = ReviewCard["unmatched"][number];
export type { AvalonStatementRowChoice, AvalonStatementSelection };

/** A card from before selections were kept on the server starts from Avalon's proposal. */
export const avalonStatementSelectionOf = (card: ReviewCard): AvalonStatementSelection =>
  card.selection ?? {
    revision: 0,
    ticked: card.heldBack === undefined ? "all" : "none",
    except: [],
    picks: [],
    suggestions: false,
    actions: [],
  };

/** The newer of two copies of one card: a reply to a tap can arrive before the card's push. */
export const avalonStatementNewer = (card: ReviewCard, reply: ReviewCard | null): ReviewCard =>
  reply !== null &&
  reply.hash === card.hash &&
  avalonStatementSelectionOf(reply).revision > avalonStatementSelectionOf(card).revision
    ? reply
    : card;

/** What a tap does, shown before the server answers; the server's reply then replaces it. */
export function avalonStatementChange(
  selection: AvalonStatementSelection,
  change: AvalonStatementSelectChange,
  suggested?: (row: number) => AvalonStatementRowChoice | undefined,
): AvalonStatementSelection {
  switch (change._tag) {
    case "tick": {
      const except = selection.except.filter((row) => row !== change.row);
      return {
        ...selection,
        except: (selection.ticked === "all") === change.ticked ? except : [...except, change.row],
      };
    }
    case "tickAll":
      return { ...selection, ticked: change.ticked ? "all" : "none", except: [] };
    case "pick": {
      const picks = selection.picks.filter((one) => one.row !== change.row);
      return {
        ...selection,
        picks:
          change.option === null ? picks : [...picks, { row: change.row, option: change.option }],
      };
    }
    case "action":
      return {
        ...selection,
        actions: [
          ...selection.actions.filter((one) => one.row !== change.row),
          { row: change.row, action: change.action },
        ],
      };
    case "suggestions":
      return {
        ...selection,
        suggestions: true,
        actions: selection.actions.filter((one) => suggested?.(one.row) === "later"),
      };
  }
}

export const avalonStatementTicked = (selection: AvalonStatementSelection, row: number) =>
  (selection.ticked === "all") !== selection.except.includes(row);

export const avalonStatementPickOf = (selection: AvalonStatementSelection, row: number) =>
  selection.picks.find((one) => one.row === row)?.option;

export const avalonStatementActionOf = (
  selection: AvalonStatementSelection,
  row: UnmatchedRow,
): AvalonStatementRowChoice =>
  selection.actions.find((one) => one.row === row.row)?.action ??
  (selection.suggestions ? row.suggestion : "later");

/** The other row an entry is already picked for: one entry answers one row. */
export function avalonStatementTakenBy(
  rows: ReadonlyArray<ChooseRow>,
  selection: AvalonStatementSelection,
  row: number,
  target: AvalonStatementTarget,
): ChooseRow | undefined {
  return rows.find((other) => {
    if (other.row === row) return false;
    const picked = other.options[avalonStatementPickOf(selection, other.row) ?? -1];
    return picked?.kind === target.kind && picked.key === target.key;
  });
}

/** How many rows a section has, loaded or not. */
export const avalonStatementTotal = (card: ReviewCard, section: AvalonStatementSection) =>
  card.counts?.[section] ?? card[section].length;

/** Unmatched rows shown where Avalon suggests something other than what the card now says; never a recorded one. */
export const avalonStatementOpenSuggestions = (
  rows: ReadonlyArray<UnmatchedRow>,
  selection: AvalonStatementSelection,
) =>
  rows.filter(
    (one) =>
      one.recorded === undefined &&
      one.suggestion !== "later" &&
      avalonStatementActionOf(selection, one) !== one.suggestion,
  ).length;

/** Whether "Use Avalon's suggestions" still changes anything, rows not loaded yet included. */
export const avalonStatementSuggestionsLeft = (
  card: ReviewCard,
  rows: ReadonlyArray<UnmatchedRow>,
  selection: AvalonStatementSelection,
) =>
  avalonStatementOpenSuggestions(rows, selection) > 0 ||
  (!selection.suggestions && avalonStatementTotal(card, "unmatched") > rows.length);

type Loaded = {
  readonly matched: ReadonlyArray<MatchedRow>;
  readonly choose: ReadonlyArray<ChooseRow>;
  readonly unmatched: ReadonlyArray<UnmatchedRow>;
};

/** What one device holds of a review card: taps not answered yet, the last reply, more rows. */
export interface AvalonStatementLocal {
  readonly hash: string;
  readonly reply: ReviewCard | null;
  readonly queued: ReadonlyArray<AvalonStatementSelectChange>;
  readonly more: Loaded;
}

export const avalonStatementLocal = (hash: string): AvalonStatementLocal => ({
  hash,
  reply: null,
  queued: [],
  more: { matched: [], choose: [], unmatched: [] },
});

/**
 * The card as this device shows it. Every change is absolute (tick this row, pick that), so one
 * applied both by a push and by the queue lands the same; a new read starts over.
 */
export function avalonStatementShown(card: ReviewCard, held: AvalonStatementLocal) {
  const local = held.hash === card.hash ? held : avalonStatementLocal(card.hash);
  const shown = avalonStatementNewer(card, local.reply);
  const rows: Loaded = {
    matched: [...shown.matched, ...local.more.matched],
    choose: [...shown.choose, ...local.more.choose],
    unmatched: [...shown.unmatched, ...local.more.unmatched],
  };
  const suggested = (row: number) => rows.unmatched.find((one) => one.row === row)?.suggestion;
  const selection = local.queued.reduce(
    (sum, change) => avalonStatementChange(sum, change, suggested),
    avalonStatementSelectionOf(shown),
  );
  return { card: shown, rows, selection, sending: local.queued.length > 0 };
}

export const avalonStatementQueue = (
  local: AvalonStatementLocal,
  hash: string,
  change: AvalonStatementSelectChange,
): AvalonStatementLocal => {
  const held = local.hash === hash ? local : avalonStatementLocal(hash);
  return { ...held, queued: [...held.queued, change] };
};

/** The server answered the oldest tap: its card, or nothing when it refused. */
export const avalonStatementAnswered = (
  local: AvalonStatementLocal,
  hash: string,
  reply: ReviewCard | null,
): AvalonStatementLocal =>
  local.hash !== hash
    ? local
    : {
        ...local,
        queued: local.queued.slice(1),
        reply:
          reply !== null && avalonStatementNewer(reply, local.reply) === reply
            ? reply
            : local.reply,
      };

export const avalonStatementLoaded = (
  local: AvalonStatementLocal,
  hash: string,
  page: AvalonStatementRowsResult,
): AvalonStatementLocal => {
  const held = local.hash === hash ? local : avalonStatementLocal(hash);
  return {
    ...held,
    more: {
      matched: [...held.more.matched, ...page.matched],
      choose: [...held.more.choose, ...page.choose],
      unmatched: [...held.more.unmatched, ...page.unmatched],
    },
  };
};

/** The apply request for the selection as the owner last saw it. */
export const avalonStatementApplyInput = (
  view: AvalonStatementReviewView,
  selection: AvalonStatementSelection,
): AvalonStatementApplyInput => ({
  orgId: view.orgId,
  statementId: view.card.statementId,
  hash: view.card.hash,
  revision: selection.revision,
});

/** The next page of a section, after the rows this device has. */
const avalonStatementRowsInput = (
  view: AvalonStatementReviewView,
  section: AvalonStatementSection,
  offset: number,
): AvalonStatementRowsInput => ({
  orgId: view.orgId,
  statementId: view.card.statementId,
  hash: view.card.hash,
  section,
  offset,
  limit: AVALON_STATEMENT_CARD_ROWS,
});

/**
 * How many rows Confirm records, and its label: "Confirm all 14" while every match is ticked.
 * Always the server's count: while a tap is on its way, Confirm waits rather than guess.
 */
export function avalonStatementConfirm(card: ReviewCard): {
  readonly count: number;
  readonly label: string;
} {
  const selection = avalonStatementSelectionOf(card);
  // A card from before counts were kept carries every row, so its own lists count it.
  const chosen = card.chosen ?? {
    matched: card.matched.filter((one) => avalonStatementTicked(selection, one.row)).length,
    choose: card.choose.filter((one) => avalonStatementPickOf(selection, one.row) !== undefined)
      .length,
    unmatched: card.unmatched.filter((one) => avalonStatementActionOf(selection, one) !== "later")
      .length,
  };
  const count = chosen.matched + chosen.choose + chosen.unmatched;
  return {
    count,
    label:
      count === 0
        ? "Nothing to confirm"
        : avalonStatementAllTicked(card, selection)
          ? `Confirm all ${count}`
          : `Confirm ${count}`,
  };
}

/** Matched rows ticked now: what "Tick all" and "Untick all" decide between. */
export const avalonStatementAllTicked = (card: ReviewCard, selection: AvalonStatementSelection) =>
  selection.ticked === "all" &&
  selection.except.length === 0 &&
  avalonStatementTotal(card, "matched") > 0;

export const AVALON_STATEMENT_ACTION_LABELS: Record<AvalonStatementRowChoice, string> = {
  expense: "Expense",
  transfer: "Transfer",
  ignore: "Ignore",
  later: "Later",
};
/** The line under an unmatched row: what its new expense says, or what Avalon suggests and why. */
export function avalonStatementRowNote(
  row: AvalonStatementReviewCard["unmatched"][number],
  action: AvalonStatementRowChoice,
): string | null {
  const expense = [row.vendor, row.category].filter((part) => part !== undefined).join(", ");
  if (action === "expense") return expense === "" ? null : expense;
  if (row.suggestion !== "later" && action !== row.suggestion) {
    const what = AVALON_STATEMENT_ACTION_LABELS[row.suggestion].toLowerCase();
    const detail = row.suggestion === "expense" ? expense : (row.why ?? "");
    return detail === ""
      ? `Avalon Flow suggests ${what}`
      : `Avalon Flow suggests ${what}: ${detail}`;
  }
  return row.why ?? null;
}

/** The actions a row offers: money in is never a new expense. */
export const avalonStatementActionsFor = (
  row: AvalonStatementReviewCard["unmatched"][number],
): ReadonlyArray<AvalonStatementRowChoice> =>
  row.direction === "debit"
    ? ["expense", "transfer", "ignore", "later"]
    : ["transfer", "ignore", "later"];

export type AvalonStatementSectionId = AvalonStatementSection;
export const AVALON_STATEMENT_SECTION_TITLES: Record<AvalonStatementSectionId, string> = {
  matched: "Matched",
  choose: "Pick a match",
  unmatched: "Not matched",
};
/** Rows a section shows at once; the rest arrive a page at a time, never all 300 in one render. */
export const AVALON_STATEMENT_PAGE = 25;

/**
 * The sections a card shows, with what needs the owner open first. An applied or replaced card
 * shows what it says, not rows to decide again.
 */
export function avalonStatementSections(card: AvalonStatementReviewCard): ReadonlyArray<{
  readonly id: AvalonStatementSectionId;
  readonly count: number;
  readonly openAtFirst: boolean;
}> {
  if (card.status === "applied" || card.status === "replaced") return [];
  const sections = (["matched", "choose", "unmatched"] as const)
    .map((id) => ({ id, count: avalonStatementTotal(card, id) }))
    .filter((one) => one.count > 0);
  const total = sections.reduce((sum, one) => sum + one.count, 0);
  return sections.map((one) => ({
    ...one,
    // A short card is read whole; a long one opens only where the owner must decide.
    openAtFirst: total <= 8 || one.id === "choose",
  }));
}

export const avalonStatementTargetLine = (target: AvalonStatementTarget, shared?: string | null) =>
  target.note === undefined || target.note === shared
    ? target.label
    : `${target.label}, ${target.note.charAt(0).toLowerCase()}${target.note.slice(1)}`;

/**
 * The note every option of a row carries, such as open invoices offered for money nothing
 * matched: said once above the options, and left off each.
 */
export function avalonStatementSharedNote(
  options: ReadonlyArray<AvalonStatementTarget>,
): string | null {
  const note = options[0]?.note;
  return options.length > 1 && note !== undefined && options.every((one) => one.note === note)
    ? note
    : null;
}

export function avalonStatementStatusLines(card: AvalonStatementReviewCard): ReadonlyArray<string> {
  switch (card.status) {
    case "applied":
      return card.result ?? [];
    case "undone":
      return (
        card.result ?? [
          "Undone: nothing from this statement is recorded. Confirm again when it's right.",
        ]
      );
    case "replaced":
      return ["Avalon Flow read this statement again: its newer card replaces this one."];
    case "open":
      return [];
  }
}

/** Undo for the rows this statement recorded before a fresh read, there until the next confirm. */
export const avalonStatementUndoLabel = (card: AvalonStatementReviewCard): string | null =>
  (card.status === "open" || card.status === "undone") && (card.recordedHere ?? 0) > 0
    ? `Undo the ${card.recordedHere} row${card.recordedHere === 1 ? "" : "s"} recorded before`
    : null;

export const avalonStatementPasswordLines = (
  card: AvalonStatementPasswordCard,
): ReadonlyArray<string> => {
  switch (card.status) {
    case "locked":
      return [
        `${card.fileName} is password-protected. The password goes to Avalon Flow only.`,
        ...(card.detail === undefined ? [] : [card.detail]),
      ];
    case "wrong":
      return ["That password didn't open it. Check it and send it again."];
    case "opened":
      return [
        `Opened ${card.fileName}. Its review card follows.`,
        ...(card.remembered === undefined
          ? []
          : [`Avalon Flow keeps the password for ${card.remembered}.`]),
      ];
    case "unreadable":
      return [card.detail ?? `Avalon Flow opened ${card.fileName} but couldn't read it.`];
    case "limit":
      return ["Too many wrong passwords for this file. Send the statement again to try once more."];
  }
};

export const avalonStatementNeedsPassword = (card: AvalonStatementPasswordCard) =>
  card.status === "locked" || card.status === "wrong";

/** Why the server refused, in its own words, which statements write for the owner. */
/** What Read again led to, when the card itself doesn't change: a new card replaces this one. */
export const avalonStatementRereadText = (
  status: AvalonStatementRereadResult["status"],
): string | null =>
  status === "reading"
    ? "Your agent is reading its pages again; a fresh card follows."
    : status === "needs_password"
      ? "It's locked: its password card is in the chat."
      : status === "unreadable"
        ? "Avalon Flow couldn't read the file again. Nothing changed."
        : null;

export const avalonStatementFailureText = (cause: unknown): string =>
  isAvalonChatError(cause) && cause.message.trim() !== ""
    ? cause.message.slice(0, 300)
    : avalonFailureText(cause, AVALON_SEND_FAILED_TEXT);

/** A bank statement's review card. */
export const AVALON_STATEMENT_COPY = {
  undo: "Undo this statement",
  forgetPassword: "Forget the password",
  takeSuggestions: (rows?: number) =>
    rows === undefined
      ? "Use Avalon Flow's suggestions"
      : `Use Avalon Flow's suggestions for ${rows} ${rows === 1 ? "row" : "rows"}`,
  remember: "Remember for this account, so the next statement opens on its own",
  leftRows: "Rows you leave stay unexplained for later.",
} as const;

type AvalonStatementSend<I, A> = (value: {
  readonly environmentId: EnvironmentId;
  readonly input: I;
}) => Promise<AsyncResult.Success<A, unknown> | AsyncResult.Failure<A, unknown>>;

export type AvalonStatementPending = "apply" | "undo" | "reread" | null;

/**
 * What a review card's taps do, the same on every client: each app holds the state and draws it.
 * `pending` guards one apply, undo or reread at a time; a reply for an older hash is dropped.
 */
export function avalonStatementReviewActions(options: {
  readonly review: AvalonStatementReviewView;
  readonly environmentId: EnvironmentId;
  readonly shown: ReturnType<typeof avalonStatementShown>;
  readonly pending: AvalonStatementPending;
  readonly commands: {
    readonly select: AvalonStatementSend<AvalonStatementSelectInput, AvalonStatementResult>;
    readonly rows: AvalonStatementSend<AvalonStatementRowsInput, AvalonStatementRowsResult>;
    readonly apply: AvalonStatementSend<AvalonStatementApplyInput, AvalonStatementResult>;
    readonly undo: AvalonStatementSend<AvalonStatementUndoInput, AvalonStatementResult>;
    readonly reread: AvalonStatementSend<AvalonStatementRereadInput, AvalonStatementRereadResult>;
  };
  readonly set: {
    readonly local: (update: (prev: AvalonStatementLocal) => AvalonStatementLocal) => void;
    readonly failure: (text: string | null) => void;
    readonly pending: (pending: AvalonStatementPending) => void;
    readonly rereadNote: (text: string | null) => void;
  };
}) {
  const { review, environmentId, shown, pending, commands, set } = options;
  const { card, selection } = shown;
  const failed = (result: { readonly cause: Cause.Cause<unknown> }) =>
    set.failure(avalonStatementFailureText(Cause.squash(result.cause)));
  const target = { orgId: review.orgId, statementId: card.statementId };

  const change = async (next: AvalonStatementSelectChange) => {
    const hash = card.hash;
    set.failure(null);
    set.local((prev) => avalonStatementQueue(prev, hash, next));
    const result = await commands.select({
      environmentId,
      input: { ...target, hash, change: next },
    });
    const reply = Option.getOrNull(AsyncResult.value(result))?.card ?? null;
    set.local((prev) => avalonStatementAnswered(prev, hash, reply));
    if (AsyncResult.isFailure(result)) failed(result);
  };
  /** True when a page arrived, so the section can say whether more is left. */
  const load = async (section: AvalonStatementSection) => {
    const hash = card.hash;
    const result = await commands.rows({
      environmentId,
      input: avalonStatementRowsInput(review, section, shown.rows[section].length),
    });
    if (AsyncResult.isFailure(result)) {
      failed(result);
      return false;
    }
    const page = Option.getOrNull(AsyncResult.value(result));
    if (page !== null) set.local((prev) => avalonStatementLoaded(prev, hash, page));
    return page !== null;
  };
  const send = async (what: "apply" | "undo") => {
    if (pending !== null) return;
    set.pending(what);
    set.failure(null);
    set.rereadNote(null);
    const result =
      what === "apply"
        ? await commands.apply({
            environmentId,
            input: avalonStatementApplyInput(review, selection),
          })
        : await commands.undo({ environmentId, input: target });
    set.pending(null);
    if (AsyncResult.isFailure(result)) failed(result);
  };
  const readAgain = async () => {
    if (pending !== null) return;
    set.pending("reread");
    set.failure(null);
    set.rereadNote(null);
    const result = await commands.reread({ environmentId, input: target });
    set.pending(null);
    if (AsyncResult.isFailure(result)) {
      failed(result);
      return;
    }
    const answer = Option.getOrNull(AsyncResult.value(result));
    if (answer !== null) set.rereadNote(avalonStatementRereadText(answer.status));
  };
  return { change, load, send, readAgain };
}
