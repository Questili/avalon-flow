import { extractJsonObject } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";

/** A reply that is one Markdown code block and nothing else, as small models often send JSON. */
const WHOLE_FENCE = /^\s*```(?:json)?[ \t]*\r?\n((?:(?!```)[\s\S])*)```\s*$/i;

/** Only readers that opt in can ignore prose after one leading JSON object. */
export const avalonStructuredReply = (schema: Schema.Top, reply: string) => {
  const text = WHOLE_FENCE.exec(reply)?.[1] ?? reply;
  if (Schema.resolveAnnotations(schema)?.["avalonTrailingProse"] !== true) return text;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("{")) return text;
  const object = extractJsonObject(trimmed);
  return trimmed.startsWith(object) && !trimmed.slice(object.length).includes("{") ? object : text;
};
