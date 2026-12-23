import { fold } from "../../work/nameMatch.ts";

/** Which rows of a sheet name its columns, which hold its records, and which are neither. */

export type CsvRow = { readonly line: number; readonly cells: ReadonlyArray<string> };

export type Csv = {
  readonly headers: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<CsvRow>;
  /** Lines above the column names: a title, a day, who made it. */
  readonly above?: ReadonlyArray<string>;
  /** Lines under them that hold no record: a total, what follows it, the column names again. */
  readonly left?: ReadonlyArray<{
    readonly line: number;
    readonly what: "a total" | "the column names again" | "a note under the total";
    readonly text: string;
  }>;
};

const LOOKED_AT = 15;
const at = (row: CsvRow | undefined, index: number) => row?.cells[index]?.trim() ?? "";
const filled = (row: CsvRow) => row.cells.filter((one) => one.trim() !== "").length;
const textOf = (row: CsvRow) =>
  row.cells
    .map((one) => one.trim())
    .filter((one) => one !== "")
    .join(" ");
/** Words alone, as a column's name is written, with no figure or address in them. */
const isWords = (cell: string) => /\p{L}/u.test(cell) && !/[\d@]/.test(cell);

/**
 * Which row names the columns: the first that fills more than half of what the fullest near the top
 * does. Sheets often begin with a title. With two columns, one filled cell may well be a name, unless
 * an empty line parts it from the rest.
 */
const headAt = (records: ReadonlyArray<CsvRow>) => {
  const top = records.slice(0, LOOKED_AT);
  const widest = Math.max(0, ...top.map(filled));
  if (widest >= 3) return top.findIndex((row) => filled(row) * 2 > widest);
  const [first, second] = top;
  return widest === 2 && first && second && filled(first) === 1 && second.line > first.line + 1
    ? 1
    : 0;
};

/** One row of names over another: "Contact" merged over "Person", "Email" and "Phone". */
const joinedHeads = (
  over: CsvRow | undefined,
  under: CsvRow | undefined,
): ReadonlyArray<string> | undefined => {
  if (!over || !under || filled(over) < 2 || under.line !== over.line + 1) return undefined;
  const width = Math.max(over.cells.length, under.cells.length);
  if (Math.max(filled(over), filled(under)) < 3) return undefined;
  if (![...over.cells, ...under.cells].every((cell) => cell.trim() === "" || isWords(cell)))
    return undefined;
  const names: Array<string> = [];
  let group = "";
  let spans = false;
  for (let index = 0; index < width; index += 1) {
    const [above, own] = [at(over, index), at(under, index)];
    if (above === "" && own === "") {
      group = "";
      names.push("");
    } else if (own === "") {
      group = "";
      names.push(above);
    } else if (above === "") {
      spans ||= group !== "";
      names.push(group === "" ? own : `${group} ${own}`);
    } else {
      // Both filled is a group's first column, so its next one stands under the same cell.
      if (at(over, index + 1) !== "" || at(under, index + 1) === "") return undefined;
      group = above;
      names.push(`${above} ${own}`);
    }
  }
  return spans ? names : undefined;
};

const TOTAL = /^(?:(?:grand|sub|net|overall) ?)?totals?(?: (?:amount|value|due))?(?: \d[\d ]*)?$/;
const numberIn = (cell: string) =>
  Number(/-?\d[\d,]*(?:\.\d+)?/.exec(cell)?.[0].replaceAll(",", "") ?? Number.NaN);
/** Whether every filled cell from this column on is what the rows above it add up to. */
const addsUp = (row: CsvRow, above: ReadonlyArray<CsvRow>, from: number) => {
  const cells = row.cells.flatMap((cell, index) =>
    index < from || cell.trim() === "" ? [] : [index],
  );
  return (
    above.length >= 2 &&
    cells.length > 0 &&
    cells.every((index) => {
      const sum = above.reduce((all, one) => all + (numberIn(at(one, index)) || 0), 0);
      return sum !== 0 && Math.abs(sum - numberIn(at(row, index))) < 0.01;
    })
  );
};

/** The records under the column names, and the lines that only look like them. */
const recordsIn = (rows: ReadonlyArray<CsvRow>, heads: ReadonlyArray<CsvRow>) => {
  const widest = rows.reduce((most, row) => Math.max(most, filled(row)), 0);
  const named = new Set(heads.map((row) => fold(textOf(row))));
  const kept: Array<CsvRow> = [];
  const left: Array<NonNullable<Csv["left"]>[number]> = [];
  let ended = false;
  for (const [index, row] of rows.entries()) {
    const first = row.cells.findIndex((cell) => cell.trim() !== "");
    const total =
      widest >= 2 &&
      TOTAL.test(fold(at(row, first))) &&
      (filled(row) < widest || addsUp(row, kept, first + 1));
    const unnamed = index === rows.length - 1 && first > 0 && addsUp(row, kept, first);
    const again = named.has(fold(textOf(row)));
    // What stands by itself under a total signs the sheet off.
    if (total || unnamed || again || (ended && widest >= 3 && filled(row) === 1)) {
      const what =
        total || unnamed ? "a total" : again ? "the column names again" : "a note under the total";
      left.push({ line: row.line, what, text: textOf(row) });
      ended ||= total;
    } else {
      kept.push(row);
      ended = false;
    }
  }
  return kept.length === 0 ? { kept: rows, left: [] } : { kept, left };
};

/** A sheet's rows, blank ones already gone, as its column names and its records. */
export const tableOf = (records: ReadonlyArray<CsvRow>): Csv | undefined => {
  let from = headAt(records);
  const head = records[from];
  if (head === undefined) return undefined;
  let heads = [head];
  let headers = head.cells.map((one) => one.trim());
  const names = headers.filter((one) => one !== "").map(fold);
  const next = records[from + 1];
  const blank = headers.some((one) => one === "") || (next?.cells.length ?? 0) > headers.length;
  const below = blank ? joinedHeads(head, next) : undefined;
  const above =
    blank || new Set(names).size < names.length ? joinedHeads(records[from - 1], head) : undefined;
  if (below !== undefined && next !== undefined && records.length > from + 2) {
    heads = [head, next];
    headers = [...below];
  } else if (above !== undefined) {
    from -= 1;
    heads = [records[from]!, head];
    headers = [...above];
  }
  const { kept, left } = recordsIn(records.slice(from + heads.length), heads);
  const over = records.slice(0, from).map(textOf);
  return {
    headers,
    rows: kept,
    ...(over.length > 0 ? { above: over } : {}),
    ...(left.length > 0 ? { left } : {}),
  };
};
