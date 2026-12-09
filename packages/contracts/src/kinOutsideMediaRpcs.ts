import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { KinChatError, KinChatId, KinMessageId, KinOrgId } from "./kinChat.ts";
import { KinOutsideMediaKind, KinOutsideMediaLoad } from "./kinOutsideMedia.ts";

const OutsideAddressInput = TrimmedNonEmptyString.check(Schema.isMaxLength(4_096));
/**
 * Asks for a signed own-server URL for an outside address in one message the caller may read now
 * (its body, or a card's draft on it). The server fetches only an address it finds there.
 */
export const KinOutsideMediaIssueInput = Schema.TaggedStruct("message", {
  orgId: KinOrgId,
  chatId: KinChatId,
  messageId: KinMessageId,
  address: OutsideAddressInput,
  mediaKind: Schema.optionalKey(KinOutsideMediaKind),
});
export type KinOutsideMediaIssueInput = typeof KinOutsideMediaIssueInput.Type;

export const KinOutsideMediaIssueResult = Schema.Struct({
  address: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  load: KinOutsideMediaLoad,
  expiresAt: IsoDateTime,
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
