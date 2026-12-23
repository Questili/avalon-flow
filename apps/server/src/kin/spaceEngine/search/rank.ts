import type { KinEngineSearchHit, KinEngineSearchMatchBy } from "@t3tools/contracts";

import type { C, CKind } from "../lang.ts";
import { stageLabels, standing, titleOf, typeIn, type Lookup } from "../service/shapes.ts";
import { kindWords, partLabel } from "../service/words.ts";
import type { Raw, RawRow } from "../types.ts";
import { shortKeyOf } from "./keys.ts";

const SNIPPET_MAX = 110;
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

export const digitsOf = (text: string) => text.replace(/\D+/g, "");
/** People and phones write one number with or without its country, spaces and leading zero. */
const phoneTyped = (raw: string) => {
  const digits = digitsOf(raw);
  return digits.length >= 7 && /^[\d\s()+./-]+$/.test(raw) ? digits.slice(-9) : undefined;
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

const tokensOf = (text: string): ReadonlyArray<string> =>
  normalizeSearch(text).match(WORD_RE) ?? [];

const tokenMatches = (tokens: ReadonlyArray<string>, word: string) =>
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

const stringsOf = (value: Raw | undefined): ReadonlyArray<string> => {
  if (typeof value === "string") return value.trim() === "" ? [] : [value];
  if (Array.isArray(value))
    return value.filter((one): one is string => typeof one === "string" && one.trim() !== "");
  return [];
};

const excerptAround = (text: string, normWords: ReadonlyArray<string>): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= SNIPPET_MAX) return clean;
  const lower = clean.toLowerCase();
  let at = -1;
  for (const word of normWords) {
    const found = lower.indexOf(word);
    if (found >= 0 && (at === -1 || found < at)) at = found;
  }
  const start = at <= 24 ? 0 : Math.max(0, at - 24);
  const end = Math.min(clean.length, start + SNIPPET_MAX);
  return `${start > 0 ? "…" : ""}${clean.slice(start, end).trim()}${end < clean.length ? "…" : ""}`;
};

const secondarySnippet = (
  kind: CKind,
  row: RawRow,
  title: string,
  lookup: Lookup,
): string | undefined => {
  for (const field of Object.values(kind.fields)) {
    if (field.name === kind.d.title || field.d.type === "serial") continue;
    const raw = row.cells[field.name];
    if (raw === undefined || raw === null) continue;
    if (field.ty.t === "text" && typeof raw === "string" && raw.trim() !== "") {
      const value = raw.trim();
      if (value !== title) return excerptAround(value, []);
    }
    if (field.ty.t === "link" && typeof raw === "string") {
      const target = lookup.titles.get(raw);
      if (target !== undefined && target !== "" && target !== title) return target;
    }
  }
  return undefined;
};

export interface ScoreInput {
  readonly c: C;
  readonly row: RawRow;
  readonly space: {
    readonly space: string;
    readonly name: string;
  };
  readonly lookup: Lookup;
  readonly query: ParsedQuery;
  readonly matchedPeople: ReadonlyMap<
    string,
    { readonly name: string; readonly words: ReadonlySet<string> }
  >;
  readonly aliasKey?: string | undefined;
  readonly me: string;
  readonly now: string;
  readonly includeDone: boolean;
}

/**
 * Verifies every search word against ONLY cells present in `row.cells` (the viewer's own sight),
 * then ranks the hit. Returns undefined if the match rested on a hidden field or filtered state.
 */
