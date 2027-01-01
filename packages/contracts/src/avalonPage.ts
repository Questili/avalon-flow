import { scanAvalonMessageFences } from "./avalonDocFences.ts";
import { AVALON_FIGURE_SCHEME } from "./avalonEmbed.ts";

const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d+[.)])\s+\S/;
const QUOTE_LINE = /^\s{0,3}>/;
const TABLE_CELL_3 = /^:?-{3,}:?$/;
const TABLE_CELL_2 = /^:?-{2,}:?$/;

function isTableRule(line: string, minDashes: 2 | 3, minCols: number): boolean {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells = trimmed.split("|");
  if (cells.length < minCols) return false;
  const pattern = minDashes === 3 ? TABLE_CELL_3 : TABLE_CELL_2;
  return cells.every((cell) => pattern.test(cell.trim()));
}

const isStructuredTableRule = (line: string) => isTableRule(line, 3, 2);

function trimLeadingBlankLines(body: string): string {
  const lines = body.split("\n");
  let start = 0;
  while (start < lines.length && lines[start]!.trim() === "") start += 1;
  return lines.slice(start).join("\n").trimEnd();
}

function splitParagraphs(text: string): Array<string> {
  const parts: Array<string> = [];
  let current: Array<string> = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "") {
      if (current.length > 0) {
        parts.push(current.join("\n").trim());
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) parts.push(current.join("\n").trim());
  return parts.filter((part) => part !== "");
}

/** A line that is all bold, `**Money**` or `__Money__:`, as agents write a heading. */
function isBoldLine(line: string): boolean {
  const text = line.trim();
  const words = text.endsWith(":") ? text.slice(0, -1).trimEnd() : text;
  return words.length > 4 && /^(?:\*\*|__)/.test(words) && /(?:\*\*|__)$/.test(words);
}

/**
 * Whether the text is more than plain sentences: a figure, a heading, a table, four or more list
 * items, or several long paragraphs. A list or a push then shows its first line, not all of it.
 */
export function avalonIsStructured(body: string): boolean {
  if (scanAvalonMessageFences(body).found.length > 0) return true;
  let fenced = false;
  let items = 0;
  let paragraphs = 0;
  let blank = true;
  for (const line of body.split("\n")) {
    if (FENCE.test(line)) fenced = !fenced;
    if (fenced) continue;
    if (isStructuredTableRule(line) || HEADING.test(line)) return true;
    if (LIST_ITEM.test(line)) items += 1;
    const empty = line.trim() === "";
    if (!empty && blank) paragraphs += 1;
    blank = empty;
  }
  return items >= 4 || (body.length > 600 && paragraphs >= 3);
}

/** A finished reply's plain paragraphs, or its whole text when it is laid out in any other way. */
export function avalonReplyBubbles(body: string): ReadonlyArray<string> {
  const text = body.trim();
  if (text === "") return [];
  if (
    body
      .split("\n")
      .some((line) => (line.startsWith("\t") || line.startsWith("    ")) && line.trim() !== "")
  )
    return [trimLeadingBlankLines(body)];
  if (scanAvalonMessageFences(text).found.length > 0 || text.includes(AVALON_FIGURE_SCHEME))
    return [text];
  for (const line of text.split("\n")) {
    if (
      FENCE.test(line) ||
      isStructuredTableRule(line) ||
      LIST_ITEM.test(line) ||
      QUOTE_LINE.test(line) ||
      line.startsWith("Subject:") ||
      HEADING.test(line) ||
      isBoldLine(line)
    )
      return [text];
  }
  const parts = splitParagraphs(text);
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

/** Whether a list shows a message by `avalonPageGist`: an agent's, when it is structured. */
export function avalonShowsGist(message: {
  readonly author: { readonly _tag: string };
  readonly status: string;
  readonly body: string;
  readonly embeds?: ReadonlyArray<unknown> | undefined;
}): boolean {
  if (message.status === "deleted" || message.author._tag === "human") return false;
  return (message.embeds?.length ?? 0) > 0 || avalonIsStructured(message.body);
}

/**
 * The one line a list or a push shows for a structured message: its first line of words under any
 * heading, else its first heading, else its figure's title. Still markdown; callers make it plain.
 */
export function avalonPageGist(body: string): string {
  const plain = avalonPlainBody(body);
  if (plain.trim() === "") return scanAvalonMessageFences(body).found[0]?.block.info ?? "";
  const lines = plain
    .split("\n")
    .map((line) => line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, ""))
    .filter((line) => line !== "" && !FENCE.test(line) && !line.startsWith("|"));
  return lines.find((line) => !HEADING.test(line)) ?? lines[0]?.replace(/^#{1,6}\s+/, "") ?? "";
}

/** Simple links and images: don't scan past a new label, or split a URL like Pune_(city). */
export const AVALON_MARKDOWN_LINK = /!?\[([^[\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)/g;

const THREAD_LINK = /(?<!!)\[([^[\]]*)\]\(\s*<?t3-thread:[^()]*\)/gi;
const BARE_THREAD_LINK = /<?t3-thread:[^\s<>()]*[^\s<>().,;:!?'"]>?/gi;

function isHorizontalSpace(char: string): boolean {
  return char !== "\n" && /\s/.test(char);
}

function stripBareThreadLinks(text: string): string {
  if (!/t3-thread:/i.test(text)) return text;
  let out = "";
  let cursor = 0;
  for (const match of text.matchAll(BARE_THREAD_LINK)) {
    let start = match.index ?? 0;
    while (start > cursor && isHorizontalSpace(text[start - 1]!)) start -= 1;
    out += text.slice(cursor, start);
    cursor = (match.index ?? 0) + match[0].length;
  }
  return out + text.slice(cursor);
}

/** Avalon has no thread screen, so a link to a T3 thread reads as its words and a bare one goes. */
export const avalonThreadLinksAsWords = (body: string) =>
  stripBareThreadLinks(body.replace(THREAD_LINK, "$1"));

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

export const avalonIsMarkdownTableRule = (line: string) => isTableRule(line, 2, 1);

/** A markdown table's lines as plain words: the rule line gone, a row's cells joined by commas. */
export function avalonPlainTables(markdown: string): string {
  return markdown
    .split("\n")
    .filter((line) => !avalonIsMarkdownTableRule(line))
    .map((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length >= 2
        ? trimmed
            .slice(1, -1)
            .split("|")
            .map((cell) => cell.trim())
            .filter((cell) => cell !== "")
            .join(", ")
        : line;
    })
    .join("\n");
}

/**
 * A Markdown line's mark, which plain text goes without. A "-", "+" or ">" before an amount stays:
 * "- ₹4,000" may be a minus, and nobody may read it as ₹4,000.
 */
export const AVALON_LINE_MARK =
  /^\s{0,3}(?:(?:#{1,6}|\*|\d+\.)\s+|[->+]\s+(?!\s|(?:\p{L}{1,3}\.?\s?|\p{Sc}\s?)?\d))/gmu;

/** Message markdown as one plain line. */
export function avalonPreviewText(body: string): string {
  return avalonPlainTables(avalonThreadLinksAsWords(body))
    .replace(AVALON_MARKDOWN_LINK, "$1")
    .replace(AVALON_LINE_MARK, "")
    .replace(/```[^\s`]*/g, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, "$1$2")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}
