import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError, AuthKinChatScope } from "./auth.ts";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { KinChatError, KinOrgId, KinTrimmedText } from "./kinChat.ts";

/**
 * A `visual` card: a page an agent wrote, kept as one of the chat's files and drawn in a sealed
 * frame. The card holds no markup, only where the page is and how tall to start.
 */
export const KinVisualCardState = Schema.Struct({
  title: KinTrimmedText.check(Schema.isMaxLength(120)),
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  height: Schema.Finite.check(Schema.isBetween({ minimum: 80, maximum: 2000 })),
  /** Built in a turn that was shown something sensitive, as a doc it wrote would be labelled. */
  sensitive: Schema.optional(Schema.Literal(true)),
});
export type KinVisualCardState = typeof KinVisualCardState.Type;

/** A bare DNS name, lower case: `tile.example.com`. The server normalises and checks it. */
export const KinVisualHost = TrimmedNonEmptyString.check(Schema.isMaxLength(253));

export const KinVisualHostsInput = Schema.Struct({ orgId: KinOrgId });
export type KinVisualHostsInput = typeof KinVisualHostsInput.Type;
export const KinVisualHostInput = Schema.Struct({ orgId: KinOrgId, host: KinVisualHost });
export type KinVisualHostInput = typeof KinVisualHostInput.Type;
/** A visual's page, named by its file: one person's tap lets it load from outside. */
export const KinVisualOutsideInput = Schema.Struct({
  orgId: KinOrgId,
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type KinVisualOutsideInput = typeof KinVisualOutsideInput.Type;
export const KinVisualOutsideResult = Schema.Struct({
  attachmentId: TrimmedNonEmptyString,
  /** The page waits for a tap; `false` when it never did. */
  waits: Schema.Boolean,
  /**
   * This viewer's tap: added to their own page URL as `KIN_VISUAL_TAP_QUERY`, it loads the page's
   * outside sources for their session only. Absent when the page does not wait.
   */
  tap: Schema.optionalKey(TrimmedNonEmptyString),
});
export type KinVisualOutsideResult = typeof KinVisualOutsideResult.Type;

export const KinVisualSealInput = Schema.Struct({ orgId: KinOrgId, sealed: Schema.Boolean });
export type KinVisualSealInput = typeof KinVisualSealInput.Type;
/**
 * Where a visual in this organization may load images, fonts, styles, media and data from:
 * anywhere over https, or, once `sealed`, only `hosts`.
 */
export const KinVisualHosts = Schema.Struct({
  orgId: KinOrgId,
  hosts: Schema.Array(KinVisualHost),
  // A host from before the switch sealed every visual.
  sealed: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
});
export type KinVisualHosts = typeof KinVisualHosts.Type;

const KinVisualError = Schema.Union([KinChatError, EnvironmentAuthorizationError]);

/** Owner only: an open visual, or a host on this list, is somewhere a page can send what it holds. */
export const KinVisualRpcs = [
  Rpc.make("kin.visuals.hosts.list", {
    payload: KinVisualHostsInput,
    success: KinVisualHosts,
    error: KinVisualError,
  }),
  Rpc.make("kin.visuals.hosts.allow", {
    payload: KinVisualHostInput,
    success: KinVisualHosts,
    error: KinVisualError,
  }),
  Rpc.make("kin.visuals.hosts.remove", {
    payload: KinVisualHostInput,
    success: KinVisualHosts,
    error: KinVisualError,
  }),
  Rpc.make("kin.visuals.seal.set", {
    payload: KinVisualSealInput,
    success: KinVisualHosts,
    error: KinVisualError,
  }),
  /** Anyone who may see the page, for themselves only: a page built after an outside read waits. */
  Rpc.make("kin.visuals.outside.load", {
    payload: KinVisualOutsideInput,
    success: KinVisualOutsideResult,
    error: KinVisualError,
  }),
] as const;

export const KIN_VISUAL_RPC_SCOPES = {
  "kin.visuals.hosts.list": AuthKinChatScope,
  "kin.visuals.hosts.allow": AuthKinChatScope,
  "kin.visuals.hosts.remove": AuthKinChatScope,
  "kin.visuals.seal.set": AuthKinChatScope,
  "kin.visuals.outside.load": AuthKinChatScope,
} as const;
