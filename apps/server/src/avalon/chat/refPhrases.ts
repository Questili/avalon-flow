import { AVALON_MARKDOWN_LINK } from "@t3tools/contracts/avalonPage";

// What to take out around an id its readers can't be told of. An agent writes a record's title
// beside its id, so the words there may be that title. These functions see the text alone, never
// what the id is or whether it is anything: a hidden record and none at all must read the same.

export interface Stretch {
  readonly from: number;
  readonly to: number;
}

/** Words that say nothing of what a record is, so the start of a sentence may stay. */
const PLAIN = new Set(
  `a an the this that these those i we you they he she it my our your their his her its them us me him
  and or but so then also now just still already to for from of on in at by with about into after
  before over under as if when while is are was were be been has have had do does did can could will
  would should may might must not no yes call called ask asked tell told send sent see read moved
  move made make paid pay owes owe done finished closed opened updated update added created started
  filed booked checked check note re please here there today tomorrow yesterday`.split(/\s+/),
);
const isPlain = (word: string) => PLAIN.has(word.toLowerCase());
/** Where the plain words a stretch starts with end. */
const afterPlain = (body: string, { from, to }: Stretch) => {
  let at = from;
  while (at < to) {
    const word = /^\s*([\p{L}'’]+)[:,;]?(?:\s+|$)/u.exec(body.slice(at, to));
    if (word === null || !isPlain(word[1]!)) break;
    at += word[0].length;
  }
  return at;
};

const LINE_LEAD = /^[ \t]*(?:(?:>|[-*+•]|\d+[.)]|#{1,6}|\[[ xX]\])[ \t]+)*/u;
const ABBREVIATED =
  /(?<![\p{L}\p{N}])(?:inc|ltd|co|corp|pvt|llc|llp|dr|mr|mrs|ms|st|no|vs|jr|sr|bros|\p{L})$/iu;
const hasWords = (text: string) => /\p{L}/u.test(text);
const trimmed = (body: string, { from, to }: Stretch): Stretch | undefined => {
  const text = body.slice(from, to);
  const start = from + (text.length - text.trimStart().length);
  const end = from + text.trimEnd().length;
  return end > start && hasWords(body.slice(start, end)) ? { from: start, to: end } : undefined;
};

const NAME = String.raw`\p{Lu}(?:[\p{L}\p{N}'’&.-]*[\p{L}\p{N}])?`;
const NAMES = String.raw`${NAME}(?:\s+(?:(?:&|of|and|the|for)\s+)*(?:${NAME}|\p{N}+))*`;
const NAMES_BEFORE = new RegExp(String.raw`(?<![\p{L}\p{N}])${NAMES}$`, "u");
const NAMES_AFTER = new RegExp(`^${NAMES}`, "u");
/** Bold, quoted, code or linked words: set apart as a name is. */
const SET_APART = String.raw`(?:\*\*[^*\n]+\*\*|"[^"\n]+"|“[^”\n]+”|\x60[^\x60\n]+\x60|${AVALON_MARKDOWN_LINK.source})`;
const APART_BEFORE = new RegExp(`${SET_APART}$`, "u");
const APART_AFTER = new RegExp(`^${SET_APART}`, "u");
const SENTENCE_START = /(?:^|[\n|]|[.!?…]["”’)]*\s)[\s>#*+•"“(-]*$/u;
const CLAUSE = /^(?:[^,;.!?…\n|()[\]]|\.(?=\S))+/u;
const wordsIn = (text: string) => text.split(/\s+/).length;

/**
 * The words of a line that is only a title: a heading, words set apart, or a name. A sentence never
 * is, nor plain words, which may say anything.
 */
const titleIn = (body: string, { from, to }: Stretch, headings: boolean): Stretch | undefined => {
  const lead = LINE_LEAD.exec(body.slice(from, to))![0];
  const words = trimmed(body, { from: from + lead.length, to });
  if (words === undefined) return undefined;
  const text = body.slice(words.from, words.to);
  if (/[.!?…]["”’)*_]*$/u.test(text) && !ABBREVIATED.test(text.slice(0, -1))) return undefined;
  const name = NAMES_AFTER.exec(text)?.[0];
  return (headings && lead.includes("#")) ||
    APART_AFTER.exec(text)?.[0] === text ||
    (name === text && wordsIn(text) > 1 && !isPlain(text.split(/\s/, 1)[0]!))
    ? words
    : undefined;
};
/** The title in the line over `line`; past a blank one, only a heading is still over it. */
const titleOver = (body: string, line: number, floor: number): Stretch | undefined => {
  const to = floor + body.slice(floor, line).trimEnd().length;
  const from = Math.max(floor, body.lastIndexOf("\n", to - 1) + 1);
  const apart = body.slice(to, line).split("\n").length > 2;
  return apart && !LINE_LEAD.exec(body.slice(from, to))![0].includes("#")
    ? undefined
    : titleIn(body, { from, to }, true);
};
/** The title in the line right under one that ends at `end`: a heading there opens what is next. */
const titleUnder = (body: string, end: number): Stretch | undefined => {
  const from = end + 1;
  const stop = body.indexOf("\n", from);
  return titleIn(body, { from, to: stop < 0 ? body.length : stop }, false);
};

/**
 * The words before a bracketed id, back to where their sentence, line or table cell starts, less
 * the plain ones it opens with: "Call Lumen Grove (…)" gives "Lumen Grove". A title can hold any
 * words, so the rest of the sentence goes with it. `floor` is where something was last written.
 */
const phraseBefore = (body: string, at: number, floor: number): Stretch | undefined => {
  const line = body.lastIndexOf("\n", at - 1) + 1;
  // Alone at the start of its line, it goes with the line over it only where that is its title.
  if (line > floor && body.slice(line, at).trim() === "") return titleOver(body, line, floor);
  const text = body.slice(floor, at);
  const whole = text.trimEnd().length;
  let start = 0;
  for (const { 0: mark, index } of text.matchAll(/\n|\||[.!?…]["”’)*_]*\s+/gu)) {
    const end = index + mark.length;
    if (end >= whole) break;
    if (mark.startsWith(".") && ABBREVIATED.test(text.slice(0, index))) continue;
    start = end;
  }
  let from = floor + start;
  from += (
    start === 0 && floor > 0
      ? /^[\s,;:)\]–\u2014-]*/u.exec(body.slice(from, at))!
      : LINE_LEAD.exec(body.slice(from, at))!
  )[0].length;
  return trimmed(body, { from: afterPlain(body, { from, to: at }), to: at });
};

/** A name written straight before an id with no bracket: "the Lumen Grove clients:1 deal". */
const nameBefore = (
  body: string,
  at: number,
  idLength: number,
  floor: number,
): Stretch | undefined => {
  const start = Math.max(floor, at - 200, body.lastIndexOf("\n", at - 1) + 1);
  const text = body.slice(start, at);
  const gap = /(?:\s+[–\u2014-]|[,:])?\s+$/u.exec(text)?.[0];
  if (gap === undefined) return undefined;
  const mark = gap.trim();
  // A row of a list, "Logo files – W-1": all its words are the name.
  if (/^[–\u2014-]$/u.test(mark) && /^[ \t.]*(?:$|\n)/u.test(body.slice(at + idLength)))
    return phraseBefore(body, start + text.length - gap.length, floor);
  const head = text.slice(0, -gap.length);
  const apart = mark === "," ? null : APART_BEFORE.exec(head);
  if (apart !== null) return { from: start + apart.index, to: at };
  const names = NAMES_BEFORE.exec(head);
  if (names === null) return undefined;
  const to = start + head.length;
  const from = afterPlain(body, { from: start + names.index, to });
  if (from >= to) return undefined;
  const name = body.slice(from, to);
  // One word is a name between others, not a verb or a label before the id.
  const one =
    mark === ""
      ? !SENTENCE_START.test(body.slice(0, from)) && !/['’]s$/u.test(name)
      : /[–\u2014-]/u.test(mark);
  return wordsIn(name) > 1 || one ? { from, to: at } : undefined;
};

/** Where a name written straight after an id ends: `W-1: Logo files`, `W-1 (Logo files)`. */
const nameAfter = (
  body: string,
  end: number,
  ceiling: number,
  startsRow = false,
): number | undefined => {
  const rest = body.slice(end, ceiling);
  const bracket = /^[ \t]*(?:\([^()\n]*\)|\[[^[\]\n]*\])/u.exec(rest)?.[0];
  if (bracket !== undefined) return hasWords(bracket) ? end + bracket.length : undefined;
  const gap = /^(?:[,:]|[ \t]+[–\u2014-])?[ \t]+/u.exec(rest)?.[0];
  if (gap === undefined) return undefined;
  const words = rest.slice(gap.length);
  const from = end + gap.length;
  const apart = APART_AFTER.exec(words)?.[0];
  if (apart !== undefined) return from + apart.length;
  // A row of a list, "W-1: logo files, two sizes": all its words are the name.
  if (startsRow && gap.trim() !== "" && gap.trim() !== ",") {
    const row = words.split("\n", 1)[0]!.trimEnd();
    return hasWords(row) ? from + row.length : undefined;
  }
  const names = NAMES_AFTER.exec(words.split("\n", 1)[0]!)?.[0];
  if (names === undefined || isPlain(names.split(/\s/, 1)[0]!)) return undefined;
  if (gap.trim() === "" && wordsIn(names) > 1) return from + names.length;
  // "Set up the booking API": only its first word looks like a name, so the clause goes.
  return from + CLAUSE.exec(words)![0].trimEnd().length;
};

/** The cells beside an id that has a table cell of its own, or the title by one with its own line. */
const neighbours = (
  body: string,
  { from: at, to: end }: Stretch,
  floor: number,
): ReadonlyArray<Stretch> => {
  const before = /(^|[\n|])[ \t*_`([]*$/u.exec(body.slice(0, at));
  const after = /^[ \t*_`)\]]*($|[\n|])/u.exec(body.slice(end));
  if (before === null || after === null) return [];
  const start = at - before[0].length;
  const stop = end + after[0].length;
  if (before[1] !== "|" && after[1] !== "|") {
    const over = before[1] === "\n" ? titleOver(body, start + 1, floor) : undefined;
    const under = over === undefined && after[1] === "\n" ? titleUnder(body, stop - 1) : undefined;
    return [over, under].filter((one) => one !== undefined);
  }
  const cells: Array<Stretch> = [];
  if (before[1] === "|") {
    let from = start;
    while (from > 0 && !/[\n|]/u.test(body[from - 1]!)) from -= 1;
    cells.push({ from, to: start });
  }
  if (after[1] === "|") {
    let to = stop;
    while (to < body.length && !/[\n|]/u.test(body[to]!)) to += 1;
    cells.push({ from: stop, to });
  }
  return cells.flatMap((cell) => {
    const lead = LINE_LEAD.exec(body.slice(cell.from, cell.to))![0].length;
    return trimmed(body, { from: cell.from + lead, to: cell.to }) ?? [];
  });
};

/**
 * What goes with an id nobody here may be told of: the stretches to write as one thing each, the
 * first holding the id unless `drop` leaves only the bracket out. `floor` and `ceiling` are the ids
 * either side, whose own words are not this one's.
 */
export const redact = (
  body: string,
  id: Stretch,
  floor: number,
  ceiling: number,
): { readonly stretches: ReadonlyArray<Stretch>; readonly drop?: Stretch } => {
  const line = body.lastIndexOf("\n", id.from - 1) + 1;
  const lead = body.slice(Math.max(floor, line), id.from);
  // The bracket it is in, if one is still open here.
  let depth = 0;
  let open = -1;
  for (let index = lead.length - 1; index >= 0 && open < 0; index -= 1) {
    if (/[)\]]/u.test(lead[index]!)) depth += 1;
    else if (/[([]/u.test(lead[index]!)) {
      if (depth === 0) open = index;
      else depth -= 1;
    }
  }
  const beside = neighbours(body, id, floor).filter(
    (one) => one.from >= floor && one.to <= ceiling,
  );
  if (open >= 0) {
    const bracket = id.from - lead.length + open;
    const alone = bracket === id.from - 1 && /[)\]]/u.test(body[id.to] ?? "");
    const phrase = phraseBefore(body, bracket, floor);
    if (!alone)
      return { stretches: phrase === undefined ? [id] : [phrase, { from: id.from, to: id.to }] };
    if (phrase !== undefined) return { stretches: [{ from: phrase.from, to: id.to + 1 }] };
    const to = nameAfter(body, id.to + 1, ceiling);
    if (to !== undefined) return { stretches: [{ from: bracket, to }] };
    if (beside.length > 0) return { stretches: [id, ...beside] };
    return { stretches: [], drop: { from: bracket, to: id.to + 1 } };
  }
  if (beside.length > 0) return { stretches: [id, ...beside] };
  const startsRow = LINE_LEAD.exec(body.slice(line, id.from))![0].length === id.from - line;
  const from = nameBefore(body, id.from, id.to - id.from, floor)?.from ?? id.from;
  return { stretches: [{ from, to: nameAfter(body, id.to, ceiling, startsRow) ?? id.to }] };
};

/** What else in a text may repeat a phrase taken out of it: the phrase, and the name it ends with. */
export const phrasesOf = (taken: string): ReadonlyArray<string> => {
  const phrase = taken.replace(/^[\s*_"“”`[(]+|[\s*_"“”`\])]+$/gu, "");
  const names = NAMES_BEFORE.exec(phrase)?.[0];
  return [phrase, ...(names !== undefined && wordsIn(names) > 1 ? [names] : [])].filter(
    // Longer than any title is a paragraph, which nobody repeats.
    (one) => one.length > 2 && one.length <= 300 && (/\s/u.test(one) || /\p{Lu}/u.test(one)),
  );
};
