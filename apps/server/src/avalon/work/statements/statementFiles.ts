// oxlint-disable-next-line typescript/triple-slash-reference -- evals typechecks this file outside the server project.
/// <reference path="./pdfjsWorker.d.ts" />

import { SaxesParser } from "saxes";

import { AVALON_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts/avalonCurrency";

import { openZip } from "../../files/zipParts.ts";
import { officeProblem } from "../../gendocs/officeCheck.ts";
import { inflatedTooFar } from "./pdfStreamLimits.ts";
import { DAYS_1904, formatCode, sheetNumber, sheetRows, shownNumber } from "./sheetCells.ts";
import { statementRegion } from "./statementRegion.ts";
import {
  type Cell,
  cellBudget,
  type DayOrder,
  currenciesOfRows,
  currencyIn,
  delimitedLines,
  EMPTY_CELL,
  findHeader,
  holdsLines,
  htmlLines,
  type Line,
  LINE_CAPS,
  isDated,
  isTooLarge,
  lineText,
  readTable,
  type Direction,
  type Statement,
  type StatementAsk,
  TooLarge,
} from "./statementTable.ts";

/**
 * A statement file's lines, from whatever the bank sent: CSV, an XLSX or old binary XLS sheet,
 * an HTML table saved as ".xls", or a PDF's text layer, password-protected or not. A password is
 * used for this one read and never kept, logged or returned here.
 */

export type FileOutcome =
  | {
      readonly _tag: "read";
      readonly statement: Statement;
      readonly sheet?: string;
      readonly sheets?: ReadonlyArray<string>;
    }
  /** A sheet that isn't a bank's, as its own rows with the column names first. Only when asked for. */
  | {
      readonly _tag: "sheet";
      readonly numberColumns?: ReadonlyArray<ReadonlyArray<number>>;
      readonly rows: ReadonlyArray<ReadonlyArray<string>>;
      readonly sheet: string | null;
      /** Every sheet of the file, to read another. */
      readonly sheets: ReadonlyArray<string>;
      /** The top of each sheet, to tell which one is wanted; only while none is asked for. */
      readonly tabs: ReadonlyArray<{
        readonly name: string;
        readonly rows: ReadonlyArray<ReadonlyArray<string>>;
      }>;
    }
  /** Only of a person's own statement, which they are there to say more of. */
  | { readonly _tag: "asks"; readonly ask: StatementAsk }
  | { readonly _tag: "needs_password" }
  | { readonly _tag: "wrong_password" }
  | { readonly _tag: "scanned"; readonly pages: number }
  | { readonly _tag: "unreadable"; readonly reason: string };
export type StatementFormat = "csv" | "xlsx" | "xls" | "html" | "pdf";

const STATEMENT_CAPS = {
  bytes: 25 * 1024 * 1024,
  pages: 300,
  rows: 20_000,
  columns: 500,
};

const tooLarge = (reason: string): Failure => ({ _tag: "unreadable", reason });
export const TOO_LARGE =
  "Avalon Flow couldn't read this file: it is too large to read safely. Send a shorter period, or the bank's CSV or Excel download.";
// V8's message when a buffer can't be had; pdf.js passes it on inside its own exception.
const outOfMemory = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  Reflect.get(error, "message") === "Array buffer allocation failed";

const startsWith = (bytes: Uint8Array, magic: ReadonlyArray<number>) =>
  magic.every((byte, index) => bytes[index] === byte);
const PDF = [0x25, 0x50, 0x44, 0x46];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** What the bytes are, by their own first bytes; the name only tells text formats apart. */
const formatOf = (bytes: Uint8Array): StatementFormat | undefined => {
  if (startsWith(bytes, PDF)) return "pdf";
  if (startsWith(bytes, ZIP)) return "xlsx";
  if (startsWith(bytes, CFB)) return "xls";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, 4096));
  if (/\p{Cc}/u.test(head.replace(/[\t\r\n\f]/g, ""))) return undefined;
  return /<table\b|<html\b/i.test(head) ? "html" : "csv";
};

/** What a Japanese bank's file says of itself, whatever its columns are. */
const JAPANESE = /日付|取引|利用|金額|残高|摘要/u;
/** UTF-8, or what older bank systems still write: Japan's Shift_JIS, else western Europe's. */
const decodeText = (bytes: Uint8Array) => {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  if (utf16) return new TextDecoder("utf-16le").decode(bytes).replace(/^\uFEFF/, "");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
  } catch {
    const japanese = new TextDecoder("shift_jis").decode(bytes);
    return JAPANESE.test(japanese) ? japanese : new TextDecoder("windows-1252").decode(bytes);
  }
};

/**
 * Whether a sheet holds the statement's table: a probe, so any currency and either date order.
 * Also with no minor unit, where a comma only groups ("12,00" yen), so no sheet is passed over
 * for reading a decimal comma.
 */
const readsAsTable = (lines: ReadonlyArray<Line>) =>
  ["XXX", "JPY"].some(
    (currency) => readTable(lines, { currency, dateOrder: "dmy" })._tag === "read",
  );

/** One sheet of a workbook, read only when it is wanted. */
type Tab = { readonly name: string; readonly read: () => Promise<ReadonlyArray<Line>> };

/**
 * The first sheet with a statement table, else the first sheet. Whose own it is stands by, and is
 * told when others hold lines as well: which ones count twice can't be told here.
 */
