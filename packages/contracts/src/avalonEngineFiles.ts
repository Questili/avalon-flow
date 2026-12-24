import * as Schema from "effect/Schema";

import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { AvalonAttachment } from "./avalonChat.ts";

/** A file on a record, as someone who may read that field sees it. */
export const AvalonEngineFile = Schema.Struct({
  /** Its id in the company's Files, which opens it. */
  id: Schema.String,
  name: Schema.String,
  /** Both missing when Files has nothing by this id. */
  mimeType: Schema.optional(AvalonTrimmedText),
  bytes: Schema.optional(NonNegativeInt),
  /** Came from outside the company. */
  untrusted: Schema.optional(Schema.Literal(true)),
});
export type AvalonEngineFile = typeof AvalonEngineFile.Type;

export const AVALON_ENGINE_UPLOADS_MAX = 20;
/**
 * Files sent with a write. A file field names one by its upload id; the host files it with the
 * Space's own in Files and puts it on the record, both or neither.
 */
export const AvalonEngineUploads = Schema.Array(AvalonAttachment).check(
  Schema.isMaxLength(AVALON_ENGINE_UPLOADS_MAX),
);
