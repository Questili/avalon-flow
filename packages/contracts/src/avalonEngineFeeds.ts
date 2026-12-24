import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "./avalonChat.ts";
import { AvalonEngineTransferField } from "./avalonEngineTransfer.ts";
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
      /** Asked for `own`: why they can add none now. What they set up before stays theirs to remove. */
      refused: Schema.optional(Schema.String),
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
  "avalon.engine.statementTable": AuthAvalonChatScope,
} as const;