const statementLines = async (
  tabs: ReadonlyArray<Tab>,
  isOwn: boolean,
): Promise<ReadonlyArray<Line> | Failure> => {
  if (isOwn) {
    const full: Array<{ readonly name: string; readonly lines: ReadonlyArray<Line> }> = [];
    for (const { name, read } of tabs) {
      const lines = await read();
      if (holdsLines(lines)) full.push({ name, lines });
    }
    if (full.length > 1)
      return {
        _tag: "unreadable",
        reason: `It has lines on more than one sheet (${full
          .slice(0, 5)
          .map((one) => `“${one.name.slice(0, 40)}”`)
          .join(", ")}). Save the one you want as a file of its own and choose that.`,
      };
    if (full[0] !== undefined) return full[0].lines;
  }
  for (const tab of tabs) {
    const lines = await tab.read();
    if (readsAsTable(lines)) return lines;
  }
  return tabs[0] === undefined ? [] : tabs[0].read();
};

const TAB_ROWS = 40;
const rowsOf = async (tab: Tab) => {
  let unsaved = false;
  const table = sheetRows(
    (await tab.read()).map((line) =>
      line.map((cell) => {
        unsaved ||= cell.unsaved === true;
        const text = (cell.shown ?? cell.text).trim();
        return cell.serial !== undefined && /^-?\d+\.\d+(?: \S+)?$/u.test(text) ? { text } : text;
      }),
    ),
  );
  // Keep the proof after dropping empty rows and columns, even beside comma-decimal text.
  const numberColumns = table.map((row) =>
    row.flatMap((value, i) => (typeof value === "string" ? [] : [i])),
  );
  return {
    unsaved,
    rows: table.map((row) => row.map((value) => (typeof value === "string" ? value : value.text))),
    ...(numberColumns.some((row) => row.length) ? { numberColumns } : {}),
  };
};
/** The top of every sheet. One too large to read is left for whoever asks for it by name. */
const tabTops = async (tabs: ReadonlyArray<Tab>) => {
  const tops: Array<{ name: string; rows: ReadonlyArray<ReadonlyArray<string>> }> = [];
  for (const tab of tabs) {
    const { rows } = await rowsOf(tab).catch((error: unknown) => {
      if (isTooLarge(error)) return { rows: [] };
      throw error;
    });
    tops.push({ name: tab.name, rows: rows.slice(0, TAB_ROWS) });
  }
  return tops;
};

/** Rows of any spreadsheet: a bank's statement when it proves to be one, else the sheet as it is. */
export const readSheetFile = async (
  bytes: Uint8Array,
  password?: string,
  options: {
    readonly decimalMark?: "." | "," | undefined;
    readonly precheck?: boolean;
    readonly home?: string;
    readonly sheet?: string;
  } = {},
): Promise<FileOutcome> => {
  const format = formatOf(bytes);
  let statement: Extract<FileOutcome, { _tag: "read" }> | undefined;
  if (options.sheet === undefined) {
    const read = await readStatementFile(bytes, password, options);
    if (format === "pdf" || format === undefined || bytes.byteLength > STATEMENT_CAPS.bytes)
      return read;
    if (
      read._tag === "read" &&
      (read.statement.check.status === "adds_up" ||
        read.statement.balancesDiffer ||
        read.statement.bank !== null)
    ) {
      if (format !== "xlsx" && format !== "xls") return read;
      statement = read;
    }
  }
  try {
    const tabs =
      format === "xlsx"
        ? await xlsxTabs(bytes)
        : format === "xls"
          ? xlsTabs(bytes)
          : [
              {
                name: "",
                read: async () =>
                  format === "html"
                    ? htmlLines(decodeText(bytes))
                    : delimitedLines(decodeText(bytes)),
              },
            ];
    if (!Array.isArray(tabs)) return tabs as Failure;
    const tops = await tabTops(tabs as ReadonlyArray<Tab>);
    const sheets = tops.filter((one) => one.rows.length && one.name !== "").map((one) => one.name);
    if (statement) {
      // Match the selection in statementLines, even when the first populated tab was a cover.
      for (const tab of tabs as ReadonlyArray<Tab>)
        if (readsAsTable(await tab.read())) return { ...statement, sheet: tab.name, sheets };
      return { ...statement, sheet: tabs[0]!.name, sheets };
    }
    const named = (tabs as ReadonlyArray<Tab>).filter(
      (tab) => options.sheet === undefined || tab.name === options.sheet,
    );
    for (const tab of named) {
      const { unsaved, ...table } = await rowsOf(tab);
      const { rows } = table;
      if (unsaved)
        return {
          _tag: "unreadable",
          reason:
            "This sheet has formulas without their results, so some figures would come in blank. Open and save it in Excel or Google Sheets, then import it again.",
        };
      if (rows.length > STATEMENT_CAPS.rows)
        return tooLarge(`This sheet has more than ${STATEMENT_CAPS.rows} rows.`);
      if (rows.length > 1)
        return {
          _tag: "sheet",
          ...table,
          sheet: tab.name === "" ? null : tab.name,
          sheets,
          tabs: options.sheet === undefined ? tops : [],
        };
    }
    return { _tag: "unreadable", reason: "This sheet has no rows." };
  } catch (error) {
    if (isTooLarge(error)) return tooLarge(error.reason);
    throw error;
  }
};

/** What a person said of their own statement so far. */
export type OwnSaid = {
  readonly dates?: DayOrder | undefined;
  readonly currency?: string | undefined;
  /** What the line they were shown is. */
  readonly way?: Direction | undefined;
};

