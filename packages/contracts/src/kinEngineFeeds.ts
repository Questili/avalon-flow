import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinOrgId, KinPersonId } from "./kinChat.ts";
import { KinEngineTransferField } from "./kinEngineTransfer.ts";
import { KIN_IMPORT_MAX_FILE_BYTES, KinImportDateFormat } from "./kinImport.ts";
import { KinCurrency } from "./kinMoney.ts";
import { KinStatementPassword } from "./kinStatements.ts";

/**
 * Mail from one sender becoming records of a kind an owner picked. The owner says where each field
 * is read from, sees it done on real mail, and turns exactly that on.
 */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Phrase = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Value = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(400));

export const KinEngineFeedPart = Schema.Literals([
  "subject",
  "text",
  "sender",
  "address",
  "received",
]);
export type KinEngineFeedPart = typeof KinEngineFeedPart.Type;

export const KinEngineFeedRead = Schema.Union([
  /** The same on every record. */
  Schema.TaggedStruct("always", { value: Value }),
  /** Text of the message: all of a part, or what stands after and before the words given. */
  Schema.TaggedStruct("from", {
    part: KinEngineFeedPart,
    after: Schema.optional(Phrase),
    before: Schema.optional(Phrase),
  }),
  /** One value when the part has these words, another when it has those. */
  Schema.TaggedStruct("words", {
    part: KinEngineFeedPart,
    pick: Schema.Array(Schema.Struct({ has: Phrase, means: Value })).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(20),
    ),
  }),
]);
export type KinEngineFeedRead = typeof KinEngineFeedRead.Type;

export const KinEngineFeedPlan = Schema.Struct({
  space: Name,
  kind: Name,
  /** Mail counts only when the mail server confirmed it came from here. */
  address: Schema.String.check(Schema.isMinLength(3), Schema.isMaxLength(254)),
  /** Only mail whose subject has these words. */
  subject: Schema.optional(Phrase),
  fields: Schema.Array(Schema.Struct({ field: Name, read: KinEngineFeedRead })).check(
    Schema.isMaxLength(60),
  ),
  currency: Schema.optional(KinCurrency),
  decimalMark: Schema.optional(Schema.Literals([".", ","])),
  dateFormat: Schema.optional(KinImportDateFormat),
});
export type KinEngineFeedPlan = typeof KinEngineFeedPlan.Type;

export const KinEngineFeedState = Schema.Literals(["proposed", "on", "paused", "removed"]);
export type KinEngineFeedState = typeof KinEngineFeedState.Type;

export const KinEngineFeed = Schema.Struct({
  feedId: Id,
  plan: KinEngineFeedPlan,
  /** Names exactly this plan: turning on takes the one the owner was looking at. */
  mark: Schema.String,
  state: KinEngineFeedState,
  /** Why it stopped on its own. */
  why: Schema.NullOr(Schema.String),
  /** Whose rights its records are made with. */
  onBy: Schema.NullOr(Schema.Struct({ id: KinPersonId, name: Schema.String })),
  waiting: NonNegativeInt,
  held: NonNegativeInt,
  made: NonNegativeInt,
  updatedAt: NonNegativeInt,
});
export type KinEngineFeed = typeof KinEngineFeed.Type;

export const KinEngineFeedProblem = Schema.Struct({
  field: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  say: KinTrimmedText,
});
export type KinEngineFeedProblem = typeof KinEngineFeedProblem.Type;

export const KinEngineFeedSample = Schema.Struct({
  subject: Schema.String,
  sender: Schema.String,
  received: Schema.String,
  text: Schema.String,
  /** What each field would hold, as read from this message. */
  values: Schema.Record(Schema.String, Schema.String),
  problems: Schema.Array(KinEngineFeedProblem),
  /** Records already there that this one looks like. */
  same: Schema.Array(Schema.Struct({ id: Id, title: Schema.String })),
});
export type KinEngineFeedSample = typeof KinEngineFeedSample.Type;

export const KinEngineFeedTry = Schema.Struct({
  fields: Schema.Array(KinEngineTransferField),
  /** The sender's newest mail, newest first; empty when none has come. */
  samples: Schema.Array(KinEngineFeedSample),
  /** What is wrong with the plan itself, whatever mail comes. */
  problems: Schema.Array(KinEngineFeedProblem),
  mark: Schema.String,
});
export type KinEngineFeedTry = typeof KinEngineFeedTry.Type;

export const KinEngineFeedItem = Schema.Struct({
  itemId: Id,
  subject: Schema.String,
  receivedAt: NonNegativeInt,
  state: Schema.Literals(["waiting", "made", "held", "skipped"]),
  why: Schema.NullOr(Schema.String),
  record: Schema.NullOr(Id),
  same: Schema.Array(Schema.Struct({ id: Id, title: Schema.String })),
});
export type KinEngineFeedItem = typeof KinEngineFeedItem.Type;

