import { scanAvalonMessageFences } from "./avalonDocFences.ts";
import { AVALON_FIGURE_SCHEME } from "./avalonEmbed.ts";

/**
 * How an agent's message is laid out, read from its own text so web, phone, the chat list and
 * pushes agree: a short reply stays a bubble; one with headings, a table or a run of items reads
 * as a page, cut into sections at its headings.
 */

export interface AvalonPageSection {
  /** The heading as written, without its markers; null for the text before the first one. */
  readonly title: string | null;
  readonly markdown: string;
}

export type AvalonPageShape = "bubble" | "page";

// The names a brief's sections go by; a bare "Money:" line counts as a heading only for these.
const SECTION_NAMES =
  /^(needs you|needs your attention|for you|money|cash|work|tasks|clients|people|team|coming up|this week|next week|today|later|decisions?|risks?|done|wins|notes?)$/i;
const FENCE = /^\s{0,3}(```|~~~)/;
const ATX_OPEN = /^\s{0,3}#{1,6}\s+/;
const BOLD_OPEN = /^\s{0,3}(?:\*\*|__)/;
const ONE_LINE = /^.+$/;
const LABEL_LINE = /^\s{0,3}([A-Za-z][A-Za-z ]{1,30}):\s*$/;
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+\S/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const QUOTE_LINE = /^\s{0,3}>/;
const EXPLICIT_GREETING_LEAD =
  /^(?:good[ \t]+(?:morning|afternoon|evening)|hi|hello|hey)(?![\p{L}\p{N}])/iu;
const BARE_TIME_GREETING_LEAD = /^(?:morning|afternoon|evening)(?![\p{L}\p{N}])/iu;
const GREETING_ADDRESSEE =
  /^(?:(?:there|everyone|everybody|all|team|folks)(?![\p{L}\p{N}])|[\p{Lu}][\p{L}'’-]{0,24}(?:[ \t]+[\p{Lu}][\p{L}'’-]{0,24})?(?![\p{L}\p{N}]))/u;
const GREETING_GROUP_WORD = /^(?:there|everyone|everybody|all|team|folks)(?![\p{L}\p{N}])/iu;

// Both titles are read from the line's end by hand. As one pattern each (`\s+(.+?)\s*#*\s*$`),
// a heading followed by a few thousand spaces took seconds, on the server and in every client.

/** The words of `## Money ##`. */
function atxTitle(line: string): string | undefined {
  const open = ATX_OPEN.exec(line);
  if (open === null) return undefined;
  const rest = line.slice(open[0].length);
  let end = rest.trimEnd().length;
  while (end > 0 && rest[end - 1] === "#") end -= 1;
  const title = rest.slice(0, end).trimEnd() || rest.slice(0, 1);
  return ONE_LINE.test(title) ? title : undefined;
}

/** The words of a line that is all bold: `**Money**` or `__Money__:`. */
function boldTitle(line: string): string | undefined {
  const open = BOLD_OPEN.exec(line);
  if (open === null) return undefined;
  let rest = line.slice(open[0].length).trimEnd();
  if (rest.endsWith(":")) rest = rest.slice(0, -1).trimEnd();
  if (!rest.endsWith("**") && !rest.endsWith("__")) return undefined;
  const title = rest.slice(0, -2);
  return ONE_LINE.test(title) ? title : undefined;
}

/** The heading a line is, or null: `## Money`, a line that is all bold, or `Money:` for a known name. */
function headingMatch(line: string): {
  readonly title: string;
  readonly kind: "atx" | "bold" | "label";
} | null {
  const atx = atxTitle(line);
  if (atx !== undefined) {
    const title = atx.replace(/\*\*|__/g, "").trim();
    return title === "" ? null : { title, kind: "atx" };
  }
  const bold = boldTitle(line)?.trim();
  if (bold !== undefined && bold.length <= 60 && !bold.includes("**"))
    return { title: bold, kind: "bold" };
  const label = LABEL_LINE.exec(line)?.[1]?.trim();
  return label !== undefined && SECTION_NAMES.test(label) ? { title: label, kind: "label" } : null;
}

function headingOf(line: string): string | null {
  return headingMatch(line)?.title ?? null;
}

/** A standalone bold line is only a heading when body content follows it before the next heading. */
function boldHasBody(rows: ReadonlyArray<string>, at: number): boolean {
  for (let index = at + 1; index < rows.length; index += 1) {
    const line = rows[index]!;
    if (FENCE.test(line)) return true;
    if (line.trim() === "") continue;
    return headingMatch(line) === null;
  }
  return false;
}

/** The text split at its headings; text in a code block is never a heading. */
export function avalonPageSections(body: string): ReadonlyArray<AvalonPageSection> {
  const rows = body.split("\n");
  const sections: Array<{ title: string | null; lines: Array<string> }> = [
    { title: null, lines: [] },
  ];
  let fenced = false;
  for (const [index, line] of rows.entries()) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : headingMatch(line);
    // A standalone bold line with no following body stays body text of its enclosing section.
    const isHeading = match !== null && (match.kind !== "bold" || boldHasBody(rows, index));
    if (!isHeading) sections[sections.length - 1]!.lines.push(line);
    else sections.push({ title: match.title, lines: [] });
  }
  return (
    sections
      .map((section) => ({ title: section.title, markdown: section.lines.join("\n").trim() }))
      // A heading with nothing under it is left out, as an empty section of a brief is.
      .filter((section) => section.markdown !== "")
  );
}