/** Reads a statement file. `password` opens a protected PDF for this read only. */
export const readStatementFile = async (
  bytes: Uint8Array,
  password?: string,
  /** `home` is the company's home currency, which picks the region an unlabelled file reads in. */
  options: {
    readonly decimalMark?: "." | "," | undefined;
    readonly precheck?: boolean;
    readonly home?: string;
    /** Whose own statement it is stands by, and is asked what it leaves open. */
    readonly own?: OwnSaid;
  } = {},
): Promise<FileOutcome> => {
  const home = options.home ?? AVALON_DEFAULT_HOME_CURRENCY;
  if (bytes.byteLength > STATEMENT_CAPS.bytes)
    return {
      _tag: "unreadable",
      reason: "The file is larger than Avalon Flow reads as a statement (25 MB).",
    };
  const format = formatOf(bytes);
  if (format === undefined)
    return {
      _tag: "unreadable",
      reason: "This isn't a statement file Avalon Flow reads: send a PDF, CSV, XLS or XLSX.",
    };
  const read = await linesOf(
    format,
    bytes,
    password,
    options.precheck !== false,
    options.own !== undefined,
  ).catch((error: unknown) => {
    if (isTooLarge(error)) return tooLarge(error.reason);
    throw error;
  });
  if (!Array.isArray(read)) return read as Failure;
  const pageLines = format === "pdf" ? (read as ReadonlyArray<ReadonlyArray<Line>>) : undefined;
  const lines =
    pageLines === undefined
      ? (read as ReadonlyArray<Line>)
      : pageLines.flatMap((page, i) => {
          // Letterheads before a repeated heading aren't continuations of the previous payment.
          const start = i === 0 ? 0 : (findHeader(page)?.at ?? 0);
          return start &&
            !page
              .slice(0, start)
              .some(
                (line) =>
                  isDated(lineText(line).trimStart()) || /balance|\d[.,]\d/i.test(lineText(line)),
              )
            ? page.slice(start)
            : page;
        });
  const { own } = options;
  const header = findHeader(lines);
  const head = lines.slice(0, header?.at).map(lineText).join("\n");
  const named = currenciesOfRows(lines, head);
  if (named.length > 1)
    return {
      _tag: "unreadable",
      reason: `Its lines are in more than one currency (${named.join(", ")}). Choose a file with one.`,
    };
  // A Currency column every row agrees on outranks the text.
  const column = named[0] ?? null;
  const found =
    column !== null
      ? currencyIn(`Currency ${column}`, home)
      : currencyIn(head, home, header && lineText(lines[header.at]!));
  if ("refused" in found) return { _tag: "unreadable", reason: found.refused };
  // Asked before an amount is read: how many decimals it has goes by the currency.
  const isOpen = found.isByName === true || found.choose !== undefined;
  if (own !== undefined && header !== undefined && isOpen && own.currency === undefined)
    return {
      _tag: "asks",
      ask: {
        about: "currency",
        seen: found.isByName === true ? [found.currency] : (found.seen ?? []).slice(0, 20),
      },
    };
  const said = isOpen && own?.currency !== undefined ? { currency: own.currency } : found;
  const reading = {
    currency: said.currency,
    decimalMark: options.decimalMark,
    dateOrder: statementRegion(head, home).dateOrder,
    ...(own === undefined ? {} : { asks: { dates: own.dates, way: own.way } }),
  };
  const parsed = readTable(lines, reading);
  const table =
    parsed._tag === "read" && "choose" in said && said.choose !== undefined
      ? { ...parsed, statement: { ...parsed.statement, currencyChoice: said.choose } }
      : parsed;
  if (table._tag === "asks") return table;
  if (table._tag === "no_table")
    return {
      _tag: "unreadable",
      reason:
        format === "pdf" && !table.hold
          ? table.reason + " Download it from the bank as CSV or Excel."
          : table.reason,
    };
  if (table.statement.rows.length > STATEMENT_CAPS.rows)
    return {
      _tag: "unreadable",
      reason: `The statement has more than ${STATEMENT_CAPS.rows} rows.`,
    };
  return {
    _tag: "read",
    statement: table.statement,
  };
};

/** Any PDF's text layer as laid-out pages, or why there is none. */
export type PdfText =
  | { readonly _tag: "text"; readonly pages: ReadonlyArray<string> }
  | Extract<FileOutcome, { _tag: "needs_password" | "scanned" | "unreadable" }>;
/**
 * Total characters kept across pages for mail, chat and Files: fits a real 300-page document
 * (~2,150 chars/page) while keeping `guardMailText` under ~90 ms even on worst-case text.
 */
const PDF_TEXT_CHARS = 650_000;
/** Runs only in the reader process: everyone else calls `readPdfText`. */
export const readPdfPages = async (
  bytes: Uint8Array,
  maxChars: number = PDF_TEXT_CHARS,
): Promise<PdfText> => {
  if (bytes.byteLength > STATEMENT_CAPS.bytes)
    return { _tag: "unreadable", reason: "The PDF is larger than 25 MB." };
  if (!startsWith(bytes, PDF)) return { _tag: "unreadable", reason: "This isn't a PDF." };
  const pages: Array<string> = [];
  let total = 0;
  const read = await pdfLines(bytes, undefined, true, (lines, numPages) => {
    const text = pageText(lines);
    if (total + text.length <= maxChars) {
      pages.push(text);
      total += text.length;
      return false;
    }
    const leftPages = numPages - pages.length;
    if (pages.length === 0) {
      let cutAt = Math.max(0, maxChars);
      if (cutAt > 0 && cutAt < text.length) {
        const last = text.charCodeAt(cutAt - 1);
        if (last >= 0xd800 && last <= 0xdbff) cutAt -= 1;
      }
      const rest =
        numPages > 1
          ? `the rest of page 1 and ${numPages - 1} more ${numPages - 1 === 1 ? "page were" : "pages were"} left out`
          : "the rest of this PDF was left out";
      pages.push(`${text.slice(0, cutAt)}\n\n[Text limit reached: ${rest}.]`);
    } else {
      pages[pages.length - 1] = `${pages[pages.length - 1]}\n\n[Text limit reached: ${
        leftPages === 1 ? "1 more page was" : `${leftPages} more pages were`
      } left out.]`;
    }
    return true;
  }).catch((error: unknown) => {
    if (isTooLarge(error)) return tooLarge(error.reason);
    throw error;
  });
  if ("_tag" in read)
    return read._tag === "needs_password" || read._tag === "scanned" || read._tag === "unreadable"
      ? read
      : { _tag: "unreadable", reason: "The PDF couldn't be opened; it may be damaged." };
  return { _tag: "text", pages };
};

