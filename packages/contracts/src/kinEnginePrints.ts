import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinChatError, KinChatId, KinOrgId, KinWidgetId } from "./kinChat.ts";

/** Printable A4 pages for any Space record, driven by the definition and company settings. */
const Name = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{0,59}$/));
const RecordId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const Variant = KinTrimmedText.check(Schema.isMaxLength(80));

export const KinEnginePrintOption = Schema.Struct({
  id: Variant,
  label: KinTrimmedText,
});
export type KinEnginePrintOption = typeof KinEnginePrintOption.Type;

export const KinEnginePrintInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  record: RecordId,
  variant: Schema.optional(Variant),
});
export type KinEnginePrintInput = typeof KinEnginePrintInput.Type;

export const KinEnginePrintMailHint = Schema.Struct({
  to: Schema.optional(Schema.String),
  subject: Schema.String,
  body: Schema.String,
  canSend: Schema.Boolean,
});
export type KinEnginePrintMailHint = typeof KinEnginePrintMailHint.Type;

export const KinEnginePrintResult = Schema.Struct({
  name: KinTrimmedText,
  title: KinTrimmedText,
  mimeType: Schema.Literal("application/pdf"),
  bytes: NonNegativeInt,
  pages: Schema.NullOr(NonNegativeInt),
  sha256: Schema.String,
  pdfBase64: Schema.String,
  previewBase64: Schema.optional(Schema.String),
  /** Whether the record's own field for this print now holds it. Absent when it has none to fill. */
  saved: Schema.optional(Schema.Boolean),
  mail: Schema.optional(KinEnginePrintMailHint),
});
export type KinEnginePrintResult = typeof KinEnginePrintResult.Type;

export const KinEnginePrintMailInput = Schema.Struct({
  orgId: KinOrgId,
  space: Name,
  record: RecordId,
  variant: Schema.optional(Variant),
  to: Schema.Array(KinTrimmedText).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  cc: Schema.optional(Schema.Array(KinTrimmedText).check(Schema.isMaxLength(20))),
  subject: KinTrimmedText.check(Schema.isMaxLength(300)),
  body: Schema.String.check(Schema.isMaxLength(20_000)),
});
export type KinEnginePrintMailInput = typeof KinEnginePrintMailInput.Type;

export const KinEnginePrintMailResult = Schema.Struct({
  chatId: KinChatId,
  widgetId: KinWidgetId,
  fileName: KinTrimmedText,
  service: KinTrimmedText,
  from: Schema.NullOr(Schema.String),
});
export type KinEnginePrintMailResult = typeof KinEnginePrintMailResult.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinEnginePrintRpcs = [
  Rpc.make("kin.engine.print", {
    payload: KinEnginePrintInput,
    success: KinEnginePrintResult,
    error,
  }),
  Rpc.make("kin.engine.printMail", {
    payload: KinEnginePrintMailInput,
    success: KinEnginePrintMailResult,
    error,
  }),
] as const;

export const KIN_ENGINE_PRINT_RPC_SCOPES = {
  "kin.engine.print": AuthKinChatScope,
  "kin.engine.printMail": AuthKinChatScope,
} as const;
