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
/** Blocks a paragraph can't hold, so each ends an open one: `<p>one<div>two</div>`. */
const ENDS_PARAGRAPH =
  "p div ul ol dl table h1 h2 h3 h4 h5 h6 section article header footer nav aside blockquote pre hr form figure main details address fieldset";
/** The open elements each tag closes when it starts, as the second `<p>` in `<p>one<p>two` does. */
const CLOSED_BY: Readonly<Record<string, ReadonlySet<string>>> = {
  ...Object.fromEntries(ENDS_PARAGRAPH.split(" ").map((tag) => [tag, names("p")])),
  dd: names("dd dt"),
  dt: names("dd dt"),
  li: names("li"),
  option: names("option"),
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
  ...Object.entries({ amp: "&", AMP: "&", gt: ">", lt: "<", quot: '"', shy: "" }),
]);
/** HTML 4's other names, and the punctuation HTML 5 adds that a page is likely to use. */
const SYMBOLS =
  "apos ' lsquo ‘ rsquo ’ sbquo ‚ ldquo “ rdquo ” bdquo „ lsaquo ‹ rsaquo › ndash – mdash — hellip … bull • dagger † Dagger ‡ permil ‰ prime ′ Prime ″ oline ‾ frasl ⁄ euro € trade ™ " +
  "Alpha Α Beta Β Gamma Γ Delta Δ Epsilon Ε Zeta Ζ Eta Η Theta Θ Iota Ι Kappa Κ Lambda Λ Mu Μ Nu Ν Xi Ξ Omicron Ο Pi Π Rho Ρ Sigma Σ Tau Τ Upsilon Υ Phi Φ Chi Χ Psi Ψ Omega Ω " +
  "alpha α beta β gamma γ delta δ epsilon ε zeta ζ eta η theta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ omicron ο pi π rho ρ sigmaf ς sigma σ tau τ upsilon υ phi φ chi χ psi ψ omega ω thetasym ϑ upsih ϒ piv ϖ " +
  "OElig Œ oelig œ Scaron Š scaron š Yuml Ÿ fnof ƒ circ ˆ tilde ˜ weierp ℘ image ℑ real ℜ alefsym ℵ " +
  "larr ← uarr ↑ rarr → darr ↓ harr ↔ crarr ↵ lArr ⇐ uArr ⇑ rArr ⇒ dArr ⇓ hArr ⇔ " +
  "forall ∀ part ∂ exist ∃ empty ∅ nabla ∇ isin ∈ notin ∉ ni ∋ prod ∏ sum ∑ minus − lowast ∗ radic √ prop ∝ infin ∞ ang ∠ and ∧ or ∨ cap ∩ cup ∪ int ∫ there4 ∴ sim ∼ cong ≅ asymp ≈ ne ≠ equiv ≡ le ≤ ge ≥ sub ⊂ sup ⊃ nsub ⊄ sube ⊆ supe ⊇ oplus ⊕ otimes ⊗ perp ⊥ sdot ⋅ lceil ⌈ rceil ⌉ lfloor ⌊ rfloor ⌋ lang ⟨ rang ⟩ loz ◊ spades ♠ clubs ♣ hearts ♥ diams ♦ " +
  "check ✓ cross ✗ star ☆ starf ★ excl ! num # dollar $ percnt % lpar ( rpar ) ast * plus + comma , period . sol / colon : semi ; equals = quest ? commat @ lsqb [ bsol \\ rsqb ] lowbar _ lcub { verbar | rcub }";
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ...OLD_ENTITIES,
  ...[...SYMBOLS.matchAll(/(\w+) (\S)/g)].map(([, name, symbol]) => [name!, symbol!] as const),
  ..."ensp emsp emsp13 emsp14 numsp puncsp thinsp hairsp NewLine Tab"
    .split(" ")
    .map((name) => [name, " "] as const),
  // Marks with no width: they join the letters beside them.
  ...["zwnj", "zwj", "lrm", "rlm"].map((name) => [name, ""] as const),
]);
/** As a browser reads them. A name nothing defines, as in `AT&T;`, stays the text it is. */
const decoded = (text: string) =>
  text.replace(
    /&(?:#(\d{1,7});?|#x([\da-f]{1,6});?|([a-z][a-z\d]*)(;?))/gi,
    (whole, dec, hex, name, end) => {
      if (name !== undefined) return (end === "" ? OLD_ENTITIES : ENTITIES).get(name) ?? whole;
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
  [...css.matchAll(/(?:^|;)\s*(display|visibility)\s*:\s*([a-z-]+)\s*(!\s*important)?/gi)]
    // These take the parent's visibility, which an element has anyway.
    .filter(([, , value]) => !/^(?:inherit|unset|revert|revert-layer)$/i.test(value!))
    .map(([, property, value, important]) => ({
      property: property!.toLowerCase(),
      drawn: !/^(?:none|hidden|collapse)$/i.test(value!),
      weight: important === undefined ? 0 : 10_000,
    }));

interface Element {
  readonly tag: string;
  readonly id: string;
  readonly classes: ReadonlyArray<string>;
  /** In a `display: none` element: nothing inside can be drawn. */
  readonly removed: boolean;
  /** `visibility: hidden`, its own or inherited: an element inside can turn it back on. */
  readonly invisible: boolean;
}
type Named = Pick<Element, "tag" | "id" | "classes">;
const isHidden = (element: Element | undefined) =>
  element !== undefined && (element.removed || element.invisible);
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
      // Compounds with the combinator ahead of each: ".tabs > .more" is .tabs, then ">", .more.
      const [first = "", ...rest] = selector.trim().split(/\s*(>)\s*|\s+/);
      const steps = [{ child: false, compound: first }];
      for (let at = 0; at < rest.length; at += 2)
        steps.push({ child: rest[at] === ">", compound: rest[at + 1] ?? "" });
      const compounds = steps.map((step) => step.compound);
      if (!compounds.every((one) => /^(?=.)(?:\*|[a-z][\w-]*)?(?:[.#][\w-]+)*$/i.test(one)))
        return [];
      const count = (mark: string) => selector.split(mark).length - 1;
      const weight =
        count("#") * 100 + count(".") * 10 + compounds.filter((one) => /^[a-z]/i.test(one)).length;
      return [{ steps, weight, declared }];
    });
  });

type Steps = ReturnType<typeof rulesOf>[number]["steps"];
/** Whether the last step fits the element and the rest fit its ancestors, the nearest last. */
const selects = (steps: Steps, element: Named, above: ReadonlyArray<Named>): boolean => {
  const { child, compound } = steps.at(-1)!;
  if (!fits(compound, element)) return false;
  const rest = steps.slice(0, -1);
  if (rest.length === 0) return true;
  return above.some(
    (one, at) => (!child || at === above.length - 1) && selects(rest, one, above.slice(0, at)),
  );
};

const opened = (
  named: Named,
  attributes: ReadonlyMap<string, string>,
  open: ReadonlyArray<Element>,
  rules: ReturnType<typeof rulesOf>,
): Element => {
  const closed = attributes.has("hidden") || (named.tag === "dialog" && !attributes.has("open"));
  const declared = [
    // The browser's own rule for these is the weakest, so a page's `display: grid` undoes it.
    { property: "display", drawn: !closed, weight: -1 },
    ...rules
      .filter(({ steps }) => selects(steps, named, open))
      .flatMap((rule) =>
        rule.declared.map((one) => ({ ...one, weight: one.weight + rule.weight })),
      ),
    ...drawing(attributes.get("style") ?? "").map((one) => ({
      ...one,
      weight: one.weight + 5_000,
    })),
  ];
  const drawn = (property: string) =>
    declared
      .filter((one) => one.property === property)
      .toSorted((a, b) => a.weight - b.weight)
      .at(-1)?.drawn;
  const parent = open.at(-1);
  const visible = drawn("visibility");
  return {
    ...named,
    removed: parent?.removed === true || drawn("display") === false,
    invisible: visible === undefined ? parent?.invisible === true : !visible,
  };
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
    if (!isHidden(open.at(-1))) text += source.slice(from, to);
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
    const element = opened(named, attributes, open, rules);
    if (!isHidden(element)) {
      if (HEADING.test(tag) || attributes.get("role") === "heading") headings++;
      else if (SECTION.has(tag)) sections++;
    }
    // `<path/>` closes itself in a drawing; `<div/>` doesn't in a page.
    const closesItself = rest.endsWith("/") && open.some((one) => one.tag === "svg");
    if (!VOID.has(tag) && !closesItself) open.push(element);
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
