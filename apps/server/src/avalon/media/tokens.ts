import { AvalonChatId, AvalonMessageId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_OUTSIDE_MEDIA_ROUTE,
  AvalonOutsideMediaKind,
} from "@t3tools/contracts/avalonOutsideMedia";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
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
export const avalonViewerSession = Context.Reference<AuthSessionId | undefined>(
  "t3/avalon/media/avalonViewerSession",
  { defaultValue: () => undefined },
);

/** What a signed outside-media URL names: one address in one message, for one viewer session. */
export const OutsideMediaClaimsSchema = Schema.Struct({
  v: Schema.Literal(2),
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
  reader: AuthSessionId,
  url: Schema.String,
  mediaKind: AvalonOutsideMediaKind,
  /** Minted for a person's tap: the only token that loads an address waiting for one. */
  tapped: Schema.optionalKey(Schema.Literal(true)),
  expiresAt: Schema.Number,
});
export type OutsideMediaClaims = typeof OutsideMediaClaimsSchema.Type;
export type OutsideMediaClaimsInput = Omit<OutsideMediaClaims, "v" | "expiresAt">;

// The asset signer's key also signs other routes; this prefix keeps their tokens apart.
const signed = (payload: string) => `${STORED_ID.outsideMedia}${payload}`;

const ClaimsJson = Schema.fromJsonString(OutsideMediaClaimsSchema);
const encodeClaims = Schema.encodeSync(ClaimsJson);
const decodeClaims = Schema.decodeUnknownOption(ClaimsJson);

const tokenLabelFor = (claims: OutsideMediaClaimsInput): string =>
  claims.mediaKind === "favicon" ? "favicon" : "media";

/** Mints a signed own-server path under `AVALON_OUTSIDE_MEDIA_ROUTE` with bucketed expiry. */
export const mintOutsideMediaUrl = Effect.fn("AvalonOutsideMedia.mintUrl")(function* (
  signer: AssetSigner["Service"],
  input: OutsideMediaClaimsInput,
) {
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = (Math.floor(now / TOKEN_BUCKET_MS) + 2) * TOKEN_BUCKET_MS;
  const claims: OutsideMediaClaims = { v: 2, ...input, expiresAt };
  const payload = base64UrlEncode(encodeClaims(claims));
  const signature = yield* signer.sign(signed(payload));
  return {
    url: `${AVALON_OUTSIDE_MEDIA_ROUTE}/${payload}.${signature}/${tokenLabelFor(input)}`,
    expiresAt,
  };
});

/** Verifies the HMAC signature and expiry on a token from `AVALON_OUTSIDE_MEDIA_ROUTE`. */
export const verifyOutsideMediaToken = Effect.fn("AvalonOutsideMedia.verifyToken")(function* (
  signer: AssetSigner["Service"],
  token: string,
) {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return Option.none<OutsideMediaClaims>();
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (signature.includes(".")) return Option.none<OutsideMediaClaims>();
  const valid = yield* signer
    .verify(signed(payload), signature)
    .pipe(Effect.orElseSucceed(() => false));
  if (!valid) return Option.none<OutsideMediaClaims>();
  const claims = Option.flatMap(
    Option.liftThrowable(() => base64UrlDecodeUtf8(payload))(),
    decodeClaims,
  );
  const now = yield* Clock.currentTimeMillis;
  return Option.filter(claims, (one) => one.expiresAt > now);
});