/**
 * A page when the text has a heading (or two section labels such as "Money:"), a table, four or
 * more items in lists, or is long and in several paragraphs; anything else is a bubble.
 */
export function avalonPageShape(body: string): AvalonPageShape {
  if (scanAvalonMessageFences(body).found.length > 0) return "page";
  const rows = body.split("\n");
  let fenced = false;
  let items = 0;
  let paragraphs = 0;
  let blank = true;
  let labels = 0;
  for (const [index, line] of rows.entries()) {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (TABLE_RULE.test(line)) return "page";
    const heading = headingMatch(line);
    if (heading !== null) {
      // One "Today:" in a short reply is a label; a written heading, or two labels, make sections.
      if (heading.kind === "label") labels += 1;
      else if (heading.kind === "atx" || boldHasBody(rows, index)) return "page";
      if (labels >= 2) return "page";
    }
    if (LIST_ITEM.test(line)) items += 1;
    const empty = line.trim() === "";
    if (!empty && blank) paragraphs += 1;
    blank = empty;
  }
  if (items >= 4) return "page";
  return body.length > 600 && paragraphs >= 3 ? "page" : "bubble";
}

/** A finished reply's plain paragraphs, or its whole text when it reads as a page. */
export function avalonReplyBubbles(body: string): ReadonlyArray<string> {
  const text = body.trim();
  if (text === "") return [];
  if (/^(?:\t| {4})[ \t]*\S/m.test(body)) return [body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd()];
  if (scanAvalonMessageFences(text).found.length > 0 || text.includes(AVALON_FIGURE_SCHEME))
    return [text];
  for (const line of text.split("\n")) {
    if (
      FENCE.test(line) ||
      TABLE_RULE.test(line) ||
      LIST_ITEM.test(line) ||
      QUOTE_LINE.test(line) ||
      line.startsWith("Subject:") ||
      headingOf(line) !== null
    )
      return [text];
  }
  const parts = text
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
  if (parts.some((part) => /^[^\n]{1,39},$/.test(part))) return [text];
  // A lead-in ("Broken, worst first:") stays in the bubble of the paragraph it introduces.
  const bubbles: Array<string> = [];
  for (const part of parts) {
    const last = bubbles.at(-1);
    if (last?.endsWith(":")) bubbles[bubbles.length - 1] = `${last}\n\n${part}`;
    else bubbles.push(part);
  }
  return bubbles.length >= 2 ? bubbles : [text];
}

