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
  /<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript|title|desc|metadata)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)(?:<\/\1\s*>|$)|<[!?][^>]*>|<(\/?)([a-z][a-z0-9:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const names = (list: string): ReadonlySet<string> => new Set(list.split(" "));
/** Tags inside a run of text. Every other one ends the word, and a block ends the line. */
const JOINS = names("a abbr b code em i mark s small strong sub sup u wbr");
const SAME_LINE = names("button img input label span td th tspan");
const VOID = names("area base br col embed hr img input link meta source track wbr");
/** An open element its next sibling closes, as `<p>one<p>two` does. */
const CLOSED_BY: Readonly<Record<string, ReadonlySet<string>>> = {
  dd: names("dd dt"),
  dt: names("dd dt"),
  li: names("li"),
  option: names("option"),
  p: names("p"),
  td: names("td th"),
  th: names("td th"),
  tr: names("td th tr"),
};
const HEADING = /^h[1-6]$/;
const SECTION = names("article details section");

const LATIN_1 =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
/** The names a browser also reads without their semicolon. */
const OLD_ENTITIES: ReadonlyMap<string, string> = new Map([
  ...LATIN_1.split(" ").map((name, at) => [name, String.fromCharCode(160 + at)] as const),
  ...Object.entries({ amp: "&", gt: ">", lt: "<", quot: '"', shy: "" }),
]);
const SYMBOLS =
  "apos ' lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ ndash – mdash — hellip … bull • prime ′ Prime ″ permil ‰ larr ← uarr ↑ rarr → darr ↓ harr ↔ check ✓ cross ✗ minus − ne ≠ le ≤ ge ≥ asymp ≈ infin ∞ euro € trade ™";
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ...OLD_ENTITIES,
  ...[...SYMBOLS.matchAll(/(\w+) (\S)/g)].map(([, name, symbol]) => [name!, symbol!] as const),
  // Marks with no width: they join the letters beside them.
  ...["zwnj", "zwj", "lrm", "rlm"].map((name) => [name, ""] as const),
]);
/** A name in neither list is a space or a symbol: it goes, since its letters are no word on the page. */
const decoded = (text: string) =>
  text.replace(
    /&(?:#(\d{1,7});?|#x([\da-f]{1,6});?|([a-z][a-z\d]*)(;?))/gi,
    (whole, dec, hex, name, end) => {
      if (name !== undefined)
        return end === "" ? (OLD_ENTITIES.get(name) ?? whole) : (ENTITIES.get(name) ?? " ");
      const code = dec === undefined ? Number.parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    },
  );

const attributesOf = (source: string): ReadonlyMap<string, string> =>
  new Map(
    [...source.matchAll(/([^\s=/"'>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map(
      ([, name, double, single, bare]) =>
        [name!.toLowerCase(), double ?? single ?? bare ?? ""] as const,
    ),
  );

/** Whether a declaration block draws its element, by the two properties that decide it. */
const drawing = (css: string) =>
  [...css.matchAll(/(?:^|;)\s*(display|visibility)\s*:\s*([a-z-]+)\s*(!\s*important)?/gi)].map(
    ([, property, value, important]) => ({
      property: property!.toLowerCase(),
      drawn: !/^(?:none|hidden|collapse)$/i.test(value!),
      weight: important === undefined ? 0 : 10_000,
    }),
  );

interface Element {
  readonly tag: string;
  readonly id: string;
  readonly classes: ReadonlyArray<string>;
  readonly hidden: boolean;
}
type Named = Pick<Element, "tag" | "id" | "classes">;
const fits = (compound: string, { tag, id, classes }: Named) =>
  (compound.match(/[.#]?[^.#]+/g) ?? []).every((part) =>
    part.startsWith(".")
      ? classes.includes(part.slice(1))
      : part.startsWith("#")
        ? id === part.slice(1)
        : part === "*" || part.toLowerCase() === tag,
  );

/**
 * The page's own rules that show or hide an element at rest. Rules inside an at-rule, and selectors
 * with a state or a sibling (`:checked ~ .panel`), are for another moment or screen and are skipped.
 */
const rulesOf = (css: string) =>
  [
    ...css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/@[^{};]+(?:;|\{(?:[^{}]*\{[^{}]*\})*[^{}]*\})/g, "")
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ].flatMap(([, selectors, body]) => {
    const declared = drawing(body!);
    if (declared.length === 0) return [];
    return selectors!.split(",").flatMap((selector) => {
      const compounds = selector.trim().split(/\s*>\s*|\s+/);
      if (!compounds.every((one) => /^(?:\*|[a-z][\w-]*)?(?:[.#][\w-]+)*$/i.test(one))) return [];
      const count = (mark: string) => selector.split(mark).length - 1;
      const weight =
        count("#") * 100 + count(".") * 10 + compounds.filter((one) => /^[a-z]/i.test(one)).length;
      return [{ compounds, weight, declared }];
    });
  });

const isHidden = (
  element: Named,
  attributes: ReadonlyMap<string, string>,
  open: ReadonlyArray<Element>,
  rules: ReturnType<typeof rulesOf>,
) => {
  if (open.at(-1)?.hidden === true) return true;
  if (attributes.get("aria-hidden")?.toLowerCase() === "true") return true;
  const closed = attributes.has("hidden") || (element.tag === "dialog" && !attributes.has("open"));
  const matching = rules.filter(({ compounds }) => {
    if (!fits(compounds.at(-1)!, element)) return false;
    let above = open.length;
    return compounds
      .slice(0, -1)
      .toReversed()
      .every((compound) => {
        above = open.slice(0, above).findLastIndex((one) => fits(compound, one));
        return above >= 0;
      });
  });
  const declared = [
    // The browser's own rule for these is the weakest, so a page's `display: grid` undoes it.
    { property: "display", drawn: !closed, weight: -1 },
    ...matching.flatMap((rule) =>
      rule.declared.map((one) => ({ ...one, weight: one.weight + rule.weight })),
    ),
    ...drawing(attributes.get("style") ?? "").map((one) => ({
      ...one,
      weight: one.weight + 5_000,
    })),
  ];
  return ["display", "visibility"].some(
    (property) =>
      declared
        .filter((one) => one.property === property)
        .toSorted((a, b) => a.weight - b.weight)
        .at(-1)?.drawn === false,
  );
};

/**
 * A page's text at rest, one line per block, and how many sections it has: its headings, or
 * without any, its section elements. What the page hides until a tap is left out, except inside
 * `<details>`; so is text a script draws, which can't be known without a browser.
 */
export const pageText = (html: string): { readonly text: string; readonly sections: number } => {
  const source = html.replace(/\s+/g, " ");
  const tokens = [...source.matchAll(MARKUP)];
  const rules = rulesOf(
    tokens
      .filter(
        ([, drawnNever, attributes = ""]) =>
          drawnNever?.toLowerCase() === "style" &&
          /^(?:all|screen)?$/i.test(attributesOf(attributes).get("media") ?? ""),
      )
      .map(([, , , css]) => css)
      .join("\n"),
  );
  let open: Array<Element> = [];
  let headings = 0;
  let sections = 0;
  let text = "";
  let from = 0;
  const show = (to: number) => {
    if (open.at(-1)?.hidden !== true) text += source.slice(from, to);
  };
  for (const token of tokens) {
    show(token.index);
    from = token.index + token[0].length;
    const [, , , , closing, name, rest = ""] = token;
    if (name === undefined) continue;
    const tag = name.toLowerCase();
    text += JOINS.has(tag) ? "" : SAME_LINE.has(tag) ? " " : "\n";
    if (closing === "/") {
      const at = open.findLastIndex((one) => one.tag === tag);
      if (at >= 0) open = open.slice(0, at);
      continue;
    }
    while (CLOSED_BY[tag]?.has(open.at(-1)?.tag ?? "") === true) open.pop();
    const attributes = attributesOf(rest);
    const named = {
      tag,
      id: attributes.get("id") ?? "",
      classes: (attributes.get("class") ?? "").split(" ").filter((one) => one !== ""),
    };
    const hidden = isHidden(named, attributes, open, rules);
    if (!hidden) {
      if (HEADING.test(tag) || attributes.get("role") === "heading") headings++;
      else if (SECTION.has(tag)) sections++;
    }
    // `<path/>` closes itself in a drawing; `<div/>` doesn't in a page.
    const closesItself = rest.endsWith("/") && open.some((one) => one.tag === "svg");
    if (!VOID.has(tag) && !closesItself) open.push({ ...named, hidden });
  }
  show(source.length);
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