// Helvetica's average advance at a statement's usual 8 to 9 points, so columns line up as text.
const POINTS_PER_CHARACTER = 4;
/** A page as text: each line's cells at their columns, so a reader can tell the columns apart. */
const pageText = (lines: ReadonlyArray<Line>) => {
  const text = lines.map((line) => {
    let out = "";
    for (const cell of line) {
      if (cell.text === "") continue;
      const column = Math.min(
        STATEMENT_CAPS.columns,
        Math.max(0, Math.round((cell.x ?? 0) / POINTS_PER_CHARACTER)),
      );
      out += " ".repeat(Math.max(out === "" ? 0 : 1, column - out.length)) + cell.text;
    }
    return out.trimEnd();
  });
  return text.join("\n");
};

type Failure = Exclude<FileOutcome, { _tag: "read" }>;

const linesOf = async (
  format: StatementFormat,
  bytes: Uint8Array,
  password: string | undefined,
  precheck: boolean,
  isOwn = false,
): Promise<ReadonlyArray<Line> | ReadonlyArray<ReadonlyArray<Line>> | Failure> =>
  format === "pdf"
    ? pdfLines(bytes, password, precheck)
    : format === "xlsx"
      ? linesIn(await xlsxTabs(bytes), isOwn)
      : format === "xls"
        ? linesIn(xlsTabs(bytes), isOwn)
        : format === "html"
          ? htmlLines(decodeText(bytes))
          : delimitedLines(decodeText(bytes));

const linesIn = async (tabs: ReadonlyArray<Tab> | Failure, isOwn: boolean) =>
  Array.isArray(tabs) ? statementLines(tabs as ReadonlyArray<Tab>, isOwn) : (tabs as Failure);

// pdf.js reports a missing or wrong password with these codes (`PasswordResponses`).
const NEED_PASSWORD = 1;
const INCORRECT_PASSWORD = 2;

/** A PDF's text, as lines of positioned cells per page, top to bottom. */
const pdfLines = async (
  bytes: Uint8Array,
  password: string | undefined,
  precheck: boolean,
  stopAfter?: (lines: ReadonlyArray<Line>, numPages: number) => boolean,
): Promise<ReadonlyArray<ReadonlyArray<Line>> | Failure> => {
  const bomb = precheck ? inflatedTooFar(bytes) : undefined;
  if (bomb !== undefined) return tooLarge(bomb);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js runs its worker in this thread, from this global; bundled, its own path to it is gone.
  Reflect.set(globalThis, "pdfjsWorker", await import("pdfjs-dist/legacy/build/pdf.worker.mjs"));
  // Text only: no fonts, CMaps, wasm decoders or fetches, which a statement's text never needs.
  // pdf.js 6 has no eval path left to turn off (`isEvalSupported` is gone).
  const task = pdfjs.getDocument({
    // pdf.js takes ownership of the buffer it is given, so it reads a copy.
    data: new Uint8Array(bytes),
    ...(password === undefined ? {} : { password }),
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    stopAtErrors: false,
    useWorkerFetch: false,
    useWasm: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  });
  try {
    const document = await task.promise;
    if (document.numPages > STATEMENT_CAPS.pages)
      return { _tag: "unreadable", reason: `The PDF has more than ${STATEMENT_CAPS.pages} pages.` };
    const budget = cellBudget();
    const pages: Array<Array<Line>> = [];
    let characters = 0;
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      const items = content.items.flatMap((item) =>
        "str" in item && item.str.trim() !== ""
          ? [
              {
                text: item.str,
                x: item.transform[4] as number,
                y: item.transform[5] as number,
                width: item.width,
              },
            ]
          : [],
      );
      // What was typed into a form's fields stands apart from the page's own text.
      const typed: typeof items = [];
      for (const field of await page.getAnnotations()) {
        const value: unknown = field.fieldValue;
        const said =
          field.fieldType === "Btn" ? (field.checkBox && value !== "Off" ? "[x]" : "") : value;
        const text = (Array.isArray(said) ? said.join(", ") : typeof said === "string" ? said : "")
          .replaceAll(/\s+/g, " ")
          .trim();
        if (text === "" || field.hidden === true) continue;
        const [x, bottom, right, top] = field.rect as [number, number, number, number];
        const beside = items.find((item) => item.y >= bottom - 2 && item.y <= top);
        typed.push({ text, x, y: beside?.y ?? bottom + 3, width: right - x });
      }
      items.push(...typed);
      characters += items.reduce((sum, item) => sum + item.text.trim().length, 0);
      const lines: Array<Line> = [];
      for (const line of groupLines(items)) {
        budget.line();
        budget.cells(line.length);
        lines.push(line);
      }
      page.cleanup();
      if (stopAfter !== undefined) {
        if (stopAfter(lines, document.numPages)) break;
      } else pages.push(lines);
    }
    if (characters < 20) return { _tag: "scanned", pages: document.numPages };
    return pages;
  } catch (error) {
    const code =
      typeof error === "object" && error !== null ? Reflect.get(error, "code") : undefined;
    const name =
      typeof error === "object" && error !== null ? Reflect.get(error, "name") : undefined;
    if (name === "PasswordException" && code === NEED_PASSWORD) return { _tag: "needs_password" };
    if (name === "PasswordException" && code === INCORRECT_PASSWORD)
      return { _tag: "wrong_password" };
    if (isTooLarge(error)) return tooLarge(error.reason);
    if (outOfMemory(error)) return tooLarge(TOO_LARGE);
    return { _tag: "unreadable", reason: "The PDF couldn't be opened; it may be damaged." };
  } finally {
    await task.destroy();
  }
};

