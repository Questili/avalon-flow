import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId, AvalonTrimmedText } from "./avalonChat.ts";

/**
 * A `visual` card: a page an agent wrote, kept as one of the chat's files and drawn in a sealed
 * frame. The card holds no markup, only where the page is and how tall to start.
 */
export const AvalonVisualCardState = Schema.Struct({
  title: AvalonTrimmedText.check(Schema.isMaxLength(120)),
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  height: Schema.Finite.check(Schema.isBetween({ minimum: 80, maximum: 2000 })),
  /** Built in a turn that was shown something sensitive, as a doc it wrote would be labelled. */
  sensitive: Schema.optional(Schema.Literal(true)),
});
export type AvalonVisualCardState = typeof AvalonVisualCardState.Type;

/** A bare DNS name, lower case: `tile.example.com`. The server normalises and checks it. */
export const AvalonVisualHost = TrimmedNonEmptyString.check(Schema.isMaxLength(253));

export const AvalonVisualHostsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonVisualHostsInput = typeof AvalonVisualHostsInput.Type;
export const AvalonVisualHostInput = Schema.Struct({ orgId: AvalonOrgId, host: AvalonVisualHost });
export type AvalonVisualHostInput = typeof AvalonVisualHostInput.Type;
/** A visual's page, named by its file: one person's tap lets it load from outside. */
export const AvalonVisualOutsideInput = Schema.Struct({
  orgId: AvalonOrgId,
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type AvalonVisualOutsideInput = typeof AvalonVisualOutsideInput.Type;
export const AvalonVisualOutsideResult = Schema.Struct({
  attachmentId: TrimmedNonEmptyString,
  /** The page waits for a tap; `false` when it never did. */
  waits: Schema.Boolean,
  /**
   * This viewer's tap: added to their own page URL as `AVALON_VISUAL_TAP_QUERY`, it loads the page's
   * outside sources for their session only. Absent when the page does not wait.
   */
  tap: Schema.optionalKey(TrimmedNonEmptyString),
});
export type AvalonVisualOutsideResult = typeof AvalonVisualOutsideResult.Type;

export const AvalonVisualSealInput = Schema.Struct({ orgId: AvalonOrgId, sealed: Schema.Boolean });
export type AvalonVisualSealInput = typeof AvalonVisualSealInput.Type;
/**
 * Where a visual in this organization may load images, fonts, styles, media and data from:
 * anywhere over https, or, once `sealed`, only `hosts`.
 */
export const AvalonVisualHosts = Schema.Struct({
  orgId: AvalonOrgId,
  hosts: Schema.Array(AvalonVisualHost),
  // A host from before the switch sealed every visual.
  sealed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
});
export type AvalonVisualHosts = typeof AvalonVisualHosts.Type;

const AvalonVisualError = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);

/** Owner only: an open visual, or a host on this list, is somewhere a page can send what it holds. */
export const AvalonVisualRpcs = [
  Rpc.make("avalon.visuals.hosts.list", {
    payload: AvalonVisualHostsInput,
    success: AvalonVisualHosts,
    error: AvalonVisualError,
  }),
  Rpc.make("avalon.visuals.hosts.allow", {
    payload: AvalonVisualHostInput,
    success: AvalonVisualHosts,
    error: AvalonVisualError,
  }),
  Rpc.make("avalon.visuals.hosts.remove", {
    payload: AvalonVisualHostInput,
    success: AvalonVisualHosts,
    error: AvalonVisualError,
  }),
  Rpc.make("avalon.visuals.seal.set", {
    payload: AvalonVisualSealInput,
    success: AvalonVisualHosts,
    error: AvalonVisualError,
  }),
  /** Anyone who may see the page, for themselves only: a page built after an outside read waits. */
  Rpc.make("avalon.visuals.outside.load", {
    payload: AvalonVisualOutsideInput,
    success: AvalonVisualOutsideResult,
    error: AvalonVisualError,
  }),
] as const;

export const AVALON_VISUAL_RPC_SCOPES = {
  "avalon.visuals.hosts.list": AuthAvalonChatScope,
  "avalon.visuals.hosts.allow": AuthAvalonChatScope,
  "avalon.visuals.hosts.remove": AuthAvalonChatScope,
  "avalon.visuals.seal.set": AuthAvalonChatScope,
  "avalon.visuals.outside.load": AuthAvalonChatScope,
} as const;