/**
 * Whether the text is cut into titled sections: a written heading, or two section labels. One
 * "Today:" line is a label, as `avalonPageShape` reads it, not a section.
 */
function avalonHasSections(body: string): boolean {
  const rows = body.split("\n");
  let fenced = false;
  let labels = 0;
  for (const [index, line] of rows.entries()) {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced) continue;
    const heading = headingMatch(line);
    if (heading === null) continue;
    if (heading.kind === "atx" || (heading.kind === "bold" && boldHasBody(rows, index)))
      return true;
    if (heading.kind === "label") labels += 1;
    if (labels >= 2) return true;
  }
  return false;
}

/** Where Avalon Flow's own lines go in a brief, by the names an agent may give that section. */
export const AVALON_SPACES_SECTION = {
  title: "From your Spaces",
  match: /^(from your spaces|figures)$/i,
} as const;

/**
 * `body` with `lines` as items at the end of its section named by `section.match`, else as a new
 * `## <title>` section after its Needs you, else before its first section: Avalon's own lines in a
 * page an agent wrote, wherever it put that section.
 */
export function avalonPageWithLines(
  body: string,
  section: { readonly title: string; readonly match: RegExp },
  lines: ReadonlyArray<string>,
): string {
  if (lines.length === 0) return body;
  const items = lines.map((line) => `- ${line}`).join("\n");
  const rows = body.split("\n");
  const headings: Array<{ readonly index: number; readonly title: string }> = [];
  let fenced = false;
  for (const [index, line] of rows.entries()) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : headingMatch(line);
    if (match !== null && (match.kind !== "bold" || boldHasBody(rows, index)))
      headings.push({ index, title: match.title });
  }
  const endOf = (at: number) => {
    let end = headings[at + 1]?.index ?? rows.length;
    while (end > headings[at]!.index + 1 && rows[end - 1]!.trim() === "") end -= 1;
    return end;
  };
  const own = headings.findIndex(({ title }) => section.match.test(title.trim()));
  if (own >= 0) {
    const end = endOf(own);
    return [...rows.slice(0, end), items, ...rows.slice(end)].join("\n");
  }
  const needs = headings.findIndex(({ title }) =>
    /^(needs you|needs your attention|for you)$/i.test(title.trim()),
  );
  const added = `## ${section.title}\n\n${items}`;
  if (needs >= 0) {
    const end = endOf(needs);
    return [...rows.slice(0, end), "", added, ...rows.slice(end)].join("\n");
  }
  const first = headings[0]?.index ?? rows.length;
  return [...rows.slice(0, first), added, "", ...rows.slice(first)].join("\n").trim();
}

/** Text a brief's page can be as written: titled sections, not one label over a line. */
export const avalonIsPage = (body: string) =>
  avalonHasSections(body) && avalonPageSections(body).some(({ title }) => title !== null);

