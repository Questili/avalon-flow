// saysAll.ts: whether a page made in a company's own look says exactly what its record says.
import type { PrintDocumentData, PrintTable } from "../layout.ts";
import type { PageText } from "./pageText.ts";

/** What has to be on the page: things that stand side by side, and things that are only there. */
export type Must = {
  readonly together: ReadonlyArray<{
    readonly parts: ReadonlyArray<string>;
    /** A table's row, which a page may end in the middle of. */
    readonly row: boolean;
  }>;
  readonly said: ReadonlyArray<string>;
  /** How many rows each table has: a look may number them. */
  readonly rows: ReadonlyArray<number>;
};

/** Everything the plain page says, by the same rules as `template.ts`. */
export const mustSay = (data: PrintDocumentData): Must => {
  const { company, party } = data;
  const pair = ({ label, value }: { readonly label: string; readonly value: string }) => ({
    parts: [label, value],
    row: false,
  });
  const tables: ReadonlyArray<PrintTable> = [...data.tables, ...data.below];
  return {
    together: [
      ...tables.flatMap((one) => one.rows.map((parts) => ({ parts, row: true }))),
      ...[...data.dates, ...data.facts].map(pair),
      ...tables.flatMap((one) => (one.total === undefined ? [] : [pair(one.total)])),
      ...data.totals.map(pair),
      ...(data.inWords === null ? [] : [pair(data.inWords)]),
    ],
    said: [
      data.heading,
      data.title,
      data.serial,
      data.stamp ?? (data.unnumbered ? "Draft" : null),
      ...(party === null ? [] : [party.label, party.name, ...party.lines]),
      ...(data.tables.length > 1 ? data.tables : []).map((one) => one.label),
      ...data.below.map((one) => one.label),
      ...tables.flatMap((one) => one.columns.map((column) => column.label)),
      ...data.notes.flatMap((note) => [note.label, ...note.value.split("\n")]),
      ...data.pay,
      data.sign,
      company.name,
      company.subtitle,
      ...company.address,
      ...company.lines,
      company.footer,
      data.foot,
      data.printedOn,
    ].filter((one): one is string => one !== null),
    rows: tables.map((one) => one.rows.length),
  };
};

const DIGIT = /\p{Nd}/u;
const MONEY = /\p{Sc}/u;
/** Between things side by side: "4 × £20", "VAT: £8". */
const GLUE = /[^\p{L}\p{N}\p{Sc}-]/u;

/** The same letters however they are drawn: in capitals, with a ligature, broken over two lines. */
const plain = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\p{Cf}\u20E3\uFE00-\uFE0F]/gu, "")
    .toUpperCase();
/** A hyphen between letters may be where a line broke, so none counts. */
const unbroken = (text: string) => text.replace(/(?<=\p{L})-(?=\p{L})/gu, "");
const folded = (text: string) => unbroken(plain(text).replace(/\s+/g, ""));

/** The page's letters in one string, with where words are apart and which are accounted for. */
class Sheet {
  readonly text: string;
  /** Whether something stands between this letter and the one before it. */
  readonly apart: ReadonlyArray<boolean>;
  readonly taken: Array<boolean>;
  /** Where each page starts, and where the last ends. */
  readonly starts: ReadonlyArray<number>;

  constructor(pages: PageText) {
    let text = "";
    const apart: Array<boolean> = [];
    const starts: Array<number> = [];
    let gap = true;
    for (const runs of pages) {
      starts.push(text.length);
      gap = true;
      for (const run of runs) {
        for (const letter of plain(run.text)) {
          if (/\s/.test(letter)) {
            gap = true;
            continue;
          }
          text += letter;
          for (let unit = 0; unit < letter.length; unit += 1) apart.push(unit === 0 && gap);
          gap = false;
        }
        gap ||= run.apart;
      }
    }
    const kept = Array.from({ length: text.length }, () => true);
    for (const hyphen of text.matchAll(/(?<=\p{L})-(?=\p{L})/gu)) kept[hyphen.index] = false;
    const at = (index: number) => kept.slice(0, index).filter(Boolean).length;
    const units = Array.from({ length: text.length }, (_, index) => index).filter(
      (index) => kept[index] !== false,
    );
    this.text = units.map((index) => text[index]).join("");
    this.apart = units.map((index) => apart[index]!);
    this.taken = units.map(() => false);
    this.starts = [...starts.map(at), units.length];
  }

