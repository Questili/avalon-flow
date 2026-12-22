import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonDay } from "./avalonMoney.ts";

/**
 * Bank and card statements sent in chat: the owner's two cards and the three things only the
 * owner does with them. Avalon reads the file and matches its rows itself; nothing applies until
 * the owner confirms the exact set the review card shows, and a statement's password crosses
 * the wire once, redacted, never into a message.
 */

export const AVALON_STATEMENT_REVIEW_CARD = "statement_review";
export const AVALON_STATEMENT_PASSWORD_CARD = "statement_password";

const Text = Schema.String.check(Schema.isMaxLength(300));
const Label = Schema.String.check(Schema.isMaxLength(200));
export const AvalonStatementDirection = Schema.Literals(["debit", "credit"]);
export type AvalonStatementDirection = typeof AvalonStatementDirection.Type;

/** One statement row as a card shows it; `row` is its place in the statement, from 0. */
const RowFields = {
  row: NonNegativeInt,
  date: AvalonDay,
  text: Text,
  /** Formatted by the server, exact. */
  amount: Label,
  direction: AvalonStatementDirection,
  /**
   * "Already recorded · receipt RCT/26-27/001": this statement recorded the row and an undo kept
   * it. Shown, never selectable; Confirm leaves it as it is.
   */
  recorded: Schema.optional(Label),
};
export const AvalonStatementTarget = Schema.Struct({
  /** Which of the row's candidates, by index, a choice names. */
  option: NonNegativeInt,
  kind: Schema.Literals(["invoice", "expense"]),
  key: Label,
  label: Label,
  /** "Paid with ₹10,000.00 TDS deducted", "Part payment": how the money fits the entry. */
  note: Schema.optional(Label),
});
export type AvalonStatementTarget = typeof AvalonStatementTarget.Type;
export const AvalonStatementAction = Schema.Literals(["expense", "transfer", "ignore"]);
export type AvalonStatementAction = typeof AvalonStatementAction.Type;
export const AvalonStatementRowChoice = Schema.Literals(["expense", "transfer", "ignore", "later"]);
export type AvalonStatementRowChoice = typeof AvalonStatementRowChoice.Type;

/** Rows of each section a review card carries; the rest are read a page at a time. */
export const AVALON_STATEMENT_CARD_ROWS = 50;
const Rows = Schema.Array(NonNegativeInt).check(Schema.isMaxLength(20_000));

/**
 * What the owner chose on a review card, kept on the server for the review it was made on, so
 * Confirm applies it whole, including rows the device never loaded. Matched rows start all
 * ticked or none; `except` are the ones toggled from that.
 */
export const AvalonStatementSelection = Schema.Struct({
  revision: NonNegativeInt,
  ticked: Schema.Literals(["all", "none"]),
  except: Rows,
  picks: Schema.Array(Schema.Struct({ row: NonNegativeInt, option: NonNegativeInt })).check(
    Schema.isMaxLength(20_000),
  ),
  /** Unmatched rows with no choice of their own take Avalon's suggestion. */
  suggestions: Schema.Boolean,
  actions: Schema.Array(
    Schema.Struct({ row: NonNegativeInt, action: AvalonStatementRowChoice }),
  ).check(Schema.isMaxLength(20_000)),
});
export type AvalonStatementSelection = typeof AvalonStatementSelection.Type;
const SectionCounts = Schema.Struct({
  matched: NonNegativeInt,
  choose: NonNegativeInt,
  unmatched: NonNegativeInt,
});

const MatchedRow = Schema.Struct({ ...RowFields, target: AvalonStatementTarget });
const ChooseRow = Schema.Struct({ ...RowFields, options: Schema.Array(AvalonStatementTarget) });
const UnmatchedRow = Schema.Struct({
  ...RowFields,
  suggestion: AvalonStatementRowChoice,
  why: Schema.optional(Label),
  vendor: Schema.optional(Label),
  category: Schema.optional(Label),
});

export const AvalonStatementReviewCard = Schema.Struct({
  /** The card's fixed words: what older clients show, and all its push carries. */
  text: Text,
  statementId: TrimmedNonEmptyString,
  /** The exact set shown; an apply naming another is refused. */
  hash: TrimmedNonEmptyString,
  title: Label,
  /** Rows read, totals and whether the balances add up, as lines. */
  summary: Schema.Array(Text),
  balance: Schema.Literals(["adds_up", "off", "unchecked"]),
  /** Rows the statement's lead read, from a PDF's pages or a scan's images, that Avalon then checked. */
  readByAgent: Schema.optional(Schema.Literal(true)),
  /** The first rows of each section; `counts` says how many there are in all. */
  matched: Schema.Array(MatchedRow),
  choose: Schema.Array(ChooseRow),
  unmatched: Schema.Array(UnmatchedRow),
  /** Absent on cards made before rows were paged: then the lists above are whole. */
  counts: Schema.optional(SectionCounts),
  /** Absent on older cards, which start from Avalon's proposal. */
  selection: Schema.optional(AvalonStatementSelection),
  /** What Confirm records now, by section. */
  chosen: Schema.optional(SectionCounts),
  /** Why no match starts ticked: rows Avalon read from a scan, or balances that don't check out. */
  heldBack: Schema.optional(Text),
  /** Rows already in Bank transactions from an earlier statement: counted, not shown again. */
  recorded: NonNegativeInt,
  /** Rows this statement itself recorded, which Undo takes back even before the next Confirm. */
  recordedHere: Schema.optional(NonNegativeInt),
  /** The Expenses categories a new expense may take. */
  categories: Schema.Array(Label),
  /** `replaced`: a fresh read of the statement posted a newer card. */
  status: Schema.Literals(["open", "applied", "undone", "replaced"]),
  result: Schema.optional(Schema.Array(Text)),
  /** After it is applied: this statement's rows still unexplained in Bank transactions. */
  unexplained: Schema.optional(NonNegativeInt),
});
export type AvalonStatementReviewCard = typeof AvalonStatementReviewCard.Type;

