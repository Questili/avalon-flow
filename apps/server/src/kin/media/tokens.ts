import {
  AuthSessionId,
  KIN_OUTSIDE_MEDIA_ROUTE,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinOutsideMediaKind,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { AssetSigner } from "../../assets/AssetSigner.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../../auth/utils.ts";

/** Bucketed 1-hour expiry window (valid 1–2h) so repeated reads emit identical URLs without flicker. */
const TOKEN_BUCKET_MS = 60 * 60 * 1000;

/** Viewer session id bound to RPC read handlers so message enrichment can mint signed media URLs. */
export const kinViewerSession = Context.Reference<AuthSessionId | undefined>(
  "t3/kin/media/kinViewerSession",
  { defaultValue: () => undefined },
);

export const OutsideMediaClaimsSchema = Schema.Union([
  Schema.Struct({
    v: Schema.Literal(1),
    kind: Schema.Literal("message"),
    orgId: KinOrgId,
    chatId: KinChatId,
    messageId: KinMessageId,
    reader: AuthSessionId,
    url: Schema.String,
    mediaKind: KinOutsideMediaKind,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    v: Schema.Literal(1),
    kind: Schema.Literal("mail"),
    orgId: KinOrgId,
    reader: AuthSessionId,
    url: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    v: Schema.Literal(1),
    kind: Schema.Literal("favicon"),
    reader: AuthSessionId,
    url: Schema.String,
    expiresAt: Schema.Number,
  }),
  Schema.Struct({
    v: Schema.Literal(1),
    kind: Schema.Literal("surface"),
    reader: AuthSessionId,
    url: Schema.String,
    expiresAt: Schema.Number,
  }),
]);
export type OutsideMediaClaims = typeof OutsideMediaClaimsSchema.Type;
export type OutsideMediaClaimsInput =
  | Omit<Extract<OutsideMediaClaims, { kind: "message" }>, "v" | "expiresAt">
  | Omit<Extract<OutsideMediaClaims, { kind: "mail" }>, "v" | "expiresAt">
  | Omit<Extract<OutsideMediaClaims, { kind: "favicon" }>, "v" | "expiresAt">
  | Omit<Extract<OutsideMediaClaims, { kind: "surface" }>, "v" | "expiresAt">;

const ClaimsJson = Schema.fromJsonString(OutsideMediaClaimsSchema);
const encodeClaims = Schema.encodeSync(ClaimsJson);
const decodeClaims = Schema.decodeUnknownOption(ClaimsJson);

const tokenLabelFor = (claims: OutsideMediaClaimsInput): string =>
  claims.kind === "favicon" || (claims.kind === "message" && claims.mediaKind === "favicon")
    ? "favicon"
    : "media";

/** Mints a signed own-server path under `KIN_OUTSIDE_MEDIA_ROUTE` with bucketed expiry. */
export const mintOutsideMediaUrl = Effect.fn("KinOutsideMedia.mintUrl")(function* (
  signer: AssetSigner["Service"],
  input: OutsideMediaClaimsInput,
) {
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = (Math.floor(now / TOKEN_BUCKET_MS) + 2) * TOKEN_BUCKET_MS;
  const claims: OutsideMediaClaims = { v: 1, ...input, expiresAt };
  const payload = base64UrlEncode(encodeClaims(claims));
  const signature = yield* signer.sign(payload);
  return {
    url: `${KIN_OUTSIDE_MEDIA_ROUTE}/${payload}.${signature}/${tokenLabelFor(input)}`,
    expiresAt,
  };
});

/** Verifies the HMAC signature and expiry on a token from `KIN_OUTSIDE_MEDIA_ROUTE`. */
export const verifyOutsideMediaToken = Effect.fn("KinOutsideMedia.verifyToken")(function* (
  signer: AssetSigner["Service"],
  token: string,
) {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return Option.none<OutsideMediaClaims>();
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (signature.includes(".")) return Option.none<OutsideMediaClaims>();
  const valid = yield* signer.verify(payload, signature).pipe(Effect.orElseSucceed(() => false));
  if (!valid) return Option.none<OutsideMediaClaims>();
  const claims = Option.flatMap(
    Option.liftThrowable(() => base64UrlDecodeUtf8(payload))(),
    decodeClaims,
  );
  const now = yield* Clock.currentTimeMillis;
  return Option.filter(claims, (one) => one.expiresAt > now);
});
