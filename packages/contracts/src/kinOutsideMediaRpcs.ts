import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { KinChatError, KinChatId, KinMessageId, KinOrgId } from "./kinChat.ts";
import { KinOutsideMediaKind, KinOutsideMediaLoad } from "./kinOutsideMedia.ts";

/**
 * Asks for a signed own-server URL for an outside address in one message the caller may read now
 * (its body, or a card's draft on it). The server fetches only an address it finds there. One that
 * waits for a tap is signed only when `tapped` says the person tapped it.
 */
export const KinOutsideMediaIssueInput = Schema.TaggedStruct("message", {
  orgId: KinOrgId,
  chatId: KinChatId,
  messageId: KinMessageId,
  address: TrimmedNonEmptyString,
  mediaKind: Schema.optionalKey(KinOutsideMediaKind),
  tapped: Schema.optionalKey(Schema.Boolean),
});
export type KinOutsideMediaIssueInput = typeof KinOutsideMediaIssueInput.Type;

/** `url` and `expiresAt` are absent for an address that waits for a tap and wasn't tapped. */
export const KinOutsideMediaIssueResult = Schema.Struct({
  address: TrimmedNonEmptyString,
  url: Schema.optionalKey(TrimmedNonEmptyString),
  load: KinOutsideMediaLoad,
  expiresAt: Schema.optionalKey(IsoDateTime),
});
export type KinOutsideMediaIssueResult = typeof KinOutsideMediaIssueResult.Type;

const KinOutsideMediaError = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

export const KIN_OUTSIDE_MEDIA_WS_METHODS = {
  issueUrl: "kin.media.issueUrl",
} as const;

export const KinOutsideMediaRpcs = [
  Rpc.make(KIN_OUTSIDE_MEDIA_WS_METHODS.issueUrl, {
    payload: KinOutsideMediaIssueInput,
    success: KinOutsideMediaIssueResult,
    error: KinOutsideMediaError,
  }),
] as const;

export const KIN_OUTSIDE_MEDIA_RPC_SCOPES = {
  [KIN_OUTSIDE_MEDIA_WS_METHODS.issueUrl]: AuthKinChatScope,
} as const;