const LABEL_WORDS = /^\p{L}[\p{L}\p{N} '’&/+()-]*$/u;
const INLINE_LABEL = /^(\p{L}[\p{L} ]{0,23}):\s+(\S.*)$/u;

/**
 * The server's repair for a check-in written without headings: `body` unchanged when it is a page,
 * else its label lines ("Slipped" over its text, or a "Money: …" opening each block) as `## `
 * headings when there are enough (one for a seeded brief, two otherwise), else under `## Today`,
 * or unchanged when `underToday` is false. Clients never call this: it decides what is stored.
 */
export function avalonAsPage(body: string, underToday = true): string {
  if (avalonIsPage(body)) return body;
  const rows = body.split("\n");
  let fenced = false;
  const found = rows.map((line, index) => {
    if (FENCE.test(line)) fenced = !fenced;
    if (
      fenced ||
      (index > 0 && rows[index - 1]!.trim() !== "") ||
      /^(?:\t| {4})/.test(line) ||
      avalonIsGreeting(line)
    )
      return undefined;
    const next = rows[index + 1]?.trim() ?? "";
    const label = line.trim().replace(/:$/, "").trim();
    if (
      next !== "" &&
      !QUOTE_LINE.test(next) &&
      label.length <= 40 &&
      label.split(/\s+/).length <= 5 &&
      LABEL_WORDS.test(label) &&
      !/\bwrote$/i.test(label)
    )
      return { label, rest: undefined };
    const inline = INLINE_LABEL.exec(line.trim());
    return inline !== null && inline[1]!.trim().split(/\s+/).length <= 3
      ? { label: inline[1]!.trim(), rest: inline[2]! }
      : undefined;
  });
  // One "Note: …" opening a reply is how a sentence starts, not a section.
  const inlines = found.filter((one) => one?.rest !== undefined).length;
  const used = found.map((one) => (one?.rest !== undefined && inlines < 2 ? undefined : one));
  const page = rows
    .flatMap((line, index) => {
      const one = used[index];
      if (one === undefined) return [line];
      return one.rest === undefined ? [`## ${one.label}`] : [`## ${one.label}`, one.rest];
    })
    .join("\n");
  const labels = used.filter((one) => one !== undefined).length;
  if (labels >= (underToday ? 1 : 2) && avalonIsPage(page)) return page;
  return underToday && body !== "" ? `## Today\n\n${body}` : body;
}

/** How a message is drawn: a person's words and anything deleted are bubbles. */
export function avalonMessageShape(message: {
  readonly author: { readonly _tag: string };
  readonly status: string;
  readonly body: string;
  readonly form?: string | null | undefined;
  readonly embeds?: ReadonlyArray<unknown> | undefined;
}): AvalonPageShape {
  if (message.status === "deleted" || message.author._tag === "human") return "bubble";
  if ((message.embeds?.length ?? 0) > 0 || avalonIsBrief(message.body, message.form)) return "page";
  return avalonPageShape(message.body);
}

/** A brief reads under a greeting only with sections; a check-in that came back as one line doesn't. */
export const avalonIsBrief = (body: string, form: string | null | undefined) =>
  form === "brief" && avalonPageSections(body).some(({ title }) => title !== null);

/** "Good morning", "Good afternoon" or "Good evening" for an hour of the reader's day. */
export const avalonGreeting = (hour: number) =>
  hour < 5
    ? "Good evening"
    : hour < 12
      ? "Good morning"
      : hour < 17
        ? "Good afternoon"
        : "Good evening";

/**
 * Strips a pure greeting from the start of a brief's opening line, leaving any following sentence
 * intact. Substantive openers like "Morning shipment cancelled." are returned unchanged.
 */
export function avalonStripGreeting(line: string): string {
  const trimmed = line.trim();
  if (trimmed === "") return line;
  const explicit = EXPLICIT_GREETING_LEAD.exec(trimmed);
  const bare = explicit === null ? BARE_TIME_GREETING_LEAD.exec(trimmed) : null;
  const lead = explicit ?? bare;
  if (lead === null) return line;
  let rest = trimmed.slice(lead[0].length);
  const comma = /^,[ \t]*/.exec(rest);
  const space = comma === null && explicit !== null ? /^[ \t]+/.exec(rest) : null;
  const sep = comma ?? space;
  if (sep !== null) {
    const afterSep = rest.slice(sep[0].length);
    const addressee = GREETING_GROUP_WORD.exec(afterSep) ?? GREETING_ADDRESSEE.exec(afterSep);
    if (addressee !== null) rest = afterSep.slice(addressee[0].length);
    else if (space !== null) return line;
  }
  if (/^[,!.]*$/.test(rest)) return "";
  if (rest[0] !== "." && rest[0] !== "!") return line;
  let afterPunct = 1;
  while (rest[afterPunct] === " " || rest[afterPunct] === "\t") afterPunct++;
  if (afterPunct === 1) return line;
  const afterSentence = rest.slice(afterPunct).trim();
  return afterSentence === "" ? line : afterSentence;
}

/** A brief's opening line when it is only a greeting, which the layout already says. */
export const avalonIsGreeting = (line: string) =>
  line.trim() !== "" && avalonStripGreeting(line) === "";

const firstLine = (markdown: string) =>
  markdown
    .split("\n")
    .map((line) => line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, ""))
    .filter((line) => line !== "" && !FENCE.test(line) && !/^\|/.test(line))
    .map((line) => avalonStripGreeting(line))
    .find((line) => line !== "");

