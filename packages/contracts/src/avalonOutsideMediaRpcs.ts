import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthAvalonChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonChatError, AvalonChatId, AvalonMessageId, AvalonOrgId } from "./avalonChat.ts";
import { AvalonOutsideMediaKind, AvalonOutsideMediaLoad } from "./avalonOutsideMedia.ts";

/**
 * Asks for a signed own-server URL for an outside address in one message the caller may read now
 * (its body, or a card's draft on it). The server fetches only an address it finds there. One that
 * waits for a tap is signed only when `tapped` says the person tapped it.
 */
export const AvalonOutsideMediaIssueInput = Schema.TaggedStruct("message", {
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  address: TrimmedNonEmptyString,
  mediaKind: Schema.optionalKey(AvalonOutsideMediaKind),
  tapped: Schema.optionalKey(Schema.Boolean),
});
export type AvalonOutsideMediaIssueInput = typeof AvalonOutsideMediaIssueInput.Type;

/** `url` and `expiresAt` are absent for an address that waits for a tap and wasn't tapped. */
export const AvalonOutsideMediaIssueResult = Schema.Struct({
  address: TrimmedNonEmptyString,
  url: Schema.optionalKey(TrimmedNonEmptyString),
  load: AvalonOutsideMediaLoad,
  expiresAt: Schema.optionalKey(IsoDateTime),
});
export type AvalonOutsideMediaIssueResult = typeof AvalonOutsideMediaIssueResult.Type;

const AvalonOutsideMediaError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

const AVALON_OUTSIDE_MEDIA_WS_METHODS = {
  issueUrl: "avalon.media.issueUrl",
} as const;

export const AvalonOutsideMediaRpcs = [
  Rpc.make(AVALON_OUTSIDE_MEDIA_WS_METHODS.issueUrl, {
    payload: AvalonOutsideMediaIssueInput,
    success: AvalonOutsideMediaIssueResult,
    error: AvalonOutsideMediaError,
  }),
] as const;

export const AVALON_OUTSIDE_MEDIA_RPC_SCOPES = {
  [AVALON_OUTSIDE_MEDIA_WS_METHODS.issueUrl]: AuthAvalonChatScope,
} as const;
