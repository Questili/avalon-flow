import { avalonPageSections } from "@t3tools/contracts";

/** The last index in sorted `values` whose value passes `before`, or -1. */
const lastWhere = (values: ReadonlyArray<number>, before: (value: number) => boolean) => {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (before(values[mid]!)) low = mid + 1;
    else high = mid;
  }
  return low - 1;
};

/** Spans a split must not fall inside, sorted: fenced code (to its close, or the end) and links. */
const keptWhole = (text: string) => {
  const spans: Array<readonly [number, number]> = [];
  let offset = 0;
  let open: number | undefined;
  for (const line of text.split("\n")) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      if (open === undefined) open = offset;
      else {
        spans.push([open, offset + line.length]);
        open = undefined;
      }
    }
    offset += line.length + 1;
  }
  if (open !== undefined) spans.push([open, text.length]);
  for (const link of text.matchAll(/!?\[[^\]\n]*\]\([^)\n]*\)|<[a-z][a-z0-9+.-]*:[^\s<>]*>/gi))
    spans.push([link.index, link.index + link[0].length]);
  return spans.toSorted((a, b) => a[0] - b[0]);
};

/**
 * Where a part may end, best first: before a heading, after a blank line, after a line, after a
 * sentence, after a space. Never inside a code block, a link or a word.
 */
const boundaries = (text: string) => {
  const spans = keptWhole(text);
  const starts = spans.map(([from]) => from);
  let reach = 0;
  const reaches = spans.map(([, to]) => (reach = Math.max(reach, to)));
  // Inside when a span starting before `at` runs past it.
  const free = (at: number) => {
    const last = lastWhere(starts, (from) => from < at);
    return last < 0 || reaches[last]! < at;
  };
  const headings: Array<number> = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    if (offset > 0 && avalonPageSections(`${line}\n.\n`).some(({ title }) => title !== null))
      headings.push(offset);
    offset += line.length + 1;
  }
  const after = (pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m.index + m[0].length);
  return [
    headings,
    after(/\n[^\S\n]*\n+/g),
    after(/\n+/g),
    after(/[.!?]["')\]]*[^\S\n]+/g),
    after(/[^\S\n]+/g),
  ].map((ends) => ends.filter((at) => at < text.length && free(at)));
};

/**
 * A reply cut into messages of at most `max` characters, at the best boundary in reach. A code
 * block, link or word longer than that stays whole in one longer message.
 */
export const fitParts = (text: string, max: number) => {
  if (text.length <= max) return [text];
  const kinds = boundaries(text);
  const parts: Array<string> = [];
  for (let start = 0; start < text.length;) {
    let end = text.length;
    const reach = start + max;
    if (reach < text.length) {
      const best = kinds
        .map((ends) => ends[lastWhere(ends, (at) => at <= reach)])
        .find((at) => at !== undefined && at > start && text.slice(start, at).trim() !== "");
      end =
        best ??
        Math.min(
          text.length,
          ...kinds.map((ends) => ends[lastWhere(ends, (at) => at <= reach) + 1] ?? text.length),
        );
    }
    const part = text.slice(start, end);
    if (part.trim() !== "") parts.push(part);
    start = end;
  }
  return parts;
};