type Item = {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
};

/** Items on one baseline (within a few points) are a line; pieces that touch are one cell. */
const groupLines = (items: ReadonlyArray<Item>): ReadonlyArray<Line> => {
  const sorted = items.toSorted((left, right) => right.y - left.y || left.x - right.x);
  const rows: Array<Array<Item>> = [];
  for (const item of sorted) {
    const row = rows.at(-1);
    if (row !== undefined && Math.abs(row[0]!.y - item.y) <= 2.5) row.push(item);
    else rows.push([item]);
  }
  return rows.map((row) => {
    const cells: Array<{ text: string; x: number; right: number }> = [];
    for (const item of row.toSorted((left, right) => left.x - right.x)) {
      const last = cells.at(-1);
      const gap = last === undefined ? Infinity : item.x - last.right;
      // Only pieces that touch are one word: a cell beside another stays its own, for its column.
      if (last !== undefined && gap > -0.6 && gap < 0.6) {
        last.text += item.text;
        last.right = Math.max(last.right, item.x + item.width);
      } else cells.push({ text: item.text, x: item.x, right: item.x + item.width });
    }
    return cells.slice(0, LINE_CAPS.width).map((cell) => ({ ...cell, text: cell.text.trim() }));
  });
};

/** A parser for one part's text as it streams in, tags without their prefix. */
const xml = (on: {
  readonly open?: (name: string, attributes: Record<string, string>) => void;
  readonly text?: (text: string) => void;
  readonly close?: (name: string) => void;
}) => {
  const parser = new SaxesParser({ xmlns: false });
  let phonetic = false;
  parser.on("opentag", (tag) => {
    const name = tag.name.replace(/^\w+:/, "");
    if (name === "rPh") phonetic = true;
    on.open?.(
      name,
      Object.fromEntries(
        Object.entries(tag.attributes).map(([key, value]) => [key, String(value)]),
      ),
    );
  });
  // Both inline and shared strings may include a phonetic guide after the visible text.
  parser.on("text", (value) => {
    if (!phonetic) on.text?.(value);
  });
  parser.on("closetag", (tag) => {
    const name = tag.name.replace(/^\w+:/, "");
    if (name === "rPh") phonetic = false;
    on.close?.(name);
  });
  return parser;
};

/** A cell reference's column from 0, up to XFD; `undefined` past it or when it names none. */
const columnIndex = (reference: string) => {
  const letters = /^[A-Z]{1,3}(?=\d|$)/.exec(reference)?.[0];
  if (letters === undefined) return undefined;
  const index = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  return index < 16_384 ? index : undefined;
};

/** Puts a cell in its column; a row holds no cells past `LINE_CAPS.width`, padding counted. */
const place = (
  row: Array<Cell>,
  column: number,
  cell: Cell,
  budget: ReturnType<typeof cellBudget>,
) => {
  if (column >= LINE_CAPS.width) return;
  if (column < row.length) {
    row[column] = cell;
    return;
  }
  budget.cells(column - row.length + 1);
  while (row.length < column) row.push(EMPTY_CELL);
  row.push(cell);
};

/** An XLSX's sheets, once Avalon has checked it is only a document. */
const xlsxTabs = async (bytes: Uint8Array): Promise<ReadonlyArray<Tab> | Failure> => {
  const problem = await officeProblem("xlsx", bytes);
  if (problem !== undefined)
    return {
      _tag: "unreadable",
      reason: `Avalon Flow doesn't open this spreadsheet: it ${problem}.`,
    };
  return openTabs(bytes).catch((error: unknown) => {
    if (isTooLarge(error)) throw error;
    return { _tag: "unreadable", reason: "The spreadsheet couldn't be read." } as const;
  });
};

