import { cutText } from "../text.ts";

/** The most of a message body a lead is shown; past it the prompt cuts the text. */
export const messageBodyLimit = 8_000;
const textFieldLimit = 2_000;

/** Where the rest of a cut message is: its read, by the ids the quote carries. */
type ReadRest = { readonly message: string; readonly chat?: string | undefined };

const cut = (field: string, limit: number, rest?: ReadRest) => {
  if (field.length <= limit) return field;
  const code = field.charCodeAt(limit - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit;
  return cutText(field, end, {
    boundary: "codeUnit",
    mark: (omitted) =>
      rest === undefined
        ? `…[truncated ${omitted} chars]`
        : `…[truncated ${omitted} chars; read on: avalon_chat_read with ${rest.chat === undefined ? "" : `chatId ${rest.chat}, `}messageId ${rest.message}, start ${field.length - omitted}]`,
  });
};

/** The message a quoted body belongs to, when the quote names it. */
const restOf = (holder: unknown, inChat: string | undefined): ReadRest | undefined => {
  if (typeof holder !== "object" || holder === null) return undefined;
  const { message, chat } = holder as { message?: unknown; chat?: unknown };
  const where = typeof chat === "string" ? chat : inChat;
  return typeof message === "string"
    ? { message, ...(where === undefined ? {} : { chat: where }) }
    : undefined;
};

// Markup, control, format (bidi, zero-width) and line-separator characters.
const unsafeCharacter = /[<>&\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const unicodeEscape = (character: string) =>
  character
    .split("")
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");
// One pass, so JSON's own escapes are read whole and never re-escaped.
const unsafeOrEscape = new RegExp(
  `\\\\(?:["\\\\/bfnrt]|u[\\da-fA-F]{4})|${unsafeCharacter.source}`,
  "gu",
);
const controls: Readonly<Record<string, string>> = {
  "\\b": "\\u0008",
  "\\f": "\\u000c",
  "\\n": "\\u000a",
  "\\r": "\\u000d",
  "\\t": "\\u0009",
};

/** A text field as a lead is shown it in a tool result: cut past `limit`, escaped as `quote()` escapes it. */
export const cappedText = (field: string, limit = textFieldLimit) =>
  cut(field, limit).replace(unsafeCharacter, unicodeEscape);

/**
 * Text fields cut past their limits, but for those named in `whole`, which go in whole. `chat` is
 * the chat a quoted message is in when the quote leaves it out, so a cut body says where to read on.
 */
export type CapText =
  | boolean
  | { readonly whole: ReadonlyArray<string>; readonly chat?: string | undefined };

export function encoded(value: unknown, capText: CapText = false): string {
  const whole = typeof capText === "object" ? capText.whole : [];
  const inChat = typeof capText === "object" ? capText.chat : undefined;
  const json =
    JSON.stringify(value, function (this: unknown, key, field: unknown) {
      return !capText || typeof field !== "string" || whole.includes(key)
        ? field
        : key === "body"
          ? cut(field, messageBodyLimit, restOf(this, inChat))
          : cut(field, textFieldLimit);
    }) ?? "null";
  return json.replace(unsafeOrEscape, (character) =>
    character.startsWith("\\") ? (controls[character] ?? character) : unicodeEscape(character),
  );
}

/** Bound the rendered field without splitting a JSON escape or a Unicode character. */
export function encodedCappedText(field: string, limit: number): string {
  let chars = limit;
  let value = encoded(cut(field, chars));
  while (value.length > limit + 30) {
    chars = Math.floor(chars / 2);
    value = encoded(cut(field, chars));
  }
  return value;
}

export const quoteLines = (label: string, lines: ReadonlyArray<string>) =>
  `> BEGIN QUOTE: ${label}\n${lines.map((line) => `> ${line}`).join("\n")}\n> END QUOTE`;

export function quote(label: string, value: unknown, capText: CapText = false): string {
  return quoteLines(label, [encoded(value, capText)]);
}