  /** Whether what stands from here to there is all of a number, not the middle of a longer one. */
  private whole(from: number, to: number) {
    const { text, apart } = this;
    const first = text[from]!;
    const last = text[to - 1]!;
    const before = from > 0 && !apart[from] ? text[from - 1]! : "";
    const after = to < text.length && !apart[to] ? text[to]! : "";
    if ((DIGIT.test(first) || MONEY.test(first)) && /[-\p{Nd}\p{Sc}]/u.test(before)) return false;
    if (DIGIT.test(first) && /[.,]/.test(before) && DIGIT.test(text[from - 2] ?? "")) return false;
    if (!DIGIT.test(last)) return true;
    if (/[%\p{Nd}\p{Sc}]/u.test(after)) return false;
    return !(/[.,]/.test(after) && !apart[to + 1] && DIGIT.test(text[to + 1] ?? ""));
  }
  private free(from: number, to: number) {
    for (let at = from; at < to; at += 1) if (this.taken[at]) return false;
    return true;
  }
  private startsAt(part: string, from: number) {
    const to = from + part.length;
    return this.text.startsWith(part, from) && this.free(from, to) && this.whole(from, to);
  }
  take(from: number, to: number) {
    this.taken.fill(true, from, to);
  }

  /** Where one of these ways of saying a thing stands, still unaccounted for. */
  private find(ways: ReadonlyArray<string>): readonly [number, number] | undefined {
    for (const way of ways)
      for (let at = this.text.indexOf(way); at >= 0; at = this.text.indexOf(way, at + 1))
        if (this.startsAt(way, at)) return [at, at + way.length];
    return undefined;
  }

  /** Where all of these stand side by side in any order, with nothing said between them. */
  together(
    parts: ReadonlyArray<ReadonlyArray<string>>,
    from: number,
  ): readonly [number, number] | undefined {
    const { text } = this;
    const grow = (
      start: number,
      end: number,
      left: ReadonlyArray<ReadonlyArray<string>>,
    ): readonly [number, number] | undefined => {
      if (left.length === 0) return [start, end];
      let after = end;
      for (let glue = 0; glue < 3 && GLUE.test(text[after] ?? "A"); glue += 1) after += 1;
      let before = start;
      for (let glue = 0; glue < 3 && GLUE.test(text[before - 1] ?? "A"); glue += 1) before -= 1;
      for (const [index, ways] of left.entries()) {
        const rest = left.toSpliced(index, 1);
        for (const way of ways) {
          for (const at of after === end ? [end] : [end, after])
            if (this.startsAt(way, at)) {
              const found = grow(start, at + way.length, rest);
              if (found !== undefined) return found;
            }
          for (const at of before === start ? [start] : [start, before])
            if (at >= way.length && this.startsAt(way, at - way.length)) {
              const found = grow(at - way.length, end, rest);
              if (found !== undefined) return found;
            }
        }
      }
      return undefined;
    };
    const longest = parts.reduce(
      (best, ways, index) => (ways[0]!.length > parts[best]![0]!.length ? index : best),
      0,
    );
    const rest = parts.toSpliced(longest, 1);
    for (const way of parts[longest]!)
      for (const start of from > 0 ? [from, 0] : [0])
        for (let at = text.indexOf(way, start); at >= 0; at = text.indexOf(way, at + 1)) {
          if (!this.startsAt(way, at)) continue;
          const found = grow(at, at + way.length, rest);
          if (found !== undefined) return found;
        }
    return undefined;
  }

  /** The pieces of something that a page's end cuts, one on each page from the first. */
  private cut(way: string): ReadonlyArray<readonly [number, number]> | undefined {
    const pages = this.starts.length - 1;
    for (let first = 0; first < pages - 1; first += 1) {
      const pieces: Array<readonly [number, number]> = [];
      let left = way;
      for (let page = first; page < pages && left !== ""; page += 1) {
        const text = this.text.slice(this.starts[page], this.starts[page + 1]);
        let fits = 0;
        let over = left.length + 1;
        while (over - fits > 1) {
          const middle = (fits + over) >> 1;
          if (text.includes(left.slice(0, middle))) fits = middle;
          else over = middle;
        }
        if (fits === 0) break;
        const at = this.starts[page]! + text.lastIndexOf(left.slice(0, fits));
        pieces.push([at, at + fits]);
        left = left.slice(fits);
      }
      if (left === "") return pieces;
    }
    return undefined;
  }

  /** Where a thing stands, whole or cut by a page's end. */
  pieces(ways: ReadonlyArray<string>) {
    const whole = this.find(ways);
    if (whole !== undefined) return [whole];
    for (const way of ways) {
      const cut = this.cut(way);
      if (cut !== undefined) return cut;
    }
    return undefined;
  }