/**
 * The one line a list or a push shows for a page: the first thing under "Needs you" when there is
 * one, else the first line that says something. Still markdown; callers make it plain.
 */
export function avalonPageGist(body: string): string {
  const plain = avalonPlainBody(body);
  if (plain.trim() === "") return scanAvalonMessageFences(body).found[0]?.block.info ?? "";
  body = plain;
  const sections = avalonPageSections(body);
  const needs = sections.find(
    (section) =>
      section.title !== null && /^(needs you|needs your attention|for you)$/i.test(section.title),
  );
  for (const section of needs === undefined ? sections : [needs, ...sections]) {
    const line = firstLine(section.markdown);
    if (line !== undefined) return line;
  }
  return firstLine(body) ?? "";
}

const THREAD_LINK = /(?<!!)\[([^\]]*)\]\(\s*<?t3-thread:[^)]*\)/gi;
const BARE_THREAD_LINK = /[^\S\n]*<?t3-thread:[^\s<>()]*[^\s<>().,;:!?'"]>?/gi;

/** Avalon has no thread screen, so a link to a T3 thread reads as its words and a bare one goes. */
export const avalonThreadLinksAsWords = (body: string) =>
  body.replace(THREAD_LINK, "$1").replace(BARE_THREAD_LINK, "");

/**
 * Words a person or agent wrote, inside a line Avalon itself writes: one line of visible characters
 * (at most 500) in a code span, so they parse as no markup or link and read as quoted, not Avalon's.
 */
export function avalonCodeSpan(value: string): string {
  const content = Array.from(value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, " "))
    .slice(0, 500)
    .join("");
  const longestRun = Math.max(
    0,
    ...Array.from(content.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(longestRun + 1);
  return `${fence} ${content} ${fence}`;
}

/** Each code span `avalonCodeSpan` writes, as its words. */
export const AVALON_CODE_SPAN = /(?<!`)(`+) ([\s\S]*?) \1(?!`)/g;

/** An Avalon line as people read it: its code spans as their plain words. */
export const avalonShownText = (text: string) => text.replace(AVALON_CODE_SPAN, "$2");

export function avalonPlainBody(body: string): string {
  const { lines, found } = scanAvalonMessageFences(body);
  if (found.length === 0) return body;
  let at = 0;
  const text = found.flatMap(({ from, to }) => {
    const part = lines.slice(at, from);
    at = to + 1;
    return part;
  });
  return [...text, ...lines.slice(at)].join("\n").trim();
}

const PLAIN_TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

export const avalonIsMarkdownTableRule = (line: string) => PLAIN_TABLE_RULE.test(line);

/** A markdown table's lines as plain words: the rule line gone, a row's cells joined by commas. */
export function avalonPlainTables(markdown: string): string {
  return markdown
    .split("\n")
    .filter((line) => !avalonIsMarkdownTableRule(line))
    .map((line) =>
      /^\s*\|.*\|\s*$/.test(line)
        ? line
            .trim()
            .slice(1, -1)
            .split("|")
            .map((cell) => cell.trim())
            .filter((cell) => cell !== "")
            .join(", ")
        : line,
    )
    .join("\n");
}

/** Message markdown as one plain line. */
export function avalonPreviewText(body: string): string {
  return avalonPlainTables(avalonThreadLinksAsWords(body))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/```[^\s`]*/g, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}
