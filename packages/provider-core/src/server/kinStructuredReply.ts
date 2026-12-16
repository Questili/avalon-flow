import { extractJsonObject } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";

/** Only readers that opt in can ignore prose after one leading JSON object. */
export const kinStructuredReply = (schema: Schema.Top, text: string) => {
  if (Schema.resolveAnnotations(schema)?.["kinTrailingProse"] !== true) return text;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{")) return text;
  const object = extractJsonObject(trimmed);
  return trimmed.startsWith(object) && !trimmed.slice(object.length).includes("{") ? object : text;
};
