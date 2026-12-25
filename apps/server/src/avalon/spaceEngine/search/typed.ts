import { phoneTyped } from "./phones.ts";

const WORD_RE = /[\p{L}\p{N}\p{M}\p{Co}]+/gu;

export type ParsedQuery = {
  readonly raw: string;
  readonly norm: string;
  readonly words: ReadonlyArray<string>;
  /** The same words without case or accents, one for one. */
  readonly normWords: ReadonlyArray<string>;
  /** The digits a phone number is known by, when that is what was typed. */
  readonly phone?: string;
};

export const normalizeSearch = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

export const parseSearchQuery = (text: string): ParsedQuery => {
  const raw = text.trim();
  const written = (raw.normalize("NFC").match(WORD_RE) ?? []).flatMap((word) => {
    const norm = normalizeSearch(word);
    return norm === "" ? [] : [{ word, norm }];
  });
  // What begins another word asks nothing that word doesn't.
  const asked = written.filter(
    ({ norm }, at) =>
      !written.some(
        (other, i) => i !== at && other.norm.startsWith(norm) && (other.norm !== norm || i < at),
      ),
  );
  const phone = phoneTyped(raw);
  return {
    raw,
    ...(phone === undefined ? {} : { phone }),
    norm: normalizeSearch(raw),
    words: asked.map(({ word }) => word),
    normWords: asked.map(({ norm }) => norm),
  };
};

export const tokensOf = (text: string): ReadonlyArray<string> =>
  normalizeSearch(text).match(WORD_RE) ?? [];

export const tokenMatches = (tokens: ReadonlyArray<string>, word: string) =>
  tokens.some((token) => token.startsWith(word));

/** Whether a person's display name or handle matches at least one query word. */
export const matchedWordsForPerson = (
  person: { readonly name: string; readonly handle: string },
  normWords: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const tokens = [...tokensOf(person.name), ...tokensOf(person.handle)];
  if (tokens.length === 0) return [];
  return normWords.filter((word) => tokenMatches(tokens, word));
};
