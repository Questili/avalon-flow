import { fold } from "../../work/nameMatch.ts";

/** Rows that are about the same record, so what each says beside it all goes to that one. */

export type GroupRow = {
  readonly row: number;
  readonly cells: ReadonlyArray<string>;
};
type Clash = {
  readonly row: number;
  /** The row it may belong to. */
  readonly head: number;
  /** The field the two say differently, or nothing where they say exactly the same. */
  readonly field?: string;
  readonly here?: string;
  readonly there?: string;
};
type Head = {
  readonly row: number;
  readonly said: Map<string, string>;
  readonly whole: Set<string>;
};

const alike = (a: string, b: string) => {
  const [left, right] = [fold(a), fold(b)];
  return left === "" || right === "" ? a === b : left === right;
};

/**
 * Finds each row's head: the first row about the same record. A row with the same name and nothing
 * said differently joins it, and so does one that leaves the whole record blank under it, as merged
 * cells do. Where two say something different, it is asked, never guessed.
 */
export const groupRows = (
  rows: ReadonlyArray<GroupRow>,
  how: {
    /** What tells one record from another; blank where the row doesn't say. */
    readonly key: (row: GroupRow) => string;
    readonly text: (row: GroupRow, field: string) => string;
    readonly fields: ReadonlyArray<string>;
    readonly hasBeside: (row: GroupRow) => boolean;
    readonly skip: ReadonlySet<number>;
    readonly keep: ReadonlySet<number>;
    readonly join: ReadonlySet<number>;
  },
) => {
  const headOf = new Map<number, number>();
  const clashes: Array<Clash> = [];
  const skipped = new Set(how.skip);
  const heads = new Map<string, Array<Head>>();
  let last: { readonly head: number; readonly skipped: boolean } | undefined;
  for (const one of rows) {
    const { row } = one;
    const said = new Map(
      how.fields.flatMap((field) => {
        const text = how.text(one, field);
        return text === "" ? [] : [[field, text] as const];
      }),
    );
    const key = fold(how.key(one)) || how.key(one);
    // The whole record left blank, as merged cells leave it, is the one above.
    if (key === "" && said.size === 0 && last !== undefined && how.hasBeside(one)) {
      headOf.set(row, last.head);
      if (last.skipped) skipped.add(row);
      continue;
    }
    headOf.set(row, row);
    last = { head: row, skipped: how.skip.has(row) };
    if (key === "" || how.skip.has(row)) continue;
    const had = heads.get(key) ?? [];
    const differs = (head: Head) =>
      [...said].find(([field, text]) => {
        const there = head.said.get(field);
        return there !== undefined && !alike(there, text);
      });
    const whole = JSON.stringify(one.cells.map((cell) => cell.trim()));
    const same = had.find((head) => differs(head) === undefined);
    const into = same ?? (how.join.has(row) ? had[0] : undefined);
    if (into !== undefined) {
      if (into.whole.has(whole) && !how.keep.has(row)) {
        clashes.push({ row, head: into.row });
        continue;
      }
      into.whole.add(whole);
      if (same)
        for (const [field, text] of said) if (!into.said.has(field)) into.said.set(field, text);
      headOf.set(row, into.row);
      last = { head: into.row, skipped: false };
      continue;
    }
    const [first] = had;
    if (first !== undefined && !how.keep.has(row)) {
      const [field, here] = differs(first)!;
      clashes.push({ row, head: first.row, field, here, there: first.said.get(field)! });
      continue;
    }
    heads.set(key, [...had, { row, said, whole: new Set([whole]) }]);
  }
  return { headOf, clashes, skipped };
};

/** Whether a word is another one, or its beginning, as "inv" is of invoice. */
export const isShortFor = (word: string, whole: string) =>
  whole === word || (word.length >= 3 && whole.startsWith(word));

const NUMBER_WORDS = ["no", "number", "id", "code", "ref", "reference", "num"];
/** Whether a column says by its name which record a row is about: "Invoice no". */
export const numbersRecord = (
  header: string,
  words: { readonly one: string; readonly many: string },
) => {
  const own = fold(`${words.one} ${words.many}`).split(" ");
  const said = fold(header).split(" ");
  const rest = said.filter((word) => !own.some((one) => isShortFor(word, one)));
  return rest.length < said.length && rest.length === 1 && NUMBER_WORDS.includes(rest[0]!);
};
