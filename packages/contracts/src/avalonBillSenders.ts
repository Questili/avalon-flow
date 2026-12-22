import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";
import { AvalonDay } from "./avalonMoney.ts";

const Address = AvalonTrimmedText.check(Schema.isMaxLength(254));
const Row = Schema.Struct({
  address: Address,
  name: Schema.NullOr(Schema.String),
  state: Schema.Literals(["waiting", "approved", "declined"]),
  seenCount: NonNegativeInt,
  firstSeenAt: Schema.NullOr(NonNegativeInt),
  lastSeenAt: Schema.NullOr(NonNegativeInt),
  decidedAt: Schema.NullOr(NonNegativeInt),
  decidedBy: Schema.NullOr(Schema.String),
  askedInChat: Schema.Boolean,
});
export const AvalonBillSendersResult = Schema.Struct({ rows: Schema.Array(Row) });
export type AvalonBillSendersResult = typeof AvalonBillSendersResult.Type;

const methods = {
  list: "avalon.billSenders.list",
  approve: "avalon.billSenders.approve",
  decline: "avalon.billSenders.decline",
  remove: "avalon.billSenders.remove",
  add: "avalon.billSenders.add",
  readSince: "avalon.billSenders.readSince",
} as const;
const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
const sender = Schema.Struct({ orgId: AvalonOrgId, address: Address });

export const AvalonBillSenderRpcs = [
  Rpc.make(methods.list, {
    payload: Schema.Struct({ orgId: AvalonOrgId }),
    success: AvalonBillSendersResult,
    error,
  }),
  Rpc.make(methods.approve, { payload: sender, error }),
  Rpc.make(methods.decline, { payload: sender, error }),
  Rpc.make(methods.remove, { payload: sender, error }),
  Rpc.make(methods.add, {
    payload: sender,
    // Void matches any value, so the sentence must come first or it never reaches a client.
    success: Schema.Union([Schema.Struct({ message: Schema.String }), Schema.Void]),
    error,
  }),
  Rpc.make(methods.readSince, {
    payload: Schema.Struct({ orgId: AvalonOrgId, address: Address, since: AvalonDay }),
    success: Schema.Struct({
      queued: NonNegativeInt,
      older: Schema.Boolean,
      stopped: Schema.optional(Schema.Literal(true)),
      text: Schema.String.check(Schema.isMaxLength(500)),
    }),
    error,
  }),
] as const;

export const AVALON_BILL_SENDER_RPC_SCOPES = {
  [methods.list]: AuthAvalonChatScope,
  [methods.approve]: AuthAvalonChatScope,
  [methods.decline]: AuthAvalonChatScope,
  [methods.remove]: AuthAvalonChatScope,
  [methods.add]: AuthAvalonChatScope,
  [methods.readSince]: AuthAvalonChatScope,
} as const;
