import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AuthSessionId, IsoDateTime, NonNegativeInt } from "./baseSchemas.ts";
import {
  KinChatError,
  KinMessageLinkTarget,
  KinOrgId,
  KinPersonId,
  KinSpaceRefId,
} from "./kinChat.ts";

/** What a row opens: whatever a name in a message can, a whole Space, or a signed-in device. */
export const KinBellTarget = Schema.Union([
  ...KinMessageLinkTarget.members,
  Schema.TaggedStruct("space", { space: KinSpaceRefId }),
  Schema.TaggedStruct("device", { personId: KinPersonId, deviceId: AuthSessionId }),
]);
export type KinBellTarget = typeof KinBellTarget.Type;

/** One thing Avalon Flow told this person, in words they may read now. */
export const KinBellItem = Schema.Struct({
  /** Newer is higher. */
  seq: NonNegativeInt,
  at: IsoDateTime,
  unread: Schema.Boolean,
  /** The record's name, or what it is about. */
  title: Schema.String,
  /** Who it is for, and what happened or when it is due. */
  line: Schema.String,
  /** The Space it is in, for a screen reader, where the title makes sense alone and `line` leaves it out. */
  space: Schema.optional(Schema.String),
  /** What happened to its record, without when it is due: for the record's own row where it waits. */
  said: Schema.optional(Schema.String),
  /** What a tap opens. */
  to: Schema.optional(KinBellTarget),
});
export type KinBellItem = typeof KinBellItem.Type;

/** Newest first. `unread` counts every one, not this page's. */
export const KinBellPage = Schema.Struct({
  items: Schema.Array(KinBellItem),
  unread: NonNegativeInt,
  /** Ask with this as `before` for the ones before these. */
  next: Schema.optional(NonNegativeInt),
});
export type KinBellPage = typeof KinBellPage.Type;

export const KinBellListInput = Schema.Struct({
  orgId: KinOrgId,
  before: Schema.optional(NonNegativeInt),
});
export type KinBellListInput = typeof KinBellListInput.Type;

/** Everything up to `upTo`, the newest one shown, is read. */
export const KinBellReadInput = Schema.Struct({ orgId: KinOrgId, upTo: NonNegativeInt });
export type KinBellReadInput = typeof KinBellReadInput.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KinBellRpcs = [
  Rpc.make("kin.bell.list", { payload: KinBellListInput, success: KinBellPage, error }),
  Rpc.make("kin.bell.read", { payload: KinBellReadInput, success: Schema.Struct({}), error }),
] as const;

export const KIN_BELL_RPC_SCOPES = {
  "kin.bell.list": AuthKinChatScope,
  "kin.bell.read": AuthKinChatScope,
} as const;
