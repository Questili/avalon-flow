/**
 * The page an Avalon Flow reply posted, as text: what the page limits count (`margin.ts`) and what
 * a rubric's judge reads (`rubric.ts`), so neither grades 16 KB of markup as if it were words.
 */
import { type PageCounts, wordsIn } from "./margin.ts";

type PageCall = {
  readonly tool: string;
  readonly input: unknown;
  readonly failed?: boolean | undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const PAGE_TOOL = /(?:^|_)visual$|^html_render$/;
/** The HTML of every page the turn showed. A refused call or a private preview showed none. */
export const postedPages = (calls: ReadonlyArray<PageCall>): ReadonlyArray<string> =>
  calls.flatMap(({ tool, input, failed }) =>
    PAGE_TOOL.test(tool) &&
    failed === false &&
    isRecord(input) &&
    input.review !== "preview" &&
    typeof input.html === "string"
      ? [input.html]
      : [],
  );

// A comment, an element whose content is never drawn as text, a declaration, or one tag.
const MARKUP =
  /<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|title|desc|metadata)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?(?:<\/\1\s*>|$)|<[!?][^>]*>|<(\/?)([a-z][a-z0-9:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
/** Tags inside a run of text. Every other one ends the word, and a block ends the line. */
const JOINS = new Set("a abbr b code em i mark s small strong sub sup u wbr".split(" "));
const SAME_LINE = new Set(["button", "img", "input", "label", "span", "td", "th", "tspan"]);
const HEADING = /^h[1-6]$/;
const SECTION = new Set(["article", "details", "section"]);

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  bull: "•",
  gt: ">",
  hellip: "…",
  ldquo: "“",
  lsquo: "‘",
  lt: "<",
  mdash: "—",
  middot: "·",
  minus: "−",
  nbsp: " ",
  ndash: "–",
  quot: '"',
  rarr: "→",
  rdquo: "”",
  rsquo: "’",
  times: "×",
};
const decoded = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+\d*));/gi, (whole, dec, hex, name) => {
    if (name !== undefined) return ENTITIES[name] ?? whole;
    const code = dec === undefined ? Number.parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });

/**
 * A page's text, one line per block, and how many sections it has: its headings, or without any,
 * its section elements. Text a tap reveals counts, since the reader still has to get through it;
 * text a script draws can't be known without a browser and is left out.
 */
export const pageText = (html: string): { readonly text: string; readonly sections: number } => {
  let headings = 0;
  let sections = 0;
  const text = html
    .replace(/\s+/g, " ")
    .replace(
      MARKUP,
      (_, drawnNever, closing: string | undefined, name: string | undefined, attrs = "") => {
        if (drawnNever !== undefined || name === undefined) return "";
        const tag = name.toLowerCase();
        if (closing === "") {
          if (HEADING.test(tag) || /\brole\s*=\s*["']?heading\b/i.test(attrs)) headings++;
          else if (SECTION.has(tag)) sections++;
        }
        return JOINS.has(tag) ? "" : SAME_LINE.has(tag) ? " " : "\n";
      },
    );
  return {
    text: decoded(text)
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line) => line !== "")
      .join("\n"),
    sections: headings > 0 ? headings : sections,
  };
};

const RUN = 3;
const runsOf = (text: string) => {
  const words = wordsIn(text).map((word) =>
    word.toLowerCase().replace(/[^\p{L}\p{N}.%]|\.$/gu, ""),
  );
  return words.slice(RUN - 1).map((_, at) => words.slice(at, at + RUN).join(" "));
};
/** The share, 0 to 1, of the reply's three-word runs that the page has too. */
export const overlapOf = (reply: string, page: string) => {
  const said = runsOf(reply);
  if (said.length === 0) return 0;
  const shown = new Set(runsOf(page));
  return Math.round((100 * said.filter((run) => shown.has(run)).length) / said.length) / 100;
};

export interface ReplyPage extends PageCounts {
  readonly text: string;
  /** Characters of HTML, without inline `data:` files. */
  readonly markup: number;
}

/** Everything the turn posted as pages, counted as one page beside the reply; undefined without one. */
export const replyPage = (run: {
  readonly calls: ReadonlyArray<PageCall>;
  readonly text: string;
  readonly deliveredText?: string | undefined;
}): ReplyPage | undefined => {
  const pages = postedPages(run.calls);
  if (pages.length === 0) return undefined;
  const read = pages.map(pageText);
  const text = read.map((page) => page.text).join("\n");
  return {
    text,
    visibleWords: wordsIn(text).length,
    sections: read.reduce((sum, page) => sum + page.sections, 0),
    overlap: overlapOf(run.deliveredText ?? run.text, text),
    markup: pages.reduce(
      (sum, html) => sum + html.replace(/data:[\w/+.-]+[;,][^"')\s]*/g, "").length,
      0,
    ),
  };
};
