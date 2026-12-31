import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { AvalonEngineTransferField, AvalonNumberColumns } from "./avalonEngineTransfer.ts";
import { AVALON_IMPORT_MAX_FILE_BYTES, AvalonImportDateFormat } from "./avalonImport.ts";
import { AvalonCurrency } from "./avalonMoney.ts";
import { AvalonStatementPassword } from "./avalonStatements.ts";

/**
 * Mail from one sender becoming records of a kind an owner picked. The owner says where each field
 * is read from, sees it done on real mail, and turns exactly that on.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Phrase = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/));
const Value = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(400));

export const AvalonEngineFeedPart = Schema.Literals([
  "subject",
  "text",
  "sender",
  "address",
  "received",
]);
export type AvalonEngineFeedPart = typeof AvalonEngineFeedPart.Type;

export const AvalonEngineFeedRead = Schema.Union([
  /** The same on every record. */
  Schema.TaggedStruct("always", { value: Value }),
  /** Text of the message: all of a part, or what stands after and before the words given. */
  Schema.TaggedStruct("from", {
    part: AvalonEngineFeedPart,
    after: Schema.optional(Phrase),
    before: Schema.optional(Phrase),
  }),
  /** One value when the part has these words, another when it has those. */
  Schema.TaggedStruct("words", {
    part: AvalonEngineFeedPart,
    pick: Schema.Array(Schema.Struct({ has: Phrase, means: Value })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(20),
    ),
  }),
]);
export type AvalonEngineFeedRead = typeof AvalonEngineFeedRead.Type;

export const AvalonEngineFeedPlan = Schema.Struct({
  space: Name,
  kind: Name,
  /** Mail counts only when the mail server confirmed it came from here. */
  address: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(254)),
  /** Only mail whose subject has these words. */
  subject: Schema.optional(Phrase),
  fields: Schema.Array(Schema.Struct({ field: Name, read: AvalonEngineFeedRead })).check(
    Schema.isMaxLength(60),
  ),
  /**
   * Fields read by what the mail means. Apart from `fields`, so an app from before this still reads
   * the plan. That app sends none back, which tells the host not to take its save over these.
   */
  meant: Schema.optional(Schema.Array(Name).check(Schema.isMaxLength(60))),
  currency: Schema.optional(AvalonCurrency),
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(AvalonImportDateFormat),
});
export type AvalonEngineFeedPlan = typeof AvalonEngineFeedPlan.Type;
/** What is read by meaning unless someone says otherwise. A step or a currency is a person's to pick. */
export const avalonFeedMeans = ({ kind }: Pick<AvalonEngineTransferField, "kind">) =>
  kind !== "stage" && kind !== "currency";

export const AvalonEngineFeedState = Schema.Literals(["proposed", "on", "paused", "removed"]);
export type AvalonEngineFeedState = typeof AvalonEngineFeedState.Type;

export const AvalonEngineFeed = Schema.Struct({
  feedId: Id,
  plan: AvalonEngineFeedPlan,
  /** Names exactly this plan: turning on takes the one the owner was looking at. */
  mark: Schema.String,
  state: AvalonEngineFeedState,
  /** Why it stopped on its own. */
  why: Schema.NullOr(Schema.String),
  /** Whose rights its records are made with. */
  onBy: Schema.NullOr(Schema.Struct({ id: AvalonPersonId, name: Schema.String })),
  waiting: NonNegativeInt,
  held: NonNegativeInt,
  made: NonNegativeInt,
  updatedAt: NonNegativeInt,
  /** Read from the reader's own mailbox, for what they paid themselves. Nobody else is given it. */
  own: Schema.optional(Schema.Literal(true)),
  /** Old mail its person asked for: from which day, and how many of those found are read. */
  back: Schema.optional(
    Schema.Struct({
      from: Schema.String,
      found: NonNegativeInt,
      done: NonNegativeInt,
      /** The mailbox is still being looked through, so more may be found. */
      listing: Schema.optional(Schema.Literal(true)),
    }),
  ),
});
export type AvalonEngineFeed = typeof AvalonEngineFeed.Type;