export const verifyAndScore = (input: ScoreInput): KinEngineSearchHit | undefined => {
  const { c, row, space, lookup, query, matchedPeople, aliasKey, me, now, includeDone } = input;
  const kind = c.kinds[row.kind];
  if (kind === undefined) return undefined;

  const title = titleOf(c, row, lookup);
  const key = shortKeyOf(c, row, aliasKey);
  const rawLower = query.raw.toLowerCase();

  const serialValues: Array<string> = [];
  for (const field of Object.values(kind.fields)) {
    if (field.d.type !== "serial") continue;
    const value = row.cells[field.name];
    if (typeof value === "string" && value.trim() !== "") serialValues.push(value.trim());
  }
  const keys = [row.id, ...(aliasKey ? [aliasKey] : []), ...serialValues];
  const exactKey = keys.some((one) => one.toLowerCase() === rawLower);
  const prefixKey = !exactKey && keys.some((one) => one.toLowerCase().startsWith(rawLower));

  const state = standing(c, row, me, now);
  const done = "done" in state && typeof state.done === "boolean" ? state.done : undefined;
  const late = "late" in state && typeof state.late === "boolean" ? state.late : undefined;
  if (!includeDone && done === true && !exactKey) return undefined;

  // Gather only readable text cells and readable person cells on this specific record.
  const titleTokens = tokensOf(title);
  const keyTokens = keys.flatMap(tokensOf);
  const fieldTexts: Array<{ readonly name: string; readonly text: string }> = [];
  const personHits: Array<{
    readonly field: string;
    readonly label: string;
    readonly name: string;
    readonly words: ReadonlySet<string>;
    readonly primary: boolean;
  }> = [];

  const { who: waitsOn } = kind.waits[0] ?? {};
  const waitField = waitsOn?.op === "field" ? waitsOn.name : undefined;

  for (const [name, value] of Object.entries(row.cells)) {
    const ty = typeIn(kind, name);
    if (ty === undefined || Object.hasOwn(kind.facts, name)) continue;
    if (ty.t === "text" || ty.t === "texts") {
      for (const text of stringsOf(value)) fieldTexts.push({ name, text });
    } else if (ty.t === "person" || ty.t === "people") {
      const ids = stringsOf(value);
      for (const id of ids) {
        const matched = matchedPeople.get(id);
        if (matched !== undefined) {
          personHits.push({
            field: name,
            label: partLabel(kind, name),
            name: matched.name,
            words: matched.words,
            primary: name === waitField,
          });
        }
      }
    }
  }

  const allTextTokens = [
    ...keyTokens,
    ...titleTokens,
    ...fieldTexts.flatMap((f) => tokensOf(f.text)),
  ];
  const personWordCovered = new Set<string>();
  for (const hit of personHits) for (const word of hit.words) personWordCovered.add(word);

  const allWordsInTitle =
    query.normWords.length > 0 && query.normWords.every((word) => tokenMatches(titleTokens, word));
  const allWordsInText =
    query.normWords.length > 0 &&
    query.normWords.every((word) => tokenMatches(allTextTokens, word));
  const allWordsCovered =
    query.normWords.length > 0 &&
    query.normWords.every(
      (word) => tokenMatches(allTextTokens, word) || personWordCovered.has(word),
    );

  const { phone } = query;
  const rings =
    phone === undefined
      ? undefined
      : fieldTexts.find(
          ({ name, text }) => kind.fields[name]?.d.as === "phone" && digitsOf(text).includes(phone),
        );

  if (!exactKey && !prefixKey && !allWordsCovered && rings === undefined) return undefined;

  const titleNorm = normalizeSearch(title);
  const exactTitle = query.norm !== "" && titleNorm === query.norm;
  const prefixTitle = !exactTitle && query.norm !== "" && titleNorm.startsWith(query.norm);

  let matchBy: KinEngineSearchMatchBy;
  let score: number;
  if (exactKey) {
    matchBy = "key";
    score = 1000;
  } else if (exactTitle) {
    matchBy = "title";
    score = 850;
  } else if (prefixKey) {
    matchBy = "key";
    score = 780;
  } else if (prefixTitle) {
    matchBy = "title";
    score = 700;
  } else if (allWordsInTitle) {
    matchBy = "title";
    score = 620;
  } else if (personHits.length > 0 && !allWordsInText) {
    matchBy = "person";
    score = 480 + (personHits.some((one) => one.primary) ? 40 : 0);
  } else if (
    personHits.length > 0 &&
    query.normWords.every((word) => personWordCovered.has(word))
  ) {
    matchBy = "person";
    score = 460 + (personHits.some((one) => one.primary) ? 40 : 0);
  } else {
    matchBy = "words";
    // Never the index's own rank: it is worked out over every company's words, hidden ones too.
    score = 250;
  }

  if (done !== true) score += 50;
  if (kind.part === undefined) score += 30;
  if (late === true && done !== true) score += 10;

  let snippet: string | undefined;
  if (matchBy === "person" && personHits[0] !== undefined) {
    const primary = personHits.find((one) => one.primary) ?? personHits[0];
    snippet = `${primary.label}: ${primary.name}`;
  } else if (matchBy === "words") {
    const matchedField =
      rings ??
      fieldTexts.find(
        (one) =>
          one.name !== kind.d.title &&
          query.normWords.some((word) => tokenMatches(tokensOf(one.text), word)),
      );
    snippet =
      matchedField === undefined
        ? secondarySnippet(kind, row, title, lookup)
        : excerptAround(matchedField.text, query.normWords);
  } else {
    snippet = secondarySnippet(kind, row, title, lookup);
  }

  const stageLabel =
    row.stage !== null && row.cells.stage !== undefined
      ? stageLabels(kind).find((one) => one.id === row.stage)?.label
      : undefined;

  return {
    id: row.id,
    key,
    space: space.space,
    spaceName: space.name,
    kind: row.kind,
    kindLabel: kindWords(row.kind, kind.d as never).one,
    title,
    ...(snippet === undefined ? {} : { snippet }),
    ...(stageLabel === undefined ? {} : { stage: stageLabel }),
    ...(done === undefined ? {} : { done }),
    ...(late === undefined ? {} : { late }),
    matchBy,
    score,
  };
};
