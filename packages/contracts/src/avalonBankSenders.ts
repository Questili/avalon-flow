import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

const Address = AvalonTrimmedText.check(Schema.isMaxLength(254));
const Ending = Schema.String.check(Schema.isPattern(/^\d{4}$/));
const Row = Schema.Struct({
  address: Address,
  bankName: AvalonTrimmedText,
  state: Schema.Literals(["approved", "declined", "waiting"]),
  /** Counted endings; for a waiting address, the endings seen in its alerts, which Approve counts. */
  accounts: Schema.Array(Ending),
  firstSeenAt: Schema.NullOr(NonNegativeInt),
  decidedAt: Schema.NullOr(NonNegativeInt),
  decidedBy: Schema.NullOr(Schema.String),
  recordedCount: NonNegativeInt,
  heldCount: NonNegativeInt,
  /** Avalon's question about this address is open in the owner's chat. Older servers omit it. */
  askedInChat: Schema.optional(Schema.Boolean),
});
export const AvalonBankSendersResult = Schema.Struct({ rows: Schema.Array(Row) });
export type AvalonBankSendersResult = typeof AvalonBankSendersResult.Type;

const methods = {
  list: "avalon.bankSenders.list",
  add: "avalon.bankSenders.add",
  remove: "avalon.bankSenders.remove",
  approve: "avalon.bankSenders.approve",
  decline: "avalon.bankSenders.decline",
} as const;
const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonBankSenderRpcs = [
  Rpc.make(methods.list, {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: AvalonBankSendersResult,
    error,
  }),
  Rpc.make(methods.add, {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      address: Address,
      bankName: AvalonTrimmedText.check(Schema.isMaxLength(160)),
      accounts: Schema.NonEmptyArray(Ending).check(Schema.isMaxLength(10_000)),
    }),
    error,
  }),
  Rpc.make(methods.remove, {
    payload: Schema.Struct({ orgId: AvalonOrgId, address: Address }),
    error,
  }),
  Rpc.make(methods.approve, {
    payload: Schema.Struct({
      orgId: AvalonOrgId,
      address: Address,
      accounts: Schema.NonEmptyArray(Ending).check(Schema.isMaxLength(10_000)),
    }),
    error,
  }),
  Rpc.make(methods.decline, {
    payload: Schema.Struct({ orgId: AvalonOrgId, address: Address }),
    error,
  }),
] as const;

export const AVALON_BANK_SENDER_RPC_SCOPES = {
  [methods.list]: AuthAvalonChatScope,
  [methods.add]: AuthAvalonChatScope,
  [methods.remove]: AuthAvalonChatScope,
  [methods.approve]: AuthAvalonChatScope,
  [methods.decline]: AuthAvalonChatScope,
} as const;