export const AvalonEngineFeedProblem = Schema.Struct({
  field: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  say: AvalonTrimmedText,
});
export type AvalonEngineFeedProblem = typeof AvalonEngineFeedProblem.Type;

export const AvalonEngineFeedSample = Schema.Struct({
  subject: Schema.String,
  sender: Schema.String,
  received: Schema.String,
  text: Schema.String,
  /** What each field would hold, as read from this message. */
  values: Schema.Record(Schema.String, Schema.String),
  problems: Schema.Array(AvalonEngineFeedProblem),
  /** Records already there that this one looks like. */
  same: Schema.Array(Schema.Struct({ id: Id, title: Schema.String })),
});
export type AvalonEngineFeedSample = typeof AvalonEngineFeedSample.Type;

export const AvalonEngineFeedTry = Schema.Struct({
  fields: Schema.Array(AvalonEngineTransferField),
  /** The sender's newest mail, newest first; empty when none has come. */
  samples: Schema.Array(AvalonEngineFeedSample),
  /** What is wrong with the plan itself, whatever mail comes. */
  problems: Schema.Array(AvalonEngineFeedProblem),
  /** Names the plan that was tried, with the order of days below when that was learned from its mail. */
  mark: Schema.String,
  dateFormat: Schema.optional(AvalonImportDateFormat),
});
export type AvalonEngineFeedTry = typeof AvalonEngineFeedTry.Type;

/** The last four are asked of a person's own mail only, which an app from before them never lists. */
const FeedDo = Schema.Literals(["again", "add", "skip", "always", "once", "never", "undo"]);
export type AvalonEngineFeedDo = typeof FeedDo.Type;
export const AvalonEngineFeedItem = Schema.Struct({
  itemId: Id,
  subject: Schema.String,
  receivedAt: NonNegativeInt,
  state: Schema.Literals(["waiting", "made", "held", "skipped"]),
  why: Schema.NullOr(Schema.String),
  record: Schema.NullOr(Id),
  same: Schema.Array(Schema.Struct({ id: Id, title: Schema.String })),
  /** What an owner can do about it now. A host from before this leaves it out. */
  can: Schema.optional(Schema.Array(FeedDo)),
  /** Own mail: whom they paid, when it waits for their word on whether that was for the company. */
  shop: Schema.optional(Schema.String),
  /** Own mail: the subscriptions it may be a receipt of, when only its person can tell. */
  which: Schema.optional(Schema.Array(Schema.Struct({ id: Id, title: Schema.String }))),
  /** A line of a person's own statement, which each app words in its own way. `subject` says it too. */
  paid: Schema.optional(
    Schema.Struct({
      shop: Schema.String,
      minor: Schema.Int,
      currency: Schema.String,
      day: Schema.String,
    }),
  ),
});
export type AvalonEngineFeedItem = typeof AvalonEngineFeedItem.Type;

/** The person's own mailbox and what they paid themselves, in place of the company's mailboxes. */
const Own = Schema.optional(Schema.Literal(true));
export const AvalonEngineFeedsInput = Schema.Struct({ orgId: AvalonOrgId, space: Name, own: Own });
export type AvalonEngineFeedsInput = typeof AvalonEngineFeedsInput.Type;
export const AvalonEngineFeedTryInput = Schema.Struct({
  orgId: AvalonOrgId,
  /** With `own`, only its sender, subject and currency count: the Space says the rest. */
  plan: AvalonEngineFeedPlan,
  own: Own,
});
export type AvalonEngineFeedTryInput = typeof AvalonEngineFeedTryInput.Type;
export const AvalonEngineFeedSaveInput = Schema.Struct({
  orgId: AvalonOrgId,
  feedId: Schema.optional(Id),
  plan: AvalonEngineFeedPlan,
  own: Own,
});
export type AvalonEngineFeedSaveInput = typeof AvalonEngineFeedSaveInput.Type;
export const AvalonEngineFeedTurnInput = Schema.Struct({
  orgId: AvalonOrgId,
  feedId: Id,
  to: Schema.Literals(["on", "paused", "removed"]),
  mark: Schema.String,
  /** Own mail, turning on: read what came since the month began too. */
  month: Schema.optional(Schema.Literal(true)),
  /** Own mail, turning on: read what came since this day too. A host from before it goes by `month`. */
  from: Schema.optional(Day),
});
export type AvalonEngineFeedTurnInput = typeof AvalonEngineFeedTurnInput.Type;
export const AvalonEngineFeedItemsInput = Schema.Struct({
  orgId: AvalonOrgId,
  feedId: Id,
  before: Schema.optional(Id),
});
export type AvalonEngineFeedItemsInput = typeof AvalonEngineFeedItemsInput.Type;
export const AvalonEngineFeedItemInput = Schema.Struct({
  orgId: AvalonOrgId,
  feedId: Id,
  itemId: Id,
  /** `add`: the person looked at what held it back and wants the record anyway. */
  do: FeedDo,
  /** With `add`, the one of `which` it is for. Left out, it is for none of them. */
  subscription: Schema.optional(Id),
});
export type AvalonEngineFeedItemInput = typeof AvalonEngineFeedItemInput.Type;

