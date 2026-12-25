import * as Schema from "effect/Schema";

/** Limits on the page a reply posted, counted on the text a reader sees, never on its markup. */
export const PageLimits = Schema.Struct({
  /** Up to 50% over is within margin. */
  visibleWords: Schema.optional(Schema.Number),
  /** One over is within margin. */
  sections: Schema.optional(Schema.Number),
  /** Share of the chat reply, 0 to 1, that the page says in the same words. 0.1 over is within margin. */
  maxOverlap: Schema.optional(Schema.Number),
});
export type PageLimits = typeof PageLimits.Type;

/**
 * Countable limits on the visible reply, graded in three bands: at or under the limit passes,
 * a little over passes "within margin", and more fails. The owner chose to stop chasing exact
 * lengths for agent voices; the word ceilings stay in the characters as targets.
 */
export const Limits = Schema.Struct({
  /** Characters. Up to 50% over is within margin. */
  chars: Schema.optional(Schema.Number),
  /** Up to 50% over is within margin. */
  words: Schema.optional(Schema.Number),
  /** For each count below, one over is within margin. */
  emoji: Schema.optional(Schema.Number),
  exclamations: Schema.optional(Schema.Number),
  questions: Schema.optional(Schema.Number),
  /** Lines that start with `-` or `*` and a space. */
  bullets: Schema.optional(Schema.Number),
  /** Blocks separated by a blank line. */
  paragraphs: Schema.optional(Schema.Number),
  bubbles: Schema.optional(Schema.Number),
  sentences: Schema.optional(Schema.Number),
  /** Graded by `pageLimitChecks`: the page is in the turn's calls, not in its text. */
  page: Schema.optional(PageLimits),
});
export type Limits = typeof Limits.Type;

/**
 * A case passes when at least `passes` of every `of` finished samples pass, within margin or not.
 * Without it, a case passes when more than half its samples pass.
 */
export const CaseMargin = Schema.Struct({ passes: Schema.Number, of: Schema.Number });
export type CaseMargin = typeof CaseMargin.Type;

export type State = "pass" | "margin" | "fail";
export interface Check {
  readonly check: string;
  readonly pass: boolean;
  /** Passed only within margin. */
  readonly margin?: true;
}