/** The sheets in the order their tabs stand, each streamed from its part when it is read. */
const openTabs = async (bytes: Uint8Array): Promise<ReadonlyArray<Tab>> => {
  const zip = openZip(bytes);
  const parse = async (name: string, on: Parameters<typeof xml>[0]) => {
    const part = zip.parts.find((one) => one.name === name);
    if (part === undefined) return;
    const parser = xml(on);
    await zip.stream(part, (text) => parser.write(text));
    parser.close();
  };
  const strings: Array<string> = [];
  let current: string | undefined;
  let inText = false;
  await parse("xl/sharedStrings.xml", {
    open: (name) => {
      if (name === "si") current = "";
      if (name === "t") inText = true;
    },
    text: (value) => {
      if (inText && current !== undefined && current.length < 4_000) current += value;
    },
    close: (name) => {
      if (name === "t") inText = false;
      if (name === "si") {
        if (strings.length >= LINE_CAPS.cells)
          throw new TooLarge({ reason: "The spreadsheet has far more text than a statement." });
        strings.push(current ?? "");
        current = undefined;
      }
    },
  });
  const codes = new Map<number, string>();
  const styles: Array<number> = [];
  let inStyles = false;
  await parse("xl/styles.xml", {
    open: (name, attributes) => {
      if (name === "numFmt") codes.set(Number(attributes.numFmtId), attributes.formatCode ?? "");
      if (name === "cellXfs") inStyles = true;
      if (name === "xf" && inStyles) styles.push(Number(attributes.numFmtId ?? 0));
    },
    close: (name) => {
      if (name === "cellXfs") inStyles = false;
    },
  });
  let from1904 = false;
  const tabs: Array<{ readonly name: string; readonly id: string }> = [];
  await parse("xl/workbook.xml", {
    open: (name, attributes) => {
      if (name === "workbookPr") from1904 = /^(?:1|true)$/.test(attributes.date1904 ?? "");
      if (name === "sheet" && (attributes.state ?? "visible") === "visible")
        tabs.push({ name: attributes.name ?? "", id: attributes["r:id"] ?? "" });
    },
  });
  const targets = new Map<string, string>();
  await parse("xl/_rels/workbook.xml.rels", {
    open: (name, attributes) => {
      if (name === "Relationship")
        targets.set(attributes.Id ?? "", (attributes.Target ?? "").replace(/^\/?(?:xl\/)?/, "xl/"));
    },
  });
  const parts = zip.parts
    .map((part) => part.name)
    .filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name))
    .toSorted(
      (left, right) => Number(/\d+/.exec(left)?.[0] ?? 0) - Number(/\d+/.exec(right)?.[0] ?? 0),
    );
  const read = async (name: string) => {
    const budget = cellBudget();
    const lines: Array<Array<Cell>> = [];
    let row: Array<Cell> = [];
    let cell:
      | {
          column: number | undefined;
          type: string;
          style: number;
          value: string;
          isFormula: boolean;
        }
      | undefined;
    let inValue = false;
    await parse(name, {
      open: (tag, attributes) => {
        if (tag === "row") row = [];
        if (tag === "c")
          cell = {
            // A cell without a reference follows the one before it.
            column: attributes.r === undefined ? row.length : columnIndex(attributes.r),
            type: attributes.t ?? "n",
            style: Number(attributes.s ?? 0),
            value: "",
            isFormula: false,
          };
        if (tag === "f" && cell !== undefined) cell.isFormula = true;
        if (tag === "v" || tag === "t") inValue = true;
      },
      text: (value) => {
        if (inValue && cell !== undefined && cell.value.length < 4_000) cell.value += value;
      },
      close: (tag) => {
        if (tag === "v" || tag === "t") inValue = false;
        if (tag === "c" && cell !== undefined) {
          const text = cell.type === "s" ? (strings[Number(cell.value)] ?? "") : cell.value;
          const number = cell.type === "n" && cell.value !== "" ? Number(cell.value) : undefined;
          const finite = number !== undefined && Number.isFinite(number);
          // A saved result that is blank is text (`str`); one never worked out has no type.
          const isUnsaved = cell.isFormula && cell.value === "" && cell.type !== "str";
          if (cell.column !== undefined)
            place(
              row,
              cell.column,
              finite
                ? {
                    text: sheetNumber(number),
                    serial: from1904 ? number + DAYS_1904 : number,
                    shown: shownNumber(
                      number,
                      formatCode(styles[cell.style] ?? 0, codes),
                      from1904,
                    ),
                  }
                : cell.type === "b"
                  ? { text, shown: text === "1" ? "Yes" : "No" }
                  : cell.type === "e"
                    ? { text, shown: "" }
                    : isUnsaved
                      ? { text, unsaved: true }
                      : { text },
              budget,
            );
          cell = undefined;
        }
        if (tag === "row") {
          budget.line();
          lines.push(row);
        }
      },
    });
    return lines;
  };
  const named = tabs.flatMap(({ name, id }) => {
    const part = targets.get(id);
    return part !== undefined && parts.includes(part) ? [{ name, read: () => read(part) }] : [];
  });
  return named.length > 0 ? named : parts.map((part) => ({ name: "", read: () => read(part) }));
};

// An old binary .xls: a compound file holding a BIFF8 workbook stream. Only cell values are read.
const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;

