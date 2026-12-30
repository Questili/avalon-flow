import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { sha256Hex } from "../shortHash.ts";

const notSealable = (what: string) =>
  new AvalonChatError({
    reason: "invalid_state",
    message: `That action's details can't be sealed (${what}), so nothing was proposed.`,
  });

class NotJson {
  readonly what: string;
  constructor(what: string) {
    this.what = what;
  }
}

const isPlainObject = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/**
 * Strict canonical JSON: keys sorted at every depth, `undefined` properties left out as
 * `JSON.stringify` does, `toJSON` honoured, and anything JSON can't carry faithfully refused
 * rather than flattened, so two different payloads never share a hash.
 */
const canonicalJson = (value: unknown, key: string, stack: Set<object>): string => {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) throw new NotJson(String(value));
      return JSON.stringify(value);
    case "object":
      break;
    default:
      throw new NotJson(typeof value);
  }
  const node: object = value;
  if (stack.has(node)) throw new NotJson("circular");
  stack.add(node);
  try {
    const toJSON = (node as { readonly toJSON?: unknown }).toJSON;
    if (typeof toJSON === "function") return canonicalJson(toJSON.call(node, key), key, stack);
    if (Array.isArray(node)) {
      const items: Array<string> = [];
      for (let index = 0; index < node.length; index++)
        items.push(canonicalJson(node[index], String(index), stack));
      return `[${items.join(",")}]`;
    }
    if (!isPlainObject(node)) throw new NotJson(node.constructor?.name ?? "object");
    const record = node as Record<string, unknown>;
    const fields = Object.keys(record)
      .filter((name) => record[name] !== undefined)
      .toSorted()
      .map((name) => `${JSON.stringify(name)}:${canonicalJson(record[name], name, stack)}`);
    return `{${fields.join(",")}}`;
  } finally {
    stack.delete(node);
  }
};

/** SHA-256 of the payload's canonical JSON; a payload JSON can't carry faithfully is refused. */
export const payloadHashOf = (payload: unknown): Effect.Effect<string, AvalonChatError> =>
  Effect.try({
    try: () => sha256Hex(canonicalJson(payload, "", new Set())),
    catch: (error) =>
      notSealable(
        error instanceof NotJson
          ? error.what
          : error instanceof RangeError
            ? "too deep"
            : "unreadable",
      ),
  });
