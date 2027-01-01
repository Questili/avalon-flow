import type {
  AvalonEngineSyncService,
  AvalonEngineSyncWhy,
} from "@t3tools/contracts/avalonEngineSync";
import * as Predicate from "effect/Predicate";
import type * as McpSchema from "effect/ai/McpSchema";

import { capText } from "../text.ts";
import type { AvalonGatewayError } from "./McpGateway.ts";
import { retryAfterMs } from "./McpGateway.ts";
import { clean } from "./ResultText.ts";

/**
 * What a Space is told when it reads a company's own service by itself: the tool's answer as
 * structured data, or why there is none. Never the credential, nor the service's own words.
 */
export type SpaceRead =
  | { readonly _tag: "answer"; readonly value: unknown; readonly label: string }
  | {
      readonly _tag: "none";
      readonly why: AvalonEngineSyncWhy;
      /** How long the service asks to be left alone. */
      readonly waitMs?: number | undefined;
    };

export const noRead = (why: AvalonEngineSyncWhy, waitMs?: number): SpaceRead => ({
  _tag: "none",
  why,
  ...(waitMs === undefined ? {} : { waitMs }),
});

/** The data of a result: as the tool structured it, or as the JSON its text is. */
export const resultValue = (result: McpSchema.CallToolResult): unknown => {
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = result.content.flatMap((one) => (one.type === "text" ? [one.text] : [])).join("");
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

export const whyNoAnswer = (
  error: AvalonGatewayError,
  signedIn: boolean,
  now: number,
): SpaceRead => {
  const waitMs = retryAfterMs(error.retryAfter, now);
  switch (error.reason) {
    case "key_refused":
      return noRead(signedIn ? "signed_out" : "key_refused");
    case "too_large":
      return noRead("too_many");
    case "protocol":
      return noRead("refused");
    default:
      return noRead(error.status === 429 ? "busy" : "unreachable", waitMs);
  }
};

const PAGE = "cursor";
const KINDS: Readonly<Record<string, "text" | "number" | "yesno">> = {
  string: "text",
  number: "number",
  integer: "number",
  boolean: "yesno",
};
const words = (value: unknown, most: number) =>
  typeof value === "string" && value.trim() !== "" ? capText(clean(value).trim(), most) : undefined;

/** What a tool can be asked with, as its own schema says: the plain ones, without the page. */
export const asksOf = (schema: unknown): AvalonEngineSyncService["tools"][number]["asks"] => {
  const properties = Predicate.hasProperty(schema, "properties") ? schema.properties : undefined;
  if (!Predicate.isObject(properties)) return [];
  const listed = Predicate.hasProperty(schema, "required") ? schema.required : undefined;
  const required = new Set(Array.isArray(listed) ? listed : []);
  return Object.entries(properties).flatMap(([name, one]) => {
    if (name === PAGE || name.length > 60 || !Predicate.isObject(one)) return [];
    const { type, description } = one as { type?: unknown; description?: unknown };
    const among = Reflect.get(one, "enum");
    const choices = Array.isArray(among)
      ? among.filter((option): option is string => typeof option === "string").slice(0, 100)
      : [];
    const kind = choices.length > 0 ? "choice" : typeof type === "string" ? KINDS[type] : undefined;
    const says = words(description, 200);
    if (kind === undefined && !required.has(name)) return [];
    return [
      {
        name,
        kind: kind ?? "text",
        need: required.has(name),
        ...(says === undefined ? {} : { says }),
        ...(choices.length === 0 ? {} : { choices }),
      },
    ];
  });
};
export const shownWords = words;