/** The "Workbook" stream of a compound file, or a failure. */
const workbookStream = (bytes: Uint8Array): Uint8Array | undefined => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 512) return undefined;
  const sectorShift = view.getUint16(30, true);
  if ((sectorShift !== 9 && sectorShift !== 12) || view.getUint16(32, true) !== 6) return undefined;
  const sectorSize = 1 << sectorShift;
  const miniSize = 64;
  const sectors = Math.floor((bytes.byteLength - 512) / sectorSize);
  const fatCount = view.getUint32(44, true);
  // Every FAT sector is a sector of this file; a header claiming more is not a workbook.
  if (fatCount > sectors) return undefined;
  const firstDir = view.getUint32(48, true);
  const miniCutoff = view.getUint32(56, true);
  const firstMiniFat = view.getUint32(60, true);
  let difatSector = view.getUint32(68, true);
  const sectorAt = (id: number) => 512 + id * sectorSize;
  const fatSectors: Array<number> = [];
  for (let at = 76; at < 512 && fatSectors.length < fatCount; at += 4)
    fatSectors.push(view.getUint32(at, true));
  const difatSeen = new Set<number>();
  while (difatSector !== ENDOFCHAIN && difatSector !== FREESECT && fatSectors.length < fatCount) {
    if (difatSeen.has(difatSector) || difatSector >= sectors) return undefined;
    difatSeen.add(difatSector);
    for (let at = 0; at < sectorSize - 4 && fatSectors.length < fatCount; at += 4)
      fatSectors.push(view.getUint32(sectorAt(difatSector) + at, true));
    difatSector = view.getUint32(sectorAt(difatSector) + sectorSize - 4, true);
  }
  const fat: Array<number> = [];
  if (new Set(fatSectors).size !== fatSectors.length) return undefined;
  for (const sector of fatSectors) {
    if (sector >= sectors) return undefined;
    for (let at = 0; at < sectorSize; at += 4)
      fat.push(view.getUint32(sectorAt(sector) + at, true));
  }
  /** A sector chain, each of its `count` sectors once: a cycle or a sector past the end fails. */
  const chain = (start: number, table: ReadonlyArray<number>, count: number) => {
    const ids: Array<number> = [];
    const seen = new Set<number>();
    for (let id = start; id !== ENDOFCHAIN && id !== FREESECT; id = table[id] ?? ENDOFCHAIN) {
      if (id >= count || seen.has(id)) return undefined;
      seen.add(id);
      ids.push(id);
    }
    return ids;
  };
  const read = (start: number, size: number) => {
    const ids = chain(start, fat, sectors);
    if (ids === undefined) return undefined;
    const out = new Uint8Array(ids.length * sectorSize);
    for (const [index, id] of ids.entries())
      out.set(bytes.subarray(sectorAt(id), sectorAt(id) + sectorSize), index * sectorSize);
    return out.subarray(0, Math.min(size, out.length));
  };
  const directory = read(firstDir, Number.MAX_SAFE_INTEGER);
  if (directory === undefined) return undefined;
  const dir = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  type DirEntry = { name: string; type: number; start: number; size: number };
  const entries: Array<DirEntry> = [];
  for (let at = 0; at + 128 <= directory.length; at += 128) {
    const nameLength = dir.getUint16(at + 64, true);
    const name = new TextDecoder("utf-16le").decode(
      directory.subarray(at, at + Math.max(0, Math.min(nameLength, 64) - 2)),
    );
    entries.push({
      name,
      type: directory[at + 66]!,
      start: dir.getUint32(at + 116, true),
      size: dir.getUint32(at + 120, true),
    });
  }
  const root = entries.find((entry) => entry.type === 5);
  const book = entries.find(
    (entry) => entry.type === 2 && (entry.name === "Workbook" || entry.name === "Book"),
  );
  if (root === undefined || book === undefined) return undefined;
  if (book.size >= miniCutoff) return read(book.start, book.size);
  const miniStream = read(root.start, root.size);
  const miniFatBytes = read(firstMiniFat, Number.MAX_SAFE_INTEGER);
  if (miniStream === undefined || miniFatBytes === undefined) return undefined;
  const miniView = new DataView(
    miniFatBytes.buffer,
    miniFatBytes.byteOffset,
    miniFatBytes.byteLength,
  );
  const miniFat = Array.from({ length: miniFatBytes.length / 4 }, (_, index) =>
    miniView.getUint32(index * 4, true),
  );
  const ids = chain(book.start, miniFat, Math.floor(miniStream.length / miniSize));
  if (ids === undefined) return undefined;
  const out = new Uint8Array(ids.length * miniSize);
  for (const [index, id] of ids.entries())
    out.set(miniStream.subarray(id * miniSize, (id + 1) * miniSize), index * miniSize);
  return out.subarray(0, book.size);
};

/** The sheets of a BIFF8 workbook and their cell values. */
const xlsTabs = (bytes: Uint8Array): ReadonlyArray<Tab> | Failure => {
  const stream = workbookStream(bytes);
  if (stream === undefined) return { _tag: "unreadable", reason: "The XLS file couldn't be read." };
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  type Record = { readonly type: number; readonly data: Uint8Array };
  const records: Array<Record> = [];
  for (let at = 0; at + 4 <= stream.length;) {
    const type = view.getUint16(at, true);
    const length = view.getUint16(at + 2, true);
    if (at + 4 + length > stream.length) break;
    records.push({ type, data: stream.subarray(at + 4, at + 4 + length) });
    at += 4 + length;
  }
  const strings = sharedStrings(records);
  const sheets: Array<Map<number, Map<number, Cell>>> = [];
  let sheet: Map<number, Map<number, Cell>> | undefined;
  let pendingFormula: { row: number; column: number } | undefined;
  const budget = cellBudget();
  const set = (row: number, column: number, cell: Cell) => {
    if (sheet === undefined || column >= LINE_CAPS.width) return;
    budget.cells(1);
    const cells = sheet.get(row) ?? new Map<number, Cell>();
    cells.set(column, cell);
    sheet.set(row, cells);
  };
  const codes = new Map<number, string>();
  const styles: Array<number> = [];
  const names: Array<string> = [];
  let from1904 = false;
  const number = (value: number, style: number) => ({
    text: sheetNumber(value),
    serial: from1904 ? value + DAYS_1904 : value,
    shown: shownNumber(value, formatCode(styles[style] ?? 0, codes), from1904),
  });
  const readRecord = (record: Record) => {
    const data = new DataView(record.data.buffer, record.data.byteOffset, record.data.byteLength);
    const u16 = (at: number) => data.getUint16(at, true);
    switch (record.type) {
      case 0x0809: // BOF: a worksheet's begins its cells.
        if (record.data.length >= 4 && u16(2) === 0x0010) {
          sheet = new Map();
          sheets.push(sheet);
        } else sheet = undefined;
        break;
      case 0x0022: // DATEMODE
        from1904 = u16(0) === 1;
        break;
      case 0x041e: // FORMAT
        codes.set(u16(0), unicodeString(record.data, 2, u16(2), true).text);
        break;
      case 0x00e0: // XF
        styles.push(u16(2));
        break;
      case 0x0085: // BOUNDSHEET, only for worksheets: a chart's has no cells.
        if (record.data[5] === 0)
          names.push(unicodeString(record.data, 7, record.data[6]!, false).text);
        break;
      case 0x00fd: // LABELSST
        set(u16(0), u16(2), { text: strings[data.getUint32(6, true)] ?? "" });
        break;
      case 0x0204: {
        // LABEL
        const read = unicodeString(record.data, 6, u16(6), true);
        set(u16(0), u16(2), { text: read.text });
        break;
      }
      case 0x0203: // NUMBER
        set(u16(0), u16(2), number(data.getFloat64(6, true), u16(4)));
        break;
      case 0x027e: // RK
        set(u16(0), u16(2), number(rk(data.getUint32(6, true)), u16(4)));
        break;
      case 0x00bd: {
        // MULRK
        const last = u16(record.data.length - 2);
        for (
          let column = u16(2), at = 4;
          column <= last && at + 6 <= record.data.length - 2;
          column += 1, at += 6
        )
          set(u16(0), column, number(rk(data.getUint32(at + 2, true)), u16(at)));
        break;
      }
      case 0x0006: {
        // FORMULA: its cached result; a string result follows in a STRING record.
        const row = u16(0);
        const column = u16(2);
        if (u16(12) === 0xffff) {
          if (record.data[6] === 0) pendingFormula = { row, column };
        } else set(row, column, number(data.getFloat64(6, true), u16(4)));
        break;
      }
      case 0x0207: // STRING
        if (pendingFormula !== undefined) {
          set(pendingFormula.row, pendingFormula.column, {
            text: unicodeString(record.data, 0, u16(0), true).text,
          });
          pendingFormula = undefined;
        }
        break;
    }
  };
  for (const record of records) {
    try {
      readRecord(record);
    } catch (error) {
      // A record shorter than its type needs is skipped, as Excel skips one it can't read.
      if (!(error instanceof RangeError)) throw error;
    }
  }
  const asLines = (cells: Map<number, Map<number, Cell>>) => {
    const lines = cellBudget();
    return [...cells.keys()]
      .toSorted((left, right) => left - right)
      .map((row) => {
        lines.line();
        const line: Array<Cell> = [];
        for (const [column, cell] of [...cells.get(row)!].toSorted(
          ([left], [right]) => left - right,
        ))
          place(line, column, cell, lines);
        return line;
      });
  };
  return sheets.map((one, at) => ({
    name: names.length === sheets.length ? names[at]! : "",
    read: async () => asLines(one),
  }));
};