  /** What nothing accounts for and has a digit in it, word by word. */
  strangers(): ReadonlyArray<string> {
    const words: Array<string> = [];
    let word = "";
    const end = () => {
      if (DIGIT.test(word)) words.push(word);
      word = "";
    };
    for (let at = 0; at < this.text.length; at += 1) {
      if (this.taken[at] || this.apart[at]) end();
      if (!this.taken[at]) word += this.text[at];
    }
    end();
    return words;
  }
}

const trimmed = (word: string) =>
  word.replace(/^[^\p{L}\p{N}\p{Sc}-]+|[^\p{L}\p{N}\p{Sc}%]+$/gu, "");
const quoted = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return `“${line.length > 60 ? `${line.slice(0, 59)}…` : line}”`;
};

/**
 * Why this page can't stand for its record, in words for its owner, or undefined when it can. Each
 * thing the record says must be there, amounts beside what they are of, and no number of its own.
 * Whole amounts may leave out their zeros after `decimal`.
 */
export const lookProblem = (
  data: PrintDocumentData,
  pages: PageText,
  decimal: string,
): string | undefined => {
  const zeros = new RegExp(`(?<=\\d)[${decimal}]0+(?![\\d.,])`, "g");
  const short = (text: string) => text.replace(zeros, "");
  const ways = (text: string) => [...new Set([folded(text), folded(short(text))])];
  const sheet = new Sheet(pages);
  const must = mustSay(data);

  /** Rows a page ended in: at most one for each page there is after the first. */
  let cuts = pages.length - 1;
  let from = 0;
  for (const { parts, row } of must.together) {
    const said = parts.filter((part) => folded(part) !== "");
    if (said.length === 0) continue;
    const found = sheet.together(said.map(ways), from);
    if (found !== undefined) {
      sheet.take(...found);
      if (row) from = found[1];
      continue;
    }
    const pieces = said.map((part) => sheet.pieces(ways(part)));
    const lost = said.find((_, index) => pieces[index] === undefined);
    if (lost !== undefined) return `it leaves out ${quoted(lost)}`;
    if (!row || cuts === 0) return `it doesn't show ${said.map(quoted).join(" and ")} side by side`;
    cuts -= 1;
    for (const piece of pieces.flatMap((one) => one ?? [])) sheet.take(...piece);
  }
  // Longest first, or a short word takes its place inside a longer one.
  for (const text of must.said.toSorted((a, b) => b.length - a.length)) {
    if (folded(text) === "") continue;
    const found = sheet.pieces(ways(text));
    if (found === undefined) return `it leaves out ${quoted(text)}`;
    for (const piece of found) sheet.take(...piece);
  }

  const known = new Set(
    [...must.said, ...must.together.flatMap((one) => one.parts)].flatMap((text) =>
      [text, short(text)].flatMap((way) => plain(way).split(/\s+/).map(trimmed)),
    ),
  );
  // A look may number a table's rows and its pages.
  const counted = new Map<number, number>();
  const allow = (value: number, times: number) =>
    counted.set(value, (counted.get(value) ?? 0) + times);
  for (const rows of must.rows) for (let row = 1; row <= rows; row += 1) allow(row, 1);
  for (let page = 1; page <= pages.length; page += 1) allow(page, 1);
  allow(pages.length, pages.length);
  for (const word of sheet.strangers()) {
    if (known.has(trimmed(word)) || known.has(unbroken(trimmed(word)))) continue;
    for (const part of word.split("/").map((one) => trimmed(one).replace(/^#?0*(?=\d)/, ""))) {
      if (part === "" || known.has(part)) continue;
      const left = /^\d{1,5}$/.test(part) ? (counted.get(Number(part)) ?? 0) : 0;
      if (left === 0) return `it says ${quoted(word)}, which its record doesn't`;
      counted.set(Number(part), left - 1);
    }
  }
  return undefined;
};

/** Letters a PDF gives back one for one. In other scripts several share a shape, and don't. */
const READABLE =
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Common}\p{Script=Inherited}]/u;
/**
 * The same text with every other letter spelled in Latin ones. A page is a look applied to words, so
 * one made from both spelled so says whether the look leaves anything out.
 */
export const spelled = (text: string): string =>
  text.replace(/\P{ASCII}/gu, (letter) =>
    READABLE.test(letter) && !/\p{Extended_Pictographic}/u.test(letter)
      ? letter
      : letter
          .codePointAt(0)!
          .toString(26)
          .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 26))),
  );
