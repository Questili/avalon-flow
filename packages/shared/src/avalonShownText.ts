/**
 * Text a connected service wrote, as a person approving its call may be shown it. The host and
 * the card both use these, so what a card stores and what it shows are cut the same way.
 */

// Characters that draw nothing or reorder what follows: format and control characters (zero-width
// spaces, joiners, direction overrides and isolates, line breaks) and the Hangul and grapheme fillers.
const HIDDEN = /[\p{Cf}\p{Cc}\u034F\u115F\u1160\u3164\uFFA0]/u;
const HIDDEN_ALL = new RegExp(HIDDEN.source, "gu");

/** One line with nothing invisible in it; "" when nothing readable is left. */
export const avalonVisibleText = (text: string): string =>
  text.replace(/\s+/gu, " ").replace(HIDDEN_ALL, "").replace(/\s+/gu, " ").trim();

const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/u;
// Any quotation mark, or a double prime that reads as one; a single mark between two letters is an
// apostrophe ("doesn't") and stays.
const QUOTE =
  /["\u201C\u201D\u201E\u201F\u00AB\u00BB\u2039\u203A\u300C-\u300F\u301D-\u301F\uFF02\u275B-\u275E\u2E42\u2033\u2036]|(?<!\p{L})['\u2018\u2019\u201A\u201B\uFF07]|['\u2018\u2019\u201A\u201B\uFF07](?!\p{L})/u;
const CLAIM_MAX = 200;

/**
 * What a service says its tool does, as the card may quote it: its first line, up to the first
 * quotation mark, its first sentence, at most 200 characters. The card draws the quotation marks
 * itself, so nothing in the text can close them and go on as the product's own words.
 */
export function avalonClaimText(text: string): string {
  const line = avalonVisibleText(text.split(LINE_BREAK)[0] ?? "");
  const unquoted = (line.split(QUOTE)[0] ?? "").trim();
  const sentence = (unquoted.match(/^.*?[.!?](?=\s|$)/u)?.[0] ?? unquoted).trim();
  const characters = Array.from(sentence);
  return characters.length <= CLAIM_MAX
    ? sentence
    : `${characters
        .slice(0, CLAIM_MAX - 1)
        .join("")
        .trimEnd()}…`;
}

/** A piece of a value as shown: its own text, or one invisible character named, as `U+202E`. */
export interface AvalonShownPart {
  readonly text: string;
  readonly mark: boolean;
}

// Hindi, Malayalam, Persian and family emoji are spelled with a joiner after one of these. Written
// as alternatives: V8 misses an emoji pair when they are one class.
const JOINS =
  /(?!\p{Script=Latin})(?:\p{L}|(?<!\p{Script=Latin})\p{M}|\p{Emoji_Modifier}|\p{Extended_Pictographic})[\u200C\u200D]$/u;

/**
 * A value sent as is, shown so nothing in it hides or reorders: each invisible character
 * (except a line break, a tab or a joiner that spells a word or an emoji) becomes a named mark,
 * so a person sees it is there.
 */
export function avalonMarkedParts(value: string): ReadonlyArray<AvalonShownPart> {
  const parts: Array<AvalonShownPart> = [];
  let text = "";
  for (const character of value) {
    if (
      character === "\n" ||
      character === "\t" ||
      !HIDDEN.test(character) ||
      JOINS.test(text.slice(-2) + character)
    ) {
      text += character;
      continue;
    }
    if (text !== "") parts.push({ text, mark: false });
    text = "";
    const code = character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
    parts.push({ text: `U+${code}`, mark: true });
  }
  if (text !== "") parts.push({ text, mark: false });
  return parts;
}