/** An RK number: a 30-bit integer or the top of a double, maybe divided by 100. */
const rk = (value: number) => {
  const hundredths = (value & 1) !== 0;
  let result: number;
  if ((value & 2) !== 0) result = value >> 2;
  else {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(4, value & 0xfffffffc, true);
    result = buffer.getFloat64(0, true);
  }
  return hundredths ? result / 100 : result;
};

/** A BIFF8 string of `count` characters at `at`: a flags byte, then 8- or 16-bit characters. */
const unicodeString = (data: Uint8Array, at: number, count: number, lengthFirst: boolean) => {
  let offset = lengthFirst ? at + 2 : at;
  const flags = data[offset] ?? 0;
  offset += 1;
  let runs = 0;
  let ext = 0;
  if ((flags & 0x08) !== 0) {
    runs = (data[offset] ?? 0) | ((data[offset + 1] ?? 0) << 8);
    offset += 2;
  }
  if ((flags & 0x04) !== 0) {
    ext = new DataView(data.buffer, data.byteOffset + offset, 4).getUint32(0, true);
    offset += 4;
  }
  const wide = (flags & 0x01) !== 0;
  const length = count * (wide ? 2 : 1);
  const chars = data.subarray(offset, offset + length);
  const text = wide
    ? new TextDecoder("utf-16le").decode(chars)
    : new TextDecoder("latin1").decode(chars);
  return { text, end: offset + length + runs * 4 + ext };
};

/** The shared string table, read across its CONTINUE records, which restart a string's flags. */
const sharedStrings = (
  records: ReadonlyArray<{ readonly type: number; readonly data: Uint8Array }>,
) => {
  const index = records.findIndex((record) => record.type === 0x00fc);
  if (index === -1) return [];
  const segments = [records[index]!.data];
  for (const record of records.slice(index + 1)) {
    if (record.type !== 0x003c) break;
    segments.push(record.data);
  }
  const strings: Array<string> = [];
  let segment = 0;
  let at = 8;
  const unique = new DataView(segments[0]!.buffer, segments[0]!.byteOffset + 4, 4).getUint32(
    0,
    true,
  );
  const byte = () => {
    while (segment < segments.length && at >= segments[segment]!.length) {
      segment += 1;
      at = 0;
    }
    return segments[segment]?.[at++] ?? 0;
  };
  for (let n = 0; n < unique && segment < segments.length; n += 1) {
    const count = byte() | (byte() << 8);
    let flags = byte();
    const runs = (flags & 0x08) !== 0 ? byte() | (byte() << 8) : 0;
    const ext = (flags & 0x04) !== 0 ? byte() | (byte() << 8) | (byte() << 16) | (byte() << 24) : 0;
    let text = "";
    for (let read = 0; read < count; read += 1) {
      if (segment < segments.length && at >= segments[segment]!.length) {
        segment += 1;
        at = 0;
        flags = (flags & ~0x01) | (byte() & 0x01);
      }
      text += String.fromCharCode((flags & 0x01) !== 0 ? byte() | (byte() << 8) : byte());
    }
    for (let skip = 0; skip < runs * 4 + ext; skip += 1) byte();
    strings.push(text);
  }
  return strings;
};