export const AvalonStatementPasswordCard = Schema.Struct({
  text: Text,
  statementId: TrimmedNonEmptyString,
  fileName: Label,
  /** `limit`: too many wrong passwords on this card; sending the file again starts over. */
  status: Schema.Literals(["locked", "wrong", "opened", "unreadable", "limit"]),
  /** Why an opened file still couldn't be read, in plain words. */
  detail: Schema.optional(Text),
  /** The account the password is now kept for, when the owner asked Avalon to remember it. */
  remembered: Schema.optional(Label),
});
export type AvalonStatementPasswordCard = typeof AvalonStatementPasswordCard.Type;

/** A statement password: at most 128 characters, redacted from the moment it is decoded. */
export const AvalonStatementPassword = Schema.RedactedFromValue(
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
);
export const AvalonStatementUnlockInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
  password: AvalonStatementPassword,
  /** Keep it for this statement's account, so the next one opens on its own. */
  remember: Schema.Boolean,
});
export type AvalonStatementUnlockInput = typeof AvalonStatementUnlockInput.Type;
export const AvalonStatementUnlockResult = Schema.Struct({
  status: AvalonStatementPasswordCard.fields.status,
});
export type AvalonStatementUnlockResult = typeof AvalonStatementUnlockResult.Type;

/** Applies the selection kept for this review, as the owner last saw it. */
export const AvalonStatementApplyInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
  hash: TrimmedNonEmptyString,
  /** Optional on the wire only so builds from before it get a reason to update, not a decode error. */
  revision: Schema.optional(NonNegativeInt),
});
export type AvalonStatementApplyInput = typeof AvalonStatementApplyInput.Type;

export const AvalonStatementSelectChange = Schema.Union([
  Schema.TaggedStruct("tick", { row: NonNegativeInt, ticked: Schema.Boolean }),
  Schema.TaggedStruct("tickAll", { ticked: Schema.Boolean }),
  /** `option` null takes the pick back. */
  Schema.TaggedStruct("pick", { row: NonNegativeInt, option: Schema.NullOr(NonNegativeInt) }),
  Schema.TaggedStruct("action", { row: NonNegativeInt, action: AvalonStatementRowChoice }),
  Schema.TaggedStruct("suggestions", {}),
]);
export type AvalonStatementSelectChange = typeof AvalonStatementSelectChange.Type;
export const AvalonStatementSelectInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
  hash: TrimmedNonEmptyString,
  change: AvalonStatementSelectChange,
});
export type AvalonStatementSelectInput = typeof AvalonStatementSelectInput.Type;

export const AvalonStatementSection = Schema.Literals(["matched", "choose", "unmatched"]);
export type AvalonStatementSection = typeof AvalonStatementSection.Type;
/** More of one section's rows than the card carries, in statement order. */
export const AvalonStatementRowsInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
  hash: TrimmedNonEmptyString,
  section: AvalonStatementSection,
  offset: NonNegativeInt,
  limit: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100)),
});
export type AvalonStatementRowsInput = typeof AvalonStatementRowsInput.Type;
export const AvalonStatementRowsResult = Schema.Struct({
  total: NonNegativeInt,
  matched: Schema.Array(MatchedRow),
  choose: Schema.Array(ChooseRow),
  unmatched: Schema.Array(UnmatchedRow),
});
export type AvalonStatementRowsResult = typeof AvalonStatementRowsResult.Type;

