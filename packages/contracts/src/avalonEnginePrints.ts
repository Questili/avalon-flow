import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonChatId, AvalonOrgId, AvalonWidgetId } from "./avalonChat.ts";

/** Printable pages for any Space record, driven by the definition and company settings. */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Variant = AvalonTrimmedText.check(Schema.isMaxLength(80));

export const AvalonEnginePrintOption = Schema.Struct({
  id: Variant,
  label: AvalonTrimmedText,
});
export type AvalonEnginePrintOption = typeof AvalonEnginePrintOption.Type;

export const AvalonEnginePrintInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  record: RecordId,
  variant: Schema.optional(Variant),
});
export type AvalonEnginePrintInput = typeof AvalonEnginePrintInput.Type;

export const AvalonEnginePrintMailHint = Schema.Struct({
  to: Schema.optional(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  canSend: Schema.Boolean,
});
export type AvalonEnginePrintMailHint = typeof AvalonEnginePrintMailHint.Type;

export const AvalonEnginePrintResult = Schema.Struct({
  name: AvalonTrimmedText,
  title: AvalonTrimmedText,
  mimeType: Schema.Literal("application/pdf"),
  bytes: NonNegativeInt,
  pages: Schema.NullOr(NonNegativeInt),
  sha256: Schema.String,
  pdfBase64: Schema.String,
  /** Whether the record's own field for this print now holds it. Absent when it has none to fill. */
  saved: Schema.optional(Schema.Boolean),
  /** Its own look couldn't be drawn, so this is the plain page. */
  plain: Schema.optional(Schema.Literal(true)),
  mail: Schema.optional(AvalonEnginePrintMailHint),
  /** For an owner, while the page can't say who it is from: what it has room for and nobody has given. */
  lacks: Schema.optional(Schema.Array(Schema.Literals(["name", "address", "account"]))),
  /** For an owner: it was numbered before the company's details changed, and keeps those of then. */
  keepsOld: Schema.optional(Schema.Literal(true)),
});
export type AvalonEnginePrintResult = typeof AvalonEnginePrintResult.Type;

/** Mail fields initialize a new card. Reopening a waiting card keeps its edits, even a cleared address. */
export const AvalonEnginePrintMailInput = Schema.Struct({
  orgId: AvalonOrgId,
  space: Name,
  record: RecordId,
  variant: Schema.optional(Variant),
  /** Empty when the record names nobody: the card asks for it before it sends. Absent: whom it names. */
  to: Schema.optional(Schema.Array(AvalonTrimmedText).check(Schema.isMaxLength(20))),
  cc: Schema.optional(Schema.Array(AvalonTrimmedText).check(Schema.isMaxLength(20))),
  /** Absent: as the page itself is called. */
  subject: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(300))),
  body: Schema.optional(Schema.String.check(Schema.isMaxLength(20_000))),
});
export type AvalonEnginePrintMailInput = typeof AvalonEnginePrintMailInput.Type;

export const AvalonEnginePrintMailResult = Schema.Struct({
  chatId: AvalonChatId,
  /** That chat is another owner's own: this one answers the card on Home. */
  onHome: Schema.optional(Schema.Literal(true)),
  widgetId: AvalonWidgetId,
  fileName: AvalonTrimmedText,
  service: AvalonTrimmedText,
  from: Schema.NullOr(Schema.String),
});
export type AvalonEnginePrintMailResult = typeof AvalonEnginePrintMailResult.Type;

/** Whether sending its page is what comes next for a record: empty when it isn't, or can't be done. */
export const AvalonEnginePrintNext = Schema.Struct({
  /** Whom it goes to: as the waiting card has it, absent while that names nobody, else whom the record names. */
  to: Schema.optional(Schema.String),
  /** Its mail is on a card in this chat already, waiting to be sent. */
  chatId: Schema.optional(AvalonChatId),
  /** That chat is another owner's own: this one answers the card on Home. */
  onHome: Schema.optional(Schema.Literal(true)),
});
export type AvalonEnginePrintNext = typeof AvalonEnginePrintNext.Type;

/** A Space's pages with a look of their own, by kind. `on` false: put away, to be brought back. */
export const AvalonEngineLooks = Schema.Struct({
  pages: Schema.Array(Schema.Struct({ kind: Name, label: AvalonTrimmedText, on: Schema.Boolean })),
});
export type AvalonEngineLooks = typeof AvalonEngineLooks.Type;
export const AvalonEngineLooksInput = Schema.Struct({ orgId: AvalonOrgId, space: Name });
export type AvalonEngineLooksInput = typeof AvalonEngineLooksInput.Type;
export const AvalonEngineLookInput = Schema.Struct({
  ...AvalonEngineLooksInput.fields,
  kind: Name,
  on: Schema.Boolean,
});
export type AvalonEngineLookInput = typeof AvalonEngineLookInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonEnginePrintRpcs = [
  Rpc.make("avalon.engine.print", {
    payload: AvalonEnginePrintInput,
    success: AvalonEnginePrintResult,
    error,
  }),
  Rpc.make("avalon.engine.printMail", {
    payload: AvalonEnginePrintMailInput,
    success: AvalonEnginePrintMailResult,
    error,
  }),
  Rpc.make("avalon.engine.printNext", {
    payload: AvalonEnginePrintInput,
    success: AvalonEnginePrintNext,
    error,
  }),
  Rpc.make("avalon.engine.looks", {
    payload: AvalonEngineLooksInput,
    success: AvalonEngineLooks,
    error,
  }),
  Rpc.make("avalon.engine.setLook", {
    payload: AvalonEngineLookInput,
    success: AvalonEngineLooks,
    error,
  }),
] as const;

export const AVALON_ENGINE_PRINT_RPC_SCOPES = {
  "avalon.engine.print": AuthAvalonChatScope,
  "avalon.engine.printMail": AuthAvalonChatScope,
  "avalon.engine.printNext": AuthAvalonChatScope,
  "avalon.engine.looks": AuthAvalonChatScope,
  "avalon.engine.setLook": AuthAvalonChatScope,
} as const;
