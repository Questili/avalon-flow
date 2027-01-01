import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { AuthSessionId, IsoDateTime, NonNegativeInt } from "./baseSchemas.ts";
import {
  AvalonChatError,
  AvalonMessageLinkTarget,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSpaceRefId,
  AvalonWidgetId,
} from "./avalonChat.ts";

/** What a row opens: whatever a name in a message can, a whole Space, or a signed-in device. */
export const AvalonBellTarget = Schema.Union([
  ...AvalonMessageLinkTarget.members,
  Schema.TaggedStruct("space", { space: AvalonSpaceRefId }),
  Schema.TaggedStruct("device", { personId: AvalonPersonId, deviceId: AuthSessionId }),
]);
export type AvalonBellTarget = typeof AvalonBellTarget.Type;

/** One thing Avalon Flow told this person, in words they may read now. */
export const AvalonBellItem = Schema.Struct({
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
  /** What sort of news it is, for its icon: "mention", "reminder", "done". Text, so a new one never fails an older app. */
  kind: Schema.optional(Schema.String),
  /** What a tap opens. */
  to: Schema.optional(AvalonBellTarget),
});
export type AvalonBellItem = typeof AvalonBellItem.Type;

/** A question this person dismissed, which their Undo on its card (`undismiss`) still opens again. */
export const AvalonDismissedItem = Schema.Struct({
  widgetId: AvalonWidgetId,
  revision: NonNegativeInt,
  /** When they dismissed it. */
  at: IsoDateTime,
  question: Schema.String,
  /** The agent that asked, by name. */
  from: Schema.String,
});
export type AvalonDismissedItem = typeof AvalonDismissedItem.Type;

/** Newest first. `unread` counts every one, not this page's. */
export const AvalonBellPage = Schema.Struct({
  items: Schema.Array(AvalonBellItem),
  unread: NonNegativeInt,
  /** Ask with this as `before` for the ones before these. */
  next: Schema.optional(NonNegativeInt),
  /** What they dismissed lately, newest first. On the first page only; absent from older hosts. */
  dismissed: Schema.optional(Schema.Array(AvalonDismissedItem)),
});
export type AvalonBellPage = typeof AvalonBellPage.Type;

export const AvalonBellListInput = Schema.Struct({
  orgId: AvalonOrgId,
  before: Schema.optional(NonNegativeInt),
});
export type AvalonBellListInput = typeof AvalonBellListInput.Type;

/** Everything up to `upTo`, the newest one shown, is read. */
export const AvalonBellReadInput = Schema.Struct({ orgId: AvalonOrgId, upTo: NonNegativeInt });
export type AvalonBellReadInput = typeof AvalonBellReadInput.Type;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

export const AvalonBellRpcs = [
  Rpc.make("avalon.bell.list", { payload: AvalonBellListInput, success: AvalonBellPage, error }),
  Rpc.make("avalon.bell.read", { payload: AvalonBellReadInput, success: Schema.Struct({}), error }),
] as const;

export const AVALON_BELL_RPC_SCOPES = {
  "avalon.bell.list": AuthAvalonChatScope,
  "avalon.bell.read": AuthAvalonChatScope,
} as const;
