import { stableStringify } from "@t3tools/shared/relaySigning";
import { sha256Hex } from "../shortHash.ts";
import { KinChatError } from "@t3tools/contracts";
import type { PictureRequest } from "./renderer.ts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { McpSchema } from "effect/ai";
import { VisualInput, VisualResult, visualPage } from "../widgets/visualCard.ts";
import { KinToolchain } from "../gendocs/toolchain.ts";
import { KinPictureRenderer } from "./renderer.ts";

export const ReviewInput = Schema.Struct({
  ...VisualInput.fields,
  review: Schema.optional(Schema.String),
  tap: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
const Preview = Schema.Struct({
  review: Schema.String,
  next: Schema.String,
  pictures: Schema.Array(Schema.String),
});
export const ReviewResult = Schema.Union([VisualResult, Preview]);

const isPreview = Schema.is(Preview);

// Keep preview pixels out of structured text. Only this turn's model sees the pictures.
export const reviewImages = (result: McpSchema.CallToolResult) => {
  if (result.isError || !isPreview(result.structuredContent)) return result;
  const { pictures, ...metadata } = result.structuredContent;
  return new McpSchema.CallToolResult({
    ...result,
    structuredContent: metadata,
    content: [
      { type: "text", text: JSON.stringify(metadata) },
      ...pictures.map((data) => ({
        type: "image" as const,
        mimeType: "image/png",
        data: new Uint8Array(Buffer.from(data, "base64")),
      })),
    ],
  });
};

// A reviewed draft cannot be swapped for a different page or reused by another turn.
const secret = SecureRandom.uuidV4Unsafe();
const refuse = (message: string) => new KinChatError({ reason: "invalid_state", message });
export const reviewVisual = Effect.fn("KinPictures.reviewVisual")(function* (
  wakeupId: string,
  input: typeof ReviewInput.Type,
  inputs: PictureRequest["inputs"] = Effect.succeed({ files: [] }),
  /** A scheduled turn's page drawn only by the house sheet (`plainBriefPage`): posted unpreviewed. */
  plainPage = false,
) {
  const { review, ...draft } = input;
  const tap = input.tap;
  const page = yield* visualPage(draft);
  const token = sha256Hex(stableStringify([wakeupId, page, tap ?? null, secret]));
  if (review === token) return null;
  if (review !== undefined && review !== "preview")
    return yield* refuse("The page or turn changed. Preview it again.");
  // Asked for or not: the tool's own words ask every page for a preview.
  if (plainPage && tap === undefined) return null;
  // Legacy one-line text figures have no layout, styling or interaction to preview.
  const plain = page.html.replace(/<\/?(?:p|div|b|strong|em|i)>/gi, " ");
  if (
    review === undefined &&
    tap === undefined &&
    plain.length <= 120 &&
    !/[<>&]|\S{21}/.test(plain)
  )
    return null;
  const renderer = yield* Effect.serviceOption(KinPictureRenderer);
  if (Option.isNone(renderer))
    return yield* refuse("Private previews are unavailable on this host. Answer in text.");
  const toolchain = yield* Effect.serviceOption(KinToolchain);
  const fonts = Option.isSome(toolchain) ? yield* toolchain.value.fonts() : undefined;
  const pictures: string[] = [];
  for (const width of [320, 728] as const) {
    const shot = yield* renderer.value.render({
      html: page.html,
      size: "page",
      review: { width, ...(tap === undefined ? {} : { tap }) },
      fonts,
      inputs,
    });
    if (shot._tag !== "drawn")
      return yield* refuse(
        width + "px: " + shot.reason + " Nothing posted. Fix and preview or answer in text.",
      );
    pictures.push(Buffer.from(shot.png).toString("base64"));
    if (tap !== undefined) {
      if (!shot.afterTap) return yield* refuse("The tap could not be checked. Preview again.");
      pictures.push(Buffer.from(shot.afterTap).toString("base64"));
    }
  }
  return {
    review: token,
    pictures,
    next:
      "Private preview: 320 then 728px" +
      (tap ? ", before and after the tap at each width" : "") +
      ". Inspect the actual text against the art, overlaps, clipping and interaction. Fix and preview again if needed. If clear, repeat unchanged with this review code. If you cannot inspect it, answer in text.",
  };
});