export const KinEngineFeedsInput = Schema.Struct({ orgId: KinOrgId, space: Name });
export type KinEngineFeedsInput = typeof KinEngineFeedsInput.Type;
export const KinEngineFeedTryInput = Schema.Struct({ orgId: KinOrgId, plan: KinEngineFeedPlan });
export type KinEngineFeedTryInput = typeof KinEngineFeedTryInput.Type;
export const KinEngineFeedSaveInput = Schema.Struct({
  orgId: KinOrgId,
  feedId: Schema.optional(Id),
  plan: KinEngineFeedPlan,
});
export type KinEngineFeedSaveInput = typeof KinEngineFeedSaveInput.Type;
export const KinEngineFeedTurnInput = Schema.Struct({
  orgId: KinOrgId,
  feedId: Id,
  to: Schema.Literals(["on", "paused", "removed"]),
  mark: Schema.String,
});
export type KinEngineFeedTurnInput = typeof KinEngineFeedTurnInput.Type;
export const KinEngineFeedItemsInput = Schema.Struct({
  orgId: KinOrgId,
  feedId: Id,
  before: Schema.optional(Id),
});
export type KinEngineFeedItemsInput = typeof KinEngineFeedItemsInput.Type;
export const KinEngineFeedItemInput = Schema.Struct({
  orgId: KinOrgId,
  feedId: Id,
  itemId: Id,
  /** `add`: the person looked at what held it back and wants the record anyway. */
  do: Schema.Literals(["again", "add", "skip"]),
});
export type KinEngineFeedItemInput = typeof KinEngineFeedItemInput.Type;

/** A spreadsheet or a bank's statement as a table the import reads; the file and its password aren't kept. */
export const KinEngineStatementTableInput = Schema.Struct({
  orgId: KinOrgId,
  name: Schema.String.check(Schema.isMaxLength(200)),
  data: Schema.String.check(Schema.isMaxLength(Math.ceil(KIN_IMPORT_MAX_FILE_BYTES / 3) * 4 + 4)),
  password: Schema.optional(KinStatementPassword),
  /** Which sheet of a workbook to read, when somebody says. */
  sheet: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  /** The kind its rows go to, which says which sheet is wanted when nobody does. */
  into: Schema.optional(Schema.Struct({ space: Name, kind: Name })),
});
export type KinEngineStatementTableInput = typeof KinEngineStatementTableInput.Type;
export const KinEngineStatementTable = Schema.Union([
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
export type KinEngineStatementTable = typeof KinEngineStatementTable.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEngineFeedRpcs = [
  Rpc.make("kin.engine.feeds", {
    payload: KinEngineFeedsInput,
    success: Schema.Struct({
      feeds: Schema.Array(KinEngineFeed),
      /** Who wrote to the company's mailboxes lately, to choose from. */
      senders: Schema.Array(Schema.String),
    }),
    error,
  }),
  Rpc.make("kin.engine.feedTry", {
    payload: KinEngineFeedTryInput,
    success: KinEngineFeedTry,
    error,
  }),
  Rpc.make("kin.engine.feedSave", {
    payload: KinEngineFeedSaveInput,
    success: KinEngineFeed,
    error,
  }),
  Rpc.make("kin.engine.feedTurn", {
    payload: KinEngineFeedTurnInput,
    success: KinEngineFeed,
    error,
  }),
  Rpc.make("kin.engine.feedItems", {
    payload: KinEngineFeedItemsInput,
    success: Schema.Struct({
      items: Schema.Array(KinEngineFeedItem),
      next: Schema.optional(Id),
    }),
    error,
  }),
  Rpc.make("kin.engine.feedItem", {
    payload: KinEngineFeedItemInput,
    success: KinEngineFeedItem,
    error,
  }),
  Rpc.make("kin.engine.statementTable", {
    payload: KinEngineStatementTableInput,
    success: KinEngineStatementTable,
    error,
  }),
] as const;

export const KIN_ENGINE_FEED_RPC_SCOPES = {
  "kin.engine.feeds": AuthKinChatScope,
  "kin.engine.feedTry": AuthKinChatScope,
  "kin.engine.feedSave": AuthKinChatScope,
  "kin.engine.feedTurn": AuthKinChatScope,
  "kin.engine.feedItems": AuthKinChatScope,
  "kin.engine.feedItem": AuthKinChatScope,
  "kin.engine.statementTable": AuthKinChatScope,
} as const;
