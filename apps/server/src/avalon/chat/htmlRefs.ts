import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { avalonRefsIn } from "@t3tools/shared/avalonMentions";
import * as Effect from "effect/Effect";

import { namesOnCard, plainRefs, readersOf, refsFor, writeRefs } from "./refNames.ts";

const ATTRIBUTES = String.raw`(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^'">])*`;
const END = String.raw`(?![a-z0-9-])`;
// Each of these holds its own text until its own closing tag, whatever other tag it spells.
const HTML_PART = new RegExp(
  String.raw`(?<unseen><!--[\s\S]*?(?:-->|$)` +
    String.raw`|<(?<raw>script|style|textarea|template)${END}${ATTRIBUTES}(?:>|$)[\s\S]*?(?:</\k<raw>${END}[^>]*(?:>|$)|$))` +
    String.raw`|(?<pre><pre${END}${ATTRIBUTES}(?:>|$)[\s\S]*?(?:</pre${END}[^>]*(?:>|$)|$))` +
    String.raw`|<(?<closes>/?)(?<name>[a-z][a-z0-9-]*|[/!?])${ATTRIBUTES}(?:>|$)|(?<text>[^<]+|<)`,
  "gi",
);
/** Tags that sit inside a line of words, which reads on through them. Any other starts a new one. */
const INLINE = new Set(
  `a abbr b bdi bdo big button cite code data del dfn em font i img ins kbd label mark meter output q
  ruby rb rp rt s samp small span strike strong sub sup time tspan tt u var wbr`.split(/\s+/),
);
const CODE = new Set(["code", "kbd", "samp", "tt", "var"]);
const HEADING = /^(?:h[1-6]|dt|caption|figcaption|legend|summary)$/;
const ENTITY = /^&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/i;
const NAMED: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  ndash: "–",
  mdash: String.fromCharCode(0x2014),
  hellip: "…",
  lpar: "(",
  rpar: ")",
  lsqb: "[",
  rsqb: "]",
  lbrack: "[",
  rbrack: "]",
  colon: ":",
};
const decoded = (entity: RegExpExecArray) => {
  const code = entity[1] ?? (entity[2] === undefined ? undefined : `0x${entity[2]}`);
  if (code === undefined) return NAMED[entity[3]!];
  const point = Number(code);
  // One place in the words for one in the page: what takes two stays as it is written.
  return point > 0 && point < 0xd800 ? String.fromCharCode(point) : undefined;
};
const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** What a page says, as one text, and where in the page each letter of it is. */
const pageWords = (html: string) => {
  let words = "";
  // Where each letter starts and ends in the page; -1 for a break only the reader sees.
  const from: Array<number> = [];
  const to: Array<number> = [];
  const code = new Set<number>();
  const say = (letters: string, start = -1, end = -1) => {
    for (const letter of letters.split("")) {
      words += letter;
      from.push(start);
      to.push(end);
    }
  };
  // One break however many tags make it; a paragraph stands apart from what is beside it.
  const breakLine = (lines: number) => {
    const had = /(?:\n *)*$/u.exec(words.slice(-8))![0].split("\n").length - 1;
    if (had < lines) say("\n".repeat(lines - had));
  };
  // The code element the words are in, until its own closing tag.
  let inside: string | undefined;
  let depth = 0;
  for (const match of html.matchAll(HTML_PART)) {
    const part = match[0];
    const { unseen, pre, closes, name, text } = match.groups!;
    if (unseen !== undefined) continue;
    if (pre !== undefined) breakLine(2);
    else if (name !== undefined) {
      const tag = name.toLowerCase();
      if (inside === undefined && closes === "" && CODE.has(tag)) inside = tag;
      if (tag === inside) depth += closes === "" ? 1 : -1;
      if (depth === 0) inside = undefined;
      if (tag === "td" || tag === "th") say(closes === "" ? "| " : " ");
      else if (!INLINE.has(tag)) {
        breakLine(tag === "p" ? 2 : 1);
        if (HEADING.test(tag) && closes === "") say("# ");
      }
    } else if (text !== undefined)
      for (let at = 0; at < part.length;) {
        const entity = part[at] === "&" ? ENTITY.exec(part.slice(at, at + 12)) : null;
        const letter = entity === null ? undefined : decoded(entity);
        const length = letter === undefined ? 1 : entity![0].length;
        const said = letter ?? part[at]!;
        if (inside !== undefined) code.add(words.length);
        say(/\s/u.test(said) ? " " : said, match.index + at, match.index + at + length);
        at += length;
      }
  }
  return { words, from, to, code };
};

/**
 * A page an agent drew for these people: ids in the words it shows, never in its tags, attributes or
 * scripts. The words are read as the page says them, through the tags inside a line, so a title
 * goes whole; every tag stays where it was.
 */
export const htmlRefs = Effect.fn("AvalonRefNames.htmlRefs")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  html: string,
) {
  const { words, from, to, code } = pageWords(html);
  const tokens = avalonRefsIn(words).filter((one) => !code.has(one.at));
  if (tokens.length === 0) return html;
  const readers = yield* readersOf(orgId, people);
  const { body, names } = writeRefs(words, yield* refsFor(orgId, readers, tokens), {
    owner: readers.viewer._tag === "ownerLevel",
    onPage: true,
    shut: (at) => code.has(at),
  });
  let out = "";
  let read = 0;
  // How far the words written so far have moved the rest.
  let moved = 0;
  for (const one of names) {
    const start = one.at! - moved;
    const end = start + one.said!.length;
    const shown = one.shown ?? one.text;
    moved += shown.length - one.said!.length;
    let written = false;
    for (let at = start; at < end; at += 1) {
      if (from[at] === -1) continue;
      out += html.slice(read, from[at]);
      if (!written) out += escapeHtml(shown);
      written = true;
      read = to[at]!;
    }
  }
  return body === words ? html : out + html.slice(read);
});

/** A page as it is stored: written for the people of its chat now, with what it names kept. */
export const pageFor = Effect.fn("AvalonRefNames.pageFor")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<AvalonPersonId>,
  page: { readonly title: string; readonly html: string },
) {
  const { words, code } = pageWords(page.html);
  const tokens = [
    ...avalonRefsIn(page.title),
    ...avalonRefsIn(words).filter((one) => !code.has(one.at)),
  ];
  if (tokens.length === 0) return { ...page, names: [] };
  const [title] = yield* plainRefs(orgId, people, [page.title]);
  return {
    title: title!,
    html: yield* htmlRefs(orgId, people, page.html),
    names: yield* namesOnCard(
      orgId,
      tokens,
      yield* refsFor(orgId, yield* readersOf(orgId, people), tokens),
    ),
  };
});