/** A spreadsheet or a bank's statement as a table the import reads; the file and its password aren't kept. */
export const AvalonEngineStatementTableInput = Schema.Struct({
  orgId: AvalonOrgId,
  name: Schema.String.check(Schema.isMaxLength(200)),
  data: Schema.String.check(
    Schema.isMaxLength(Math.ceil(AVALON_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4),
  ),
  password: Schema.optional(AvalonStatementPassword),
  /** Which sheet of a workbook to read, when somebody says. */
  sheet: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  /** The kind its rows go to, which says which sheet is wanted when nobody does. */
  into: Schema.optional(Schema.Struct({ space: Name, kind: Name })),
});
export type AvalonEngineStatementTableInput = typeof AvalonEngineStatementTableInput.Type;
export const AvalonEngineStatementTable = Schema.Union([
  Schema.TaggedStruct("table", {
    csv: Schema.String,
    numberColumns: Schema.optional(AvalonNumberColumns),
    rows: NonNegativeInt,
    /** A statement's currency, and whether its rows add up to its own balances, in words. */
    currency: Schema.optional(Schema.String),
    said: Schema.optional(Schema.String),
    /** The sheet these rows are from, and every sheet of the file when it has more. */
    sheet: Schema.optional(Schema.String),
    sheets: Schema.optional(Schema.Array(Schema.String)),
  }),
  Schema.TaggedStruct("password", { wrong: Schema.Boolean }),
]);
export type AvalonEngineStatementTable = typeof AvalonEngineStatementTable.Type;

const DayOrder = Schema.Literals(["dmy", "mdy", "ymd"]);
/** A person's own statement, to pick what they paid for the company. Nothing of it is kept. */
export const AvalonEngineOwnLinesInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  data: AvalonEngineStatementTableInput.fields.data,
  password: AvalonEngineStatementTableInput.fields.password,
  /** Their answer to `dates`: which part of a day comes first. */
  dates: Schema.optional(DayOrder),
  /** Their answer to `currency`. */
  currency: Schema.optional(AvalonCurrency),
  /** Their answer to `way`: whether the line they were shown was paid, or came back. */
  way: Schema.optional(Schema.Literals(["paid", "back"])),
});
export type AvalonEngineOwnLinesInput = typeof AvalonEngineOwnLinesInput.Type;
/** In the currency's smallest unit, below zero for a refund. */
const Minor = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(-Number.MAX_SAFE_INTEGER),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const OwnPaid = {
  day: Day,
  shop: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  minor: Minor,
  /** The amount before the statement's own currency, where it prints both. */
  also: Schema.optional(
    Schema.Struct({ minor: Minor, currency: Schema.String.check(Schema.isMaxLength(8)) }),
  ),
};
export const AvalonEngineOwnLine = Schema.Struct({
  ...OwnPaid,
  /** Its place in the statement. */
  n: NonNegativeInt,
  /** The line as the statement prints it. */
  text: Schema.String,
  /** A record is already there that it looks to be. */
  counted: Schema.optional(Schema.Literal(true)),
  /** They took it out before. */
  out: Schema.optional(Schema.Literal(true)),
  /** A record may be this one, or a part of it, and only its person can tell. */
  maybe: Schema.optional(Schema.Literal(true)),
  /** What that record says, when this person may open it. */
  near: Schema.optional(Schema.Struct({ minor: Minor, currency: Schema.String, day: Day })),
  /** It looks like no payment to anyone else, nor a refund of one. */
  own: Schema.optional(Schema.Literal(true)),
  /** That record's title, when this person may open it. */
  like: Schema.optional(Schema.String),
  /** What they said of this shop before: always the company's, or never. */
  said: Schema.optional(Schema.Literals(["yes", "no"])),
});
export type AvalonEngineOwnLine = typeof AvalonEngineOwnLine.Type;
const Problem = Schema.TaggedStruct("problem", { say: Schema.String });
export const AvalonEngineOwnLines = Schema.Union([
  Schema.TaggedStruct("lines", {
    lines: Schema.Array(AvalonEngineOwnLine),
    /** Names every record any of them may be, for `known`. */
    seen: Schema.Array(Schema.String),
    currency: Schema.String,
    /** No model told whom each line paid, so its shops are the bank's own words. */
    rough: Schema.optional(Schema.Literal(true)),
    /** How many lines had no clear day or amount, and aren't here. */
    left: Schema.optional(NonNegativeInt),
    /** The file's own balances contradict each other, so nothing vouches for its lines. */
    balancesDiffer: Schema.optional(Schema.Literal(true)),
  }),
  Schema.TaggedStruct("password", { wrong: Schema.Boolean }),
  /** Its days read in several ways and nothing in it says which: one, as printed and as each. */
  Schema.TaggedStruct("dates", {
    text: Schema.String,
    days: Schema.Array(Schema.Struct({ order: DayOrder, day: Day })),
  }),
  /** It doesn't say its currency. `first`: the likeliest of all there are, the company's own first. */
  Schema.TaggedStruct("currency", { first: Schema.Array(Schema.String) }),
  /** Nothing proves which way its amounts went: one line, as printed, which was paid or came back. */
  Schema.TaggedStruct("way", { text: Schema.String }),
  /** Why it can't be read. No error, as those are written down where others read. */
  Problem,
]);
export type AvalonEngineOwnLines = typeof AvalonEngineOwnLines.Type;
export const AvalonEngineOwnLinesAddInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  /** The same for the same tap, so asking again after a lost answer adds nothing twice. */
  requestId: Id,
  currency: AvalonCurrency,
  lines: Schema.Array(
    Schema.Struct({
      ...OwnPaid,
      /** It was shown as already counted, and picked all the same. */
      again: Schema.optional(Schema.Literal(true)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(1_000)),
  /** The lines they left, kept nowhere: a record that came since may be one of those instead. */
  rest: Schema.Array(
    Schema.Struct({ ...OwnPaid, own: Schema.optional(Schema.Literal(true)) }),
  ).check(Schema.isMaxLength(1_000)),
  /** Every `seen` so far: they picked with those records in sight, so none of them stops it. */
  known: Schema.Array(Schema.String.check(Schema.isMaxLength(64))).check(
    Schema.isMaxLength(10_000),
  ),
});
export type AvalonEngineOwnLinesAddInput = typeof AvalonEngineOwnLinesAddInput.Type;
export const AvalonEngineOwnLinesAdded = Schema.Union([
  Schema.TaggedStruct("added", { count: NonNegativeInt }),
  /** Nothing was added: these, by their place in what was sent, were counted meanwhile. */
  Schema.TaggedStruct("counted", {
    lines: Schema.Array(NonNegativeInt),
    seen: Schema.Array(Schema.String),
  }),
  Problem,
]);
export type AvalonEngineOwnLinesAdded = typeof AvalonEngineOwnLinesAdded.Type;

/** A shop someone said yes to for their subscriptions there: each new receipt is added by itself. */
export const AvalonEngineOwnFollow = Schema.Struct({ shop: Schema.String, name: Schema.String });
export type AvalonEngineOwnFollow = typeof AvalonEngineOwnFollow.Type;
/** From then on that shop's receipts ask again. What was added stays. */
export const AvalonEngineOwnFollowStopInput = Schema.Struct({
  orgId: AvalonOrgId,
  shop: Schema.String.check(Schema.isMaxLength(200)),
});
export type AvalonEngineOwnFollowStopInput = typeof AvalonEngineOwnFollowStopInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEngineFeedRpcs = [
  Rpc.make("avalon.engine.feeds", {
    payload: AvalonEngineFeedsInput,
    success: Schema.Struct({
      feeds: Schema.Array(AvalonEngineFeed),
      /** Who wrote to the company's mailboxes lately, to choose from. */
      senders: Schema.Array(Schema.String),
      /** Asked for `own`: whether they have a mailbox of their own to read. */
      mailbox: Schema.optional(Schema.Boolean),
      /**
       * Asked for `own`: what they picked from statements, null before the first. A host from before
       * statements leaves it out, and is offered none.
       */
      statement: Schema.optional(Schema.NullOr(AvalonEngineFeed)),
      /** Asked for `own`: why they can add none now. What they set up before stays theirs to remove. */
      refused: Schema.optional(Schema.String),
      /** Asked for `own`: the shops whose subscription receipts are added without asking. */
      follows: Schema.optional(Schema.Array(AvalonEngineOwnFollow)),
    }),
    error,
  }),
  Rpc.make("avalon.engine.feedTry", {
    payload: AvalonEngineFeedTryInput,
    success: AvalonEngineFeedTry,
    error,
  }),
  Rpc.make("avalon.engine.feedSave", {
    payload: AvalonEngineFeedSaveInput,
    success: AvalonEngineFeed,
    error,
  }),
  Rpc.make("avalon.engine.feedTurn", {
    payload: AvalonEngineFeedTurnInput,
    success: AvalonEngineFeed,
    error,
  }),
  Rpc.make("avalon.engine.feedItems", {
    payload: AvalonEngineFeedItemsInput,
    success: Schema.Struct({
      items: Schema.Array(AvalonEngineFeedItem),
      next: Schema.optional(Id),
    }),
    error,
  }),
  Rpc.make("avalon.engine.feedItem", {
    payload: AvalonEngineFeedItemInput,
    success: AvalonEngineFeedItem,
    error,
  }),
  Rpc.make("avalon.engine.ownLines", {
    payload: AvalonEngineOwnLinesInput,
    success: AvalonEngineOwnLines,
    error,
  }),
  Rpc.make("avalon.engine.ownLinesAdd", {
    payload: AvalonEngineOwnLinesAddInput,
    success: AvalonEngineOwnLinesAdded,
    error,
  }),
  Rpc.make("avalon.engine.ownFollowStop", {
    payload: AvalonEngineOwnFollowStopInput,
    success: Schema.Struct({ follows: Schema.Array(AvalonEngineOwnFollow) }),
    error,
  }),
  Rpc.make("avalon.engine.statementTable", {
    payload: AvalonEngineStatementTableInput,
    success: AvalonEngineStatementTable,
    error,
  }),
] as const;

export const AVALON_ENGINE_FEED_RPC_SCOPES = {
  "avalon.engine.feeds": AuthAvalonChatScope,
  "avalon.engine.feedTry": AuthAvalonChatScope,
  "avalon.engine.feedSave": AuthAvalonChatScope,
  "avalon.engine.feedTurn": AuthAvalonChatScope,
  "avalon.engine.feedItems": AuthAvalonChatScope,
  "avalon.engine.feedItem": AuthAvalonChatScope,
  "avalon.engine.ownLines": AuthAvalonChatScope,
  "avalon.engine.ownLinesAdd": AuthAvalonChatScope,
  "avalon.engine.ownFollowStop": AuthAvalonChatScope,
  "avalon.engine.statementTable": AuthAvalonChatScope,
} as const;