const FENCE = /^[ \t]*(?:```|~~~)/;
const HEADING = /^[ \t]{0,3}#{1,6}[ \t]/;
const LIST_MARK = /^[ \t]*(?:[-*+•]|\d+[.)])[ \t]+/;
/** The text a reader sees: a figure's line draws a picture, and a link shows its label only. */
export const readable = (text: string) =>
  text
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, (_, label: string) => label);
export const wordsIn = (text: string): ReadonlyArray<string> =>
  readable(text)
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));

const TABLE_RULE = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const cellsIn = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/).length;
/** The lines that are not in a table. Its outer pipes are optional; its rule line is not. */
const outsideTables = (lines: ReadonlyArray<string>) => {
  let inTable = false;
  return lines.filter((line, at) => {
    const next = lines[at + 1] ?? "";
    const heads =
      line.includes("|") &&
      next.includes("|") &&
      TABLE_RULE.test(next) &&
      cellsIn(line) === cellsIn(next);
    const ends =
      line.trim() === "" || FENCE.test(line) || HEADING.test(line) || LIST_MARK.test(line);
    inTable = heads || (inTable && !ends);
    return !inTable && !/^[ \t]*\|/.test(line);
  });
};

const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });
const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|vs|approx|rs|mr|mrs|ms|dr|st|pvt)\.\s*$/i;
/** Short for something only ahead of a number: "No. 12", "Dec. 25". Alone, "No." is a sentence. */
const NUMBERED = /(?:^|[\s(])(?:nos?|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.\s*$/i;
/** The segmenter joins a sentence that starts with a number to the one before: "Paid. ₹500 is left." */
const BEFORE_NUMBER = /(?<=[.!?]["'’”)]?\s+)(?=\p{Sc}?\d)/u;
/** Sentences of prose. A list item is one or more; headings, tables and code are none. */
export const sentencesIn = (text: string): ReadonlyArray<string> => {
  let fenced = false;
  const prose = readable(text)
    .split("\n")
    .filter((line) => {
      if (!FENCE.test(line)) return !fenced;
      fenced = !fenced;
      return false;
    });
  return outsideTables(prose).flatMap((line) => {
    if (HEADING.test(line)) return [];
    const parts = [...SENTENCES.segment(line.replace(LIST_MARK, ""))].flatMap(({ segment }) =>
      segment.split(BEFORE_NUMBER),
    );
    const sentences: Array<string> = [];
    let open = "";
    for (const [at, part] of parts.entries()) {
      open += part;
      if (ABBREVIATION.test(open) || (NUMBERED.test(open) && /^#?\d/.test(parts[at + 1] ?? "")))
        continue;
      sentences.push(open);
      open = "";
    }
    return [...sentences, open].map((one) => one.trim()).filter((one) => wordsIn(one).length > 0);
  });
};

const EMOJI = /[\uD83C-\uD83E][\uDC00-\uDFFF]|[☀-➿]/g;
const COUNTS = {
  emoji: (text: string) => text.match(EMOJI)?.length ?? 0,
  exclamations: (text: string) => text.split("!").length - 1,
  questions: (text: string) => text.split("?").length - 1,
  bullets: (text: string) => text.match(/^[ \t]*[-*] /gm)?.length ?? 0,
  paragraphs: (text: string) =>
    text.trim() === "" ? 0 : text.trim().split(/\n[ \t]*\n\s*/).length,
  bubbles: (text: string, bubbles: number | undefined) => bubbles ?? (text.trim() === "" ? 0 : 1),
  sentences: (text: string) => sentencesIn(text).length,
};
export const paragraphsIn = COUNTS.paragraphs;

const banded = (name: string, limit: number, actual: number, over: number): Check => {
  const label = `limits ${name} <= ${limit}: ${actual}`;
  if (actual <= limit) return { check: label, pass: true };
  // Overlap is a share, and 0.7 + 0.1 falls just short of 0.8.
  if (actual <= limit + over + 1e-9)
    return { check: `${label} (within margin)`, pass: true, margin: true };
  return { check: label, pass: false };
};

export const limitChecks = (
  limits: Limits | undefined,
  text: string,
  bubbles?: number,
): Array<Check> => {
  if (limits === undefined) return [];
  const { chars, words, page: _page, ...counts } = limits;
  return [
    ...(chars === undefined ? [] : [banded("chars", chars, text.length, Math.floor(chars / 2))]),
    ...(words === undefined
      ? []
      : [banded("words", words, wordsIn(text).length, Math.floor(words / 2))]),
    ...Object.entries(counts).flatMap(([name, limit]) =>
      limit === undefined
        ? []
        : [banded(name, limit, COUNTS[name as keyof typeof COUNTS](text, bubbles), 1)],
    ),
  ];
};

/** A page as `pageLimitChecks` reads it. */
export interface PageCounts {
  readonly visibleWords: number;
  readonly sections: number;
  readonly overlap: number;
}

/** `expect.limits.page` on the page the turn posted. No page, or one with no text, fails. */
export const pageLimitChecks = (
  limits: PageLimits | undefined,
  page: PageCounts | undefined,
): Array<Check> => {
  if (limits === undefined) return [];
  if (page === undefined) return [{ check: "limits page: none was posted", pass: false }];
  if (page.visibleWords === 0)
    return [{ check: "limits page: it holds no text a reader sees", pass: false }];
  const { visibleWords, sections, maxOverlap } = limits;
  return [
    ...(visibleWords === undefined
      ? []
      : [
          banded(
            "page.visibleWords",
            visibleWords,
            page.visibleWords,
            Math.floor(visibleWords / 2),
          ),
        ]),
    ...(sections === undefined ? [] : [banded("page.sections", sections, page.sections, 1)]),
    ...(maxOverlap === undefined ? [] : [banded("page.maxOverlap", maxOverlap, page.overlap, 0.1)]),
  ];
};

export const sampleState = (checks: ReadonlyArray<Check>): State =>
  checks.some((check) => !check.pass)
    ? "fail"
    : checks.some((check) => check.margin === true)
      ? "margin"
      : "pass";

/**
 * A case's state from its finished samples' states. It fails without enough passes; it passes
 * within margin when a sample needed the margin, or a case with `margin` lost a sample.
 */
export const caseState = (
  states: ReadonlyArray<State>,
  margin: CaseMargin | undefined,
): State | undefined => {
  if (states.length === 0) return undefined;
  const passed = states.filter((state) => state !== "fail").length;
  const enough =
    margin === undefined
      ? passed > states.length / 2
      : passed >= Math.ceil((states.length * margin.passes) / margin.of);
  if (!enough) return "fail";
  const lostOne = margin !== undefined && passed < states.length;
  return lostOne || states.includes("margin") ? "margin" : "pass";
};

export const rowState = (row: {
  readonly pass: boolean;
  readonly withinMargin?: boolean | undefined;
}) => (row.withinMargin === true ? "margin" : row.pass ? "pass" : "fail");
/** A case's state from its finished samples. */
export const rowsState = (
  rows: ReadonlyArray<{
    readonly pass: boolean;
    readonly withinMargin?: boolean | undefined;
    readonly error?: string | undefined;
  }>,
  margin: CaseMargin | undefined,
) => caseState(rows.filter((row) => row.error === undefined).map(rowState), margin);
export const STATE_LABEL: Record<State, string> = {
  pass: "pass",
  margin: "pass within margin",
  fail: "FAIL",
};
