import * as Schema from "effect/Schema";

import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";
import { KinAttachment } from "./kinChat.ts";

/** A file on a record, as someone who may read that field sees it. */
export const KinEngineFile = Schema.Struct({
  /** Its id in the company's Files, which opens it. */
  id: Schema.String,
  name: Schema.String,
  /** Both missing when Files has nothing by this id. */
  mimeType: Schema.optional(KinTrimmedText),
  bytes: Schema.optional(NonNegativeInt),
  /** Came from outside the company. */
  untrusted: Schema.optional(Schema.Literal(true)),
});
export type KinEngineFile = typeof KinEngineFile.Type;

export const KIN_ENGINE_UPLOADS_MAX = 20;
/**
 * Files sent with a write. A file field names one by its upload id; the host files it with the
 * Space's own in Files and puts it on the record, both or neither.
 */
export const KinEngineUploads = Schema.Array(KinAttachment).check(
  Schema.isMaxLength(KIN_ENGINE_UPLOADS_MAX),
);