/** Accounts whose statement password Avalon keeps; never the password itself. */
export const AvalonStatementPasswordsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonStatementPasswordsInput = typeof AvalonStatementPasswordsInput.Type;
export const AvalonStatementPasswordsResult = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({ account: TrimmedNonEmptyString, label: Label, rememberedAt: IsoDateTime }),
  ),
});
export type AvalonStatementPasswordsResult = typeof AvalonStatementPasswordsResult.Type;
export const AvalonStatementForgetAccountInput = Schema.Struct({
  orgId: AvalonOrgId,
  account: TrimmedNonEmptyString.check(Schema.isMaxLength(300)),
});
export type AvalonStatementForgetAccountInput = typeof AvalonStatementForgetAccountInput.Type;
export const AvalonStatementUndoInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
});
export type AvalonStatementUndoInput = typeof AvalonStatementUndoInput.Type;
/** Reads a statement's file again: rows it recorded show as recorded, the rest are offered. */
export const AvalonStatementRereadInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
});
export type AvalonStatementRereadInput = typeof AvalonStatementRereadInput.Type;
export const AvalonStatementRereadResult = Schema.Struct({
  /** `reading`: its lead reads the pages and posts the card; `needs_password`: a card asks. */
  status: Schema.Literals(["read", "reading", "needs_password", "unreadable"]),
});
export type AvalonStatementRereadResult = typeof AvalonStatementRereadResult.Type;
export const AvalonStatementForgetPasswordInput = Schema.Struct({
  orgId: AvalonOrgId,
  statementId: TrimmedNonEmptyString,
});
export type AvalonStatementForgetPasswordInput = typeof AvalonStatementForgetPasswordInput.Type;
export const AvalonStatementResult = Schema.Struct({ card: AvalonStatementReviewCard });
export type AvalonStatementResult = typeof AvalonStatementResult.Type;

const AVALON_STATEMENT_WS_METHODS = {
  unlock: "avalon.work.statementUnlock",
  forgetPassword: "avalon.work.statementForgetPassword",
  apply: "avalon.work.statementApply",
  undo: "avalon.work.statementUndo",
  reread: "avalon.work.statementReread",
  select: "avalon.work.statementSelect",
  rows: "avalon.work.statementRows",
  passwords: "avalon.work.statementPasswords",
  forgetAccount: "avalon.work.statementForgetAccount",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// Owner only, on the server, as payments are.
export const AvalonStatementRpcs = [
  Rpc.make(AVALON_STATEMENT_WS_METHODS.unlock, {
    payload: AvalonStatementUnlockInput,
    success: AvalonStatementUnlockResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.forgetPassword, {
    payload: AvalonStatementForgetPasswordInput,
    success: AvalonStatementUnlockResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.apply, {
    payload: AvalonStatementApplyInput,
    success: AvalonStatementResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.undo, {
    payload: AvalonStatementUndoInput,
    success: AvalonStatementResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.reread, {
    payload: AvalonStatementRereadInput,
    success: AvalonStatementRereadResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.select, {
    payload: AvalonStatementSelectInput,
    success: AvalonStatementResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.rows, {
    payload: AvalonStatementRowsInput,
    success: AvalonStatementRowsResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.passwords, {
    payload: AvalonStatementPasswordsInput,
    success: AvalonStatementPasswordsResult,
    error,
  }),
  Rpc.make(AVALON_STATEMENT_WS_METHODS.forgetAccount, {
    payload: AvalonStatementForgetAccountInput,
    success: AvalonStatementPasswordsResult,
    error,
  }),
] as const;

export const AVALON_STATEMENT_RPC_SCOPES = {
  // Recording payments and expenses is an entry change, like Record payment.
  [AVALON_STATEMENT_WS_METHODS.unlock]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.forgetPassword]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.apply]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.undo]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.reread]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.select]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.forgetAccount]: AuthAvalonChatScope,
  // Statement rows and kept accounts are the owner's money: read as Money is.
  [AVALON_STATEMENT_WS_METHODS.rows]: AuthAvalonChatScope,
  [AVALON_STATEMENT_WS_METHODS.passwords]: AuthAvalonChatScope,
} as const;

export const AVALON_MONEY_IN_CHECK_CARD = "money_in_check";

const MoneyInGroup = Schema.Literals([
  "matched",
  "bankOnly",
  "avalonOnly",
  "notSeenYet",
  "differs",
]);
const MoneyInLine = Schema.Struct({
  id: Schema.String,
  group: MoneyInGroup,
  bank: Schema.optional(Schema.String),
  invoice: Schema.optional(Schema.String),
  day: AvalonDay,
  account: Schema.optional(Schema.String),
  amount: Schema.optional(Schema.String),
  payments: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      key: Schema.String,
      day: AvalonDay,
      amount: Schema.String,
    }),
  ),
  difference: Schema.optional(Schema.Literals(["day", "amount", "payer", "sum"])),
  text: Schema.String,
  // Person-facing only. Never copy the bank's words to the fallback text or a tool result.
  printed: Schema.optional(Schema.String),
});

export const AvalonMoneyInCheckCard = Schema.Struct({
  from: AvalonDay,
  through: AvalonDay,
  account: Schema.optional(Schema.String),
  client: Schema.optional(Schema.String),
  checkedOn: AvalonDay,
  title: Schema.String,
  changes: Schema.optional(Schema.String),
  superseded: Schema.optional(Schema.Literal(true)),
  counts: Schema.Struct({
    matched: NonNegativeInt,
    bankOnly: NonNegativeInt,
    avalonOnly: NonNegativeInt,
    notSeenYet: NonNegativeInt,
    differs: NonNegativeInt,
  }),
  explained: NonNegativeInt,
  covered: Schema.Array(Schema.String),
  lines: Schema.Array(MoneyInLine),
  text: Schema.String,
});
export type AvalonMoneyInCheckCard = typeof AvalonMoneyInCheckCard.Type;
