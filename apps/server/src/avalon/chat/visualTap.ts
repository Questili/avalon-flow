import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { AssetSigner } from "../../assets/AssetSigner.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../../auth/utils.ts";

/** Bucketed 1-hour expiry window (valid 1–2h), as an outside picture's tapped URL has. */
const TOKEN_BUCKET_MS = 60 * 60 * 1000;

/**
 * One viewer's tap on one page that waits: it opens that page's outside sources for that viewer's
 * session only. Nothing is stored, so another viewer's frame stays closed until they tap.
 */
const VisualTapClaims = Schema.Struct({
  v: Schema.Literal(1),
  orgId: AvalonOrgId,
  attachmentId: Schema.String,
  reader: AuthSessionId,
  expiresAt: Schema.Number,
});
export type VisualTapClaims = typeof VisualTapClaims.Type;

// The asset signer's key also signs other routes; this prefix keeps their tokens apart.
const signed = (payload: string) => `${STORED_ID.visualTap}${payload}`;

const ClaimsJson = Schema.fromJsonString(VisualTapClaims);
const encodeClaims = Schema.encodeSync(ClaimsJson);
const decodeClaims = Schema.decodeUnknownOption(ClaimsJson);

export const mintVisualTap = Effect.fn("AvalonVisualTap.mint")(function* (
  signer: AssetSigner["Service"],
  input: Omit<VisualTapClaims, "v" | "expiresAt">,
) {
  const now = yield* Clock.currentTimeMillis;
  const expiresAt = (Math.floor(now / TOKEN_BUCKET_MS) + 2) * TOKEN_BUCKET_MS;
  const payload = base64UrlEncode(encodeClaims({ v: 1, ...input, expiresAt }));
  return `${payload}.${yield* signer.sign(signed(payload))}`;
});

/**
 * Whether `token` is a live tap on this page by this URL's own reader. Checked on every serve, so
 * a token copied to another session's URL, or one for another page, opens nothing.
 */
export const visualTapHolds = Effect.fn("AvalonVisualTap.holds")(function* (
  signer: AssetSigner["Service"],
  token: string | null,
  page: {
    readonly attachmentId: string;
    readonly reader: AuthSessionId;
    readonly orgId?: AvalonOrgId | undefined;
  },
) {
  if (token === null) return false;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return false;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (signature.includes(".")) return false;
  const valid = yield* signer
    .verify(signed(payload), signature)
    .pipe(Effect.orElseSucceed(() => false));
  if (!valid) return false;
  const claims = Option.flatMap(
    Option.liftThrowable(() => base64UrlDecodeUtf8(payload))(),
    decodeClaims,
  );
  const now = yield* Clock.currentTimeMillis;
  return Option.exists(
    claims,
    (one) =>
      one.expiresAt > now &&
      one.reader === page.reader &&
      // A page whose company couldn't be read stays closed, whatever the tap.
      page.orgId !== undefined &&
      one.orgId === page.orgId &&
      one.attachmentId === page.attachmentId.toLowerCase(),
  );
});
