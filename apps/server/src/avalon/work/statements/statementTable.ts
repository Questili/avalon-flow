import * as Schema from "effect/Schema";

import {
  AVALON_CURRENCY_CODES,
  AVALON_FIGURE,
  AVALON_MONEY_MARK,
  AVALON_MONEY_WORD,
  avalonWrittenWith,
  avalonFigure,
  avalonScaleMinor,
} from "@t3tools/contracts/avalonCurrency";
import { addDays } from "../../dayText.ts";
import { currencyDigits, formatMoney, isCurrency } from "../money.ts";
import {
  bankIn,
  type DateOrder,
  dateOrderSaid,
  likelyCurrencies,
  regionNamedIn,
} from "./statementRegion.ts";

/**
 * A bank or card statement read from its table: whatever the file was, it arrives here as lines
 * of cells, with x positions when it came from a PDF page. Columns are found from the header's
 * words, not from any one bank's layout, and the totals are checked against the balances given.
 */

export type Cell = {
  readonly text: string;
  /** Left and right edges on the page, for PDF lines; absent for spreadsheet and CSV cells. */
  readonly x?: number;
  readonly right?: number;
  /** A spreadsheet's own number, kept so a date stored as a serial reads as that date. */
  readonly serial?: number;
  /** A formula the file holds no result of: not the same as an empty cell. */
  readonly unsaved?: true;
  /** What the sheet shows, where that isn't `text`: a day, 18%, Yes. */
  readonly shown?: string;
};
export type Line = ReadonlyArray<Cell>;

export type Direction = "debit" | "credit";
export type StatementRow = {
  /** Its place in the statement, from 0: two identical rows on one day stay two. */
  readonly index: number;
  readonly date: string;
  readonly description: string;
  readonly reference: string | null;
  readonly amountMinor: number;
  readonly direction: Direction;
  readonly balanceMinor: number | null;
  /** A card's foreign spend as the narration gives it: the amount charged in that currency. */
  readonly foreign: { readonly currency: string; readonly amountMinor: number } | null;
  /** Who was paid, where the file has a column for it; read for a person's own statement only. */
  readonly payee?: string;
};
export type BalanceCheck =
  | { readonly status: "adds_up"; readonly line: string }
  | { readonly status: "off"; readonly line: string }
  | { readonly status: "unchecked"; readonly line: string };
export type Statement = {
  readonly kind: "account" | "card";
  readonly bank: string | null;
  /** The account's or card's last four digits, when the statement states them. */
  readonly account: string | null;
  readonly currency: string;
  readonly openingMinor: number | null;
  readonly closingMinor: number | null;
  readonly rows: ReadonlyArray<StatementRow>;
  readonly check: BalanceCheck;
  /** The file doesn't prove its currency: read in `currency`, the owner picks one of these. */
  readonly currencyChoice?: ReadonlyArray<string>;
  /** How many possible payments had no readable day or amount. */
  readonly left?: number;
  /** Its own balances contradict each other: those are null here, and `check` is "unchecked". */
  readonly balancesDiffer?: true;
};
/** Also with a year of two digits before the month and the day, which a person can say of their own. */
export type DayOrder = DateOrder | "ymd";
/** What only a person can say of their file, when nothing in it does. */
export type StatementAsk =
  /** `seen`: every currency the file has a mark of. */
  | { readonly about: "currency"; readonly seen: ReadonlyArray<string> }
  /** One of its days, as printed, and the orders it can be in. */
  | { readonly about: "dates"; readonly text: string; readonly orders: ReadonlyArray<DayOrder> }
  /** One of its lines, as printed: money paid, or money back. */
  | { readonly about: "way"; readonly text: string };
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/** Whether a sum of minor units is still a number Avalon keeps exactly. */
const isExact = (value: bigint) => value <= SAFE && value >= -SAFE;
const TOO_LARGE =
  "Its figures run past what Avalon Flow can add up exactly, so it couldn't check them. Send a shorter period.";
const BALANCES_DIFFER =
  "The balances in this statement don't agree. Check the amounts, and which came in or went out, before importing.";
const NOT_ENOUGH = {
  status: "unchecked",
  line: "There aren't enough balances to check the statement's totals.",
} as const;
const NO_WAY = "The balances don't show which amounts are purchases. Check the payment directions.";
export type TableResult =
  | { readonly _tag: "read"; readonly statement: Statement }
  | { readonly _tag: "asks"; readonly ask: StatementAsk }
  | { readonly _tag: "no_table"; readonly reason: string; readonly hold?: boolean };

type Role =
  | "date"
  | "valueDate"
  | "description"
  | "payee"
  | "reference"
  | "debit"
  | "credit"
  | "amount"
  | "drcr"
  | "currency"
  | "balance";

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Headings banks print beside the English ones `roleOf` knows, whole, without accents, punctuation
 * or what stands in brackets.
 */
const ABROAD = new Map<string, Role>(
  Object.entries({
    date: "buchungstag|buchungsdatum|buchung|datum|belegdatum|umsatzdatum|fecha|fecha operacion|fecha de operacion|f operacion|fecha contable|data|data operazione|data contabile|data mov|data movimento|data do movimento|data lancamento|data do lancamento|date operation|date d operation|date de l operation|date comptable|date de comptabilisation|boekdatum|transactiedatum|bokforingsdag|transaktionsdag|transaktionsdatum|data operacji|data transakcji|日付|取引日|お取引日|利用日|ご利用日|年月日|交易日期|거래일|거래일자|거래일시|дата|датаоперации",
    valueDate:
      "wertstellung|wertstellungsdatum|valuta|valutadatum|date de valeur|date valeur|fecha valor|f valor|data valor|data valuta|rentedatum|valutadag|data waluty",
    description:
      "verwendungszweck|buchungstext|beschreibung|umsatztext|libelle|libelle operation|libelle de l operation|libelle simplifie|concepto|descripcion|descricao|historico|descrizione|causale|omschrijving|omschrijving 1|mededelingen|title|text|opis|opis operacji|opis transakcji|摘要|お取引内容|取引内容|内容|交易描述|적요|내용|описание|описаниеоперации",
    payee:
      "auftraggeber empfanger|empfanger|zahlungsempfanger|zahlungsempfanger in|beguenstigter zahlungspflichtiger|begunstigter zahlungspflichtiger|name zahlungsbeteiligter|handler|beneficiaire|commercant|beneficiario|comercio|establecimiento|estabelecimento|favorecido|naam omschrijving|naam tegenpartij|tegenpartij|naam|merchant|merchant name|payee|partner name|counterparty|counter party|name|odbiorca|nadawca odbiorca|kontrahent|mottagare|利用店名商品名|利用店名|ご利用店名|ご利用店名及び商品名|ご利用先|商户名称|가맹점|가맹점명",
    debit:
      "soll|lastschrift|ausgaben|belastung|cargo|cargos|debito|debitos|depenses|addebiti|dare|saida|saidas|uttag|obciazenia|お引出し|お引き出し|出金|出金金額|出金額|支払金額|支払い金額|お支払金額|利用金額|ご利用金額|支出|출금액|출금|이용금액|расход|списание",
    credit:
      "haben|gutschrift|einnahmen|abono|abonos|credito|creditos|recettes|accrediti|avere|entrada|entradas|insattning|uznania|お預入れ|お預け入れ|入金|入金金額|入金額|お預り金額|お預かり金額|預かり金額|收入|입금액|입금|приход|зачисление",
    amount:
      "betrag|umsatz|montant|montant de l operation|importe|valor|importo|bedrag|belopp|kwota|kwota operacji|金額|金额|거래금액|сумма|суммаоперации",
    balance:
      "saldo|saldo contabilistico|saldo contabile|saldo disponible|saldo disponivel|saldo na trn|saldo na mutatie|saldo po operacji|kontostand|solde|残高|差引残高|余额|잔액|거래후잔액|остаток|баланс",
    drcr: "af bij|soll haben|sens|debet credit|debito credito|credito debito",
  } satisfies Partial<Record<Role, string>>).flatMap(([role, said]) =>
    said.split("|").map((one) => [one, role as Role] as const),
  ),
);
/** A heading as `ABROAD` has it: "Montant (EUR)" is "montant", "出金金額(円)" is "出金金額". */
const headingOf = (text: string) => {
  const bare = text.replace(/[([\uFF08].*?[)\]\uFF09]/gu, " ");
  const said = words(bare);
  return said === "" ? bare.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") : said;
};

/** What a header cell names. Order matters: "Value Dt" is not the date, "Debit/Credit" not a debit. */
const roleOf = (text: string): Role | undefined => {
  const said = words(text);
  const abroad = ABROAD.get(headingOf(text));
  if (abroad !== undefined) return abroad;
  if (said === "" || said.length > 40) return undefined;
  if (CURRENCY_COLUMN.test(said)) return "currency";
  if (/\bbal(ance)?\b/.test(said)) return "balance";
  if (/^value (dt|date)\b/.test(said)) return "valueDate";
  if (/^(dr cr|cr dr|debit credit|credit debit|type|txn type|transaction type)$/.test(said))
    return "drcr";
  if (/withdrawal|\bdebit|^dr$|paid out|^debits?\b/.test(said)) return "debit";
  if (/deposit|\bcredit|^cr$|paid in/.test(said)) return "credit";
  if (/narration|description|particular|detail|remark/.test(said)) return "description";
  if (/\b(chq|cheque|ref|reference|utr|instrument)\b|transaction id|txn id/.test(said))
    return "reference";
  if (/\bdate\b|^txn dt$|^dt$/.test(said)) return "date";
  if (/\b(amount|amt)\b/.test(said)) return "amount";
  return undefined;
};

/** How each month's name starts, in English and the languages near it. */
const MONTHS = (
  "jan ene gen|feb fev|mar mrt maa|apr avr abr|may mai mei mag maj|jun juin giu|jul juil lug|" +
  "aug aou ago|sep set|oct okt out ott|nov|dec dez dic"
)
  .split("|")
  .map((names) => names.split(" "));
/** The month a name is of, from 1, or 0 for none. */
const monthOf = (name: string) => {
  const said = words(name);
  return MONTHS.findIndex((starts) => starts.some((start) => said.startsWith(start))) + 1;
};
const pad = (value: number) => String(value).padStart(2, "0");
const fullYear = (year: number) => (year < 100 ? 2000 + year : year);
const leap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number) =>
  month === 2 ? (leap(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
const validDay = (year: number, month: number, day: number) =>
  month < 1 || month > 12 || day < 1 || year < 1990 || year > 2200 || day > daysIn(year, month)
    ? undefined
    : `${year}-${pad(month)}-${pad(day)}`;

/** A spreadsheet day serial (1900 system, day 25569 is 1970-01-01) as a day. */
const fromSerial = (serial: number) => {
  if (!(serial > 30_000 && serial < 80_000)) return undefined;
  // Days since 1970 to a civil date (Howard Hinnant's algorithm).
  const z = Math.floor(serial) - 25_569 + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return validDay(yoe + era * 400 + (month <= 2 ? 1 : 0), month, day);
};

/**
 * A statement's date in `order` when it is all numbers ("03/04/2026"), or ISO, or with its month
 * named; a time after it is ignored. `statementDateOrder` says which order a statement uses.
 */
export const parseDay = (text: string, order: DayOrder, serial?: number): string | undefined => {
  if (serial !== undefined) return fromSerial(serial);
  const said = text.trim().replace(/\s+/g, " ");
  const iso = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:$|[T\s|,])/.exec(said);
  if (iso !== null) return validDay(Number(iso[1]), Number(iso[3]), Number(iso[4]));
  const numeric = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:$|[\s|,T])/.exec(said);
  if (numeric !== null) {
    const [first, second] = [Number(numeric[1]), Number(numeric[2])];
    if (order === "ymd")
      return numeric[3]!.length === 4
        ? undefined
        : validDay(fullYear(first), second, Number(numeric[3]));
    return order === "dmy"
      ? validDay(fullYear(Number(numeric[3])), second, first)
      : validDay(fullYear(Number(numeric[3])), first, second);
  }
  const spelled = /^(\d{4})(?:(\d{2})(\d{2})$|\s?年\s?(\d{1,2})\s?月\s?(\d{1,2})\s?日)/u.exec(said);
  if (spelled !== null)
    return validDay(
      Number(spelled[1]),
      Number(spelled[2] ?? spelled[4]),
      Number(spelled[3] ?? spelled[5]),
    );
  const named =
    /^(\d{1,2})(?:st|nd|rd|th|º)?[\s/.-]{0,2}(?:de )?(\p{L}{3,10})(?:\.? de)?[\s/.,-]*(\d{4}|\d{2})(?:$|[\s|,T])/iu.exec(
      said,
    );
  if (named !== null) {
    const month = monthOf(named[2]!);
    return month === 0 ? undefined : validDay(fullYear(Number(named[3])), month, Number(named[1]));
  }
  const monthFirst = /^(\p{L}{3,10})\.?\s(\d{1,2}),?\s(\d{4})(?:$|[\s|,T])/u.exec(said);
  if (monthFirst !== null) {
    const month = monthOf(monthFirst[1]!);
    return month === 0 ? undefined : validDay(Number(monthFirst[3]), month, Number(monthFirst[2]));
  }
  return undefined;
};

/** Whether a line starts with a date in either order: a row, not a narration's next line. */
export const isDated = (text: string) =>
  parseDay(text, "dmy") !== undefined || parseDay(text, "mdy") !== undefined;

export type ParsedAmount = {
  readonly minor: number;
  readonly negative: boolean;
  readonly marker: Direction | null;
  readonly conflictingSign?: true;
};
const MARK = `(?:r\\$|${AVALON_MONEY_MARK}|rs\\.?|kr\\.?|zł|kč|${[...AVALON_CURRENCY_CODES].join("|")})`;
const AMOUNT = new RegExp(
  String.raw`^(?<pre>[+-]|\()?\s*(?:${MARK}|c)?\s*(?<sign>[+-])?\s*(?<num>\d{1,3}(?:,\d{2,3})*(?:\.\d{1,3})?|\d+(?:\.\d{1,3})?)\s*(?:${MARK}\s*)?(?<post>\)|-)?\s*(?<mark>cr|dr|c|d)?\.?$`,
  "iu",
);
/** Thousands parted by a space or an apostrophe: "1 234,56", "1'234.56". */
const PARTED = /(?<=^\D{0,6}\d{1,3}(?:[ '’]\d{3})*)[ '’](?=\d{3}(?!\d))/gu;

/**
 * A decimal comma as `AMOUNT` reads it, a point: one comma and one or two digits ("12,00"), or
 * three-digit point groups before one ("1.234,56"). Anything else, and yen, stays as printed.
 */
const pointDecimal = (text: string, digits: number) =>
  digits === 0
    ? text.replace(PARTED, "")
    : text
        .replace(PARTED, "")
        .replace(/\d[\d.,]*\d/g, (num) =>
          /^(?:\d+,\d{1,2}|\d{1,3}(?:\.\d{3})+,\d+)$/.test(num)
            ? num.replaceAll(".", "").replace(",", ".")
            : num,
        );

const asPoint = (text: string, decimalMark: "." | ",") =>
  text.replace(PARTED, "").replace(/\d[\d.,]*\d/g, (num) => {
    const figure = avalonFigure(num, { decimalMark });
    return figure ? figure.whole + (figure.fraction ? "." + figure.fraction : "") : "?";
  });

/**
 * An amount as statements print it, in minor units of a currency with `digits` of them:
 * "1,23,456.78", "(500.00)", "1,200.00 Cr", "-45", "₹ 99"; "1,500" in yen.
 */
export const parseAmount = (
  text: string,
  digits = 2,
  kind: Statement["kind"] = "account",
  decimalMark?: "." | ",",
): ParsedAmount | undefined => {
  const said = text
    .trim()
    .replace(/[\u00a0\u202f]/g, " ")
    .replaceAll("\u2212", "-");
  if (said === "" || said.length > 40) return undefined;
  const found = AMOUNT.exec(decimalMark ? asPoint(said, decimalMark) : pointDecimal(said, digits));
  if (found?.groups === undefined) return undefined;
  const { pre, sign, num, post, mark } = found.groups;
  const [whole, fraction = ""] = num!.replace(/,/g, "").split(".");
  const scaled = avalonScaleMinor(whole!, fraction, digits);
  if (!("minor" in scaled)) return undefined;
  const { minor } = scaled;
  const marker = mark === undefined ? null : /^c/i.test(mark) ? "credit" : "debit";
  const positive = pre === "+" || sign === "+";
  const negative = pre === "-" || pre === "(" || sign === "-" || post === "-" || post === ")";
  const plus = kind === "account" ? "credit" : "debit";
  const conflict =
    (positive && negative) ||
    (marker !== null && (positive ? marker !== plus : negative && marker === plus));
  return {
    minor,
    negative,
    marker: positive ? plus : marker,
    ...(conflict ? { conflictingSign: true as const } : {}),
  };
};
const SHAPES = [0, 1, 2, 3, 4].map((digits) =>
  digits === 0 ? /\d,\d{3}/ : new RegExp(String.raw`\d[.,]\d{${digits}}\b|\d,\d{3}`),
);
/** Only something printed as money: with paise or grouping, so a cheque number never reads as one. */
const looksLikeMoney = (text: string, digits = 2) =>
  (SHAPES[digits] ?? SHAPES[2]!).test(pointDecimal(text, digits)) &&
  parseAmount(text, digits) !== undefined;

const UNAMBIGUOUS = new RegExp(
  `R\\$|(?![$¥￥])${AVALON_MONEY_MARK}|(?<!\\p{L})(?:rupees?|zł|kč)(?!\\p{L})`,
  "giu",
);
/** Symbols more than one currency prints: evidence of the family, never of one of them. */
const AMBIGUOUS: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/(?<![A-Z])\$/u, ["USD", "SGD", "AUD", "CAD", "HKD", "NZD"]],
  [/¥/u, ["JPY", "CNY"]],
];
const LABELLED = /\bcurrency(?:\s+code)?\s*[:-]?\s*([A-Za-z]{3})\b/gi;
const NAMED =
  /\((?:in\s+)?([A-Z]{3})\)|\bin\s+([A-Z]{3})\b|\b([A-Z]{3})\s+[-(]?\d|\d\)?\s+([A-Z]{3})\b/g;
const SUMMARY = /opening|closing|balance|total|summary/i;
export type CurrencyRead =
  | {
      readonly currency: string;
      readonly choose?: ReadonlyArray<string>;
      /** Beside `choose`: every currency the file has a mark of, whatever its smallest unit. */
      readonly seen?: ReadonlyArray<string>;
      /** Only the name of a bank or a country says so. */
      readonly isByName?: true;
    }
  | { readonly refused: string };

/**
 * A statement's currency by its labels, header and summary lines, else by the bank or country named
 * in `head`, above the table: below it, one is somebody paid. Unproven, it reads in the
 * likeliest, `home` first; a pick from `choose` has the same minor unit, so it only relabels.
 */
export const currencyIn = (head: string, home: string, heading?: string): CurrencyRead => {
  const common = likelyCurrencies(home);
  const recordable = (code: string) => isCurrency(code) && currencyDigits(code) <= 4;
  const found = new Set<string>();
  const families: Array<ReadonlyArray<string>> = [];
  for (const [label, code] of head.matchAll(LABELLED))
    if (/^[A-Z]{3}$/.test(code!) && (/[:-]/.test(label) || isCurrency(code!))) found.add(code!);
  for (const line of [...head.split("\n"), heading]) {
    if (!line || (line !== heading && !SUMMARY.test(line))) continue;
    for (const match of line.matchAll(NAMED)) {
      const code = match.slice(1).find((one) => one !== undefined)!;
      if (isCurrency(code)) found.add(code);
    }
    for (const [mark] of line.matchAll(UNAMBIGUOUS)) {
      const code = avalonWrittenWith(mark)?.values().next().value;
      if (code) found.add(code);
    }
    for (const [symbol, codes] of AMBIGUOUS) {
      const mark = symbol.exec(line)?.[0];
      if (mark) families.push(avalonWrittenWith(mark)?.has(home) ? [...codes, home] : codes);
    }
  }
  const fitting = families.filter((codes) => ![...found].some((code) => codes.includes(code)));
  if (found.size === 1 && fitting.length === 0) {
    const code = [...found][0]!;
    return recordable(code)
      ? { currency: code }
      : {
          refused: `The statement's amounts are in ${code.slice(0, 3)}, which Avalon Flow can't record exactly.`,
        };
  }
  const named = found.size === 0 && fitting.length === 0 ? regionNamedIn(head) : undefined;
  if (named !== undefined) return { currency: named.currency, isByName: true };
  const candidates = [
    ...new Set(
      (found.size > 0 ? [...found] : fitting.length > 0 ? fitting.flat() : common).filter(
        recordable,
      ),
    ),
  ];
  const suggested = candidates.find((code) => code === home) ?? candidates[0] ?? home;
  const choose = [suggested, ...candidates, ...(found.size === 0 ? common : [])].filter(
    (code, at, all) =>
      all.indexOf(code) === at && currencyDigits(code) === currencyDigits(suggested),
  );
  const seen = found.size > 0 || fitting.length > 0 ? candidates : [];
  return { currency: suggested, choose, seen };
};

const ACCOUNT =
  /(?:account|a\/c|acct)\s*(?:no|number|num)?\.?\s*[:-]?\s*([0-9Xx*•\s-]{4,30}\d{4})(?!\d)/i;
const CARD =
  /\bcard\s*(?:no|number|num)?\.?\s*[:-]?\s*((?:\d{4}|[Xx*•]{4})[\s-]?(?:[\dXx*•]{2,6}[\s-]?){1,3}\d{4})(?!\d)/i;
const DATE_TEXT = String.raw`(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[\s-]?[A-Za-z]{3,9}[\s,-]*\d{2,4}|\d{4}-\d{2}-\d{2})`;
const PERIOD = new RegExp(
  String.raw`(?:from|period|statement\s+(?:for|of)?)\s*:?\s*${DATE_TEXT}\s*(?:to|-|–|till|until)\s*:?\s*${DATE_TEXT}`,
  "i",
);
const moneyWord = new RegExp(`^${AVALON_MONEY_WORD}$`, "u");
const foreignCodes = [...AVALON_CURRENCY_CODES].filter((code) => moneyWord.test(code)).join("|");
// Spaces in prose also separate dates, terminal numbers and neighbouring balances.
const figuresIn = (amounts: ReadonlyArray<string>, lines: ReadonlyArray<Line>) => {
  const group = /\b\d{1,3}\p{Zs}\d{3}\b/u;
  const spaced =
    amounts.some((text) => group.test(text)) ||
    lines.filter((line) => SUMMARY.test(lineText(line)) && group.test(lineText(line))).length > 1;
  const price = String.raw`(?:\d{1,3}(?:\p{Zs}\d{3})+(?:[.,]\d{1,3})${spaced ? "?" : ""}|\d(?:[\d.,٫٬'’_]*\d)?)`;
  const foreign = new RegExp(
    String.raw`\b(${foreignCodes})\s?(${price})\b|\b(${price})\s?(${foreignCodes})\b`,
    "gu",
  );
  return { price, foreign };
};
const foreignIn = (description: string, billed: string, foreign: RegExp) => {
  for (const [, before, after, prior, end] of description.matchAll(foreign)) {
    const currency = (before ?? end)!;
    if (currency === billed) continue;
    const digits = currencyDigits(currency);
    const token = (after ?? prior)!;
    const figure = avalonFigure(token, {
      decimalMark: digits === 0 && token.includes(".") ? "," : undefined,
    });
    // Keep familiar whole prices, but don't turn a new code such as "STN 1234" into a price.
    const whole =
      before &&
      /^(USD|EUR|GBP|SGD|AED|AUD|CAD|JPY|CHF|HKD|NZD|SEK|THB|MYR|CNY|ZAR|SAR|QAR)$/.test(currency);
    if (!figure || (digits && figure.fraction.length !== digits && !(whole && !figure.fraction)))
      continue;
    const amount = avalonScaleMinor(figure.whole, figure.fraction, digits);
    if ("minor" in amount) return { currency, amountMinor: amount.minor };
  }
  return null;
};

export const lineText = (line: Line) => line.map((cell) => cell.text.trim()).join(" ");

type Header = {
  readonly at: number;
  /** Amounts under several headings, when which one was charged can't be told. */
  readonly unclear?: ReadonlyArray<string>;
  readonly columns: ReadonlyArray<{
    readonly role: Role;
    readonly index: number;
    readonly said: string;
    readonly x?: number;
    readonly right?: number;
  }>;
};

/** An amount beside the one that was charged: before it was converted, or a part of it. */
const NOT_CHARGED =
  /\b(?:original|foreign|local|source|fee|fees|tax|vat|gst|cashback|rewards?|points|discount|tip)\b/;
const CHARGED = /\b(?:billed|billing|settled?|settlement|converted|posted|charged)\b/;
/** Of several amounts the one that was charged, or all their headings when nothing says which. */
const chargedOf = <C extends { readonly role: Role; readonly said: string }>(
  columns: ReadonlyArray<C>,
) => {
  const all = columns.filter((column) => column.role === "amount");
  if (all.length < 2) return { columns };
  const own = all.filter((column) => !NOT_CHARGED.test(words(column.said)));
  const charged = own.filter((column) => CHARGED.test(words(column.said)));
  const [only, ...more] = own.length === 1 ? own : charged;
  return only === undefined || more.length > 0
    ? { columns, unclear: all.map((column) => column.said) }
    : { columns: columns.filter((column) => column.role !== "amount" || column === only) };
};

/** The line that heads the table: it names a date, what happened and at least one amount. */
export const findHeader = (lines: ReadonlyArray<Line>): Header | undefined => {
  for (let at = 0; at < lines.length; at += 1) {
    const cells = mergeHeaderCells(lines[at]!);
    const columns = cells.flatMap((cell, index) => {
      const role = roleOf(cell.text);
      return role === undefined
        ? []
        : [
            {
              role,
              index,
              said: cell.text.trim(),
              ...(cell.x === undefined ? {} : { x: cell.x }),
              ...(cell.right === undefined ? {} : { right: cell.right }),
            },
          ];
    });
    const has = (role: Role) => columns.some((column) => column.role === role);
    // On a page, what was paid for stands under its own heading: names beside it stay out of it.
    const isPage = columns.some((column) => column.x !== undefined);
    const named = has("description") || has("payee");
    if (has("date") && named && (has("debit") || has("credit") || has("amount"))) {
      const preferred =
        !isPage &&
        columns.find(
          (one) => one.role === "description" && /description|narration/i.test(one.said),
        );
      const { columns: kept, unclear } = chargedOf(
        preferred
          ? columns.filter((one) => one.role !== "description" || one === preferred)
          : columns,
      );
      return {
        at,
        columns: firstOfEach(
          isPage && has("description") ? kept.filter((column) => column.role !== "payee") : kept,
        ),
        ...(unclear === undefined ? {} : { unclear }),
      };
    }
  }
  return undefined;
};
/** Every line under a heading, with the last heading over it: a file can hold more than one table. */
const linesUnder = (lines: ReadonlyArray<Line>, first: Header) => {
  let header = first;
  const date = () => header.columns.find((column) => column.role === "date");
  return lines.slice(first.at + 1).map((line) => {
    const at = date();
    const cell = at?.x === undefined ? line[at?.index ?? 0] : undefined;
    const isRow =
      cell === undefined
        ? isDated(lineText(line).trimStart())
        : cell.serial !== undefined || isDated(cell.text);
    const next = isRow ? undefined : findHeader([line]);
    // A page's heading can come apart: one that says less than the last is that one again.
    if (next !== undefined && (at?.x === undefined || next.columns.length >= header.columns.length))
      header = next;
    return { line, header, isRow, isHeading: next !== undefined };
  });
};
/** Whether a sheet has a statement's table with a line in it, however that would read. */
export const holdsLines = (lines: ReadonlyArray<Line>) => {
  const header = findHeader(lines);
  return header !== undefined && linesUnder(lines, header).some((row) => row.isRow);
};
/** What an amount says it is in, by its own mark. A dollar of no country is only "$". */
const markIn = (text: string) => {
  const code = /(?<!\p{L})([A-Z]{3})\s*[-(]?(?=\d)|(?<=\d)\s*([A-Z]{3})(?!\p{L})/u.exec(text);
  const named = code?.[1] ?? code?.[2] ?? text.trim();
  if (isCurrency(named)) return named;
  const mark = text.match(UNAMBIGUOUS)?.[0];
  return (mark && avalonWrittenWith(mark)?.values().next().value) ?? /[$¥]/u.exec(text)?.[0];
};
const FAMILY: Readonly<Record<string, ReadonlySet<string>>> = {
  $: new Set(AMBIGUOUS[0]![1]),
  "¥": new Set(AMBIGUOUS[1]![1]),
};
/**
 * Every currency the rows name themselves: in a column of their own, beside their amounts, or in
 * the heading over those. A bare "$" is told only where it stands beside another currency.
 */
export const currenciesOfRows = (lines: ReadonlyArray<Line>, head: string) => {
  const first = findHeader(lines);
  if (first === undefined) return [];
  const found = new Set<string>();
  for (const [, code] of head.matchAll(LABELLED)) if (isCurrency(code!)) found.add(code!);
  for (const { header, line, isRow } of linesUnder(lines, first)) {
    if (!isRow) continue;
    for (const [role, cells] of placeCells(line, header, 2)) {
      if (role !== "currency" && !AMOUNT_ROLES.has(role)) continue;
      for (const cell of cells) {
        if (role !== "currency" && !/\d/.test(cell.text)) continue;
        const mark = markIn(cell.text);
        if (mark !== undefined) found.add(mark);
      }
    }
  }
  for (const [mark, codes] of Object.entries(FAMILY))
    if ([...found].some((code) => codes.has(code))) found.delete(mark);
  return found.size > 1 ? [...found] : [...found].filter((code) => isCurrency(code));
};
const CURRENCY_COLUMN =
  /^(currency|currency code|ccy|curr|wahrung|waehrung|devise|divisa|moneda|moeda|munt|valuta|waluta)$/;
const ACCOUNT_COLUMN = /^(account|account no|account number|acct|acct no|a c|a c no|account id)$/;
/** The last four of an account column shared by every dated spreadsheet row. */
const accountOf = (lines: ReadonlyArray<Line>) => {
  const header = findHeader(lines);
  if (!header || header.columns.some((c) => c.x !== undefined)) return null;
  const index = lines[header.at]!.findIndex((cell) => ACCOUNT_COLUMN.test(words(cell.text)));
  if (index < 0) return null;
  const date = header.columns.find((c) => c.role === "date")!;
  const values = new Set(
    lines.slice(header.at + 1).flatMap((line) => {
      const day = line[date.index];
      return day && (day.serial !== undefined || isDated(day.text))
        ? [line[index]?.text.trim() ?? ""]
        : [];
    }),
  );
  const digits = [...values][0]?.replace(/\D/g, "") ?? "";
  return values.size === 1 && digits.length >= 4 ? digits.slice(-4) : null;
};
const firstOfEach = <C extends { readonly role: Role }>(columns: ReadonlyArray<C>) =>
  columns.filter((column, index) => columns.findIndex((one) => one.role === column.role) === index);

/** A PDF header split into words ("Withdrawal" "Amt.") reads as the one label it is. */
const mergeHeaderCells = (line: Line): Line => {
  if (line.every((cell) => cell.x === undefined)) return line;
  const merged: Array<Cell> = [];
  for (const cell of line) {
    const last = merged.at(-1);
    const joined = last === undefined ? undefined : `${last.text} ${cell.text}`;
    if (
      last !== undefined &&
      joined !== undefined &&
      cell.x !== undefined &&
      last.right !== undefined &&
      cell.x - last.right < 12 &&
      (roleOf(cell.text) === undefined || roleOf(last.text) === undefined) &&
      roleOf(joined) !== undefined
    ) {
      merged[merged.length - 1] = { text: joined, x: last.x!, right: cell.right ?? cell.x };
      continue;
    }
    merged.push(cell);
  }
  return merged;
};

const AMOUNT_ROLES = new Set<Role>(["debit", "credit", "amount"]);
const NUMERIC_ROLES = new Set<Role>([...AMOUNT_ROLES, "balance"]);

/** A PDF line's cells by the header's columns: money by right edge, words by where they start. */
const placeCells = (line: Line, header: Header, digits: number): Map<Role, Array<Cell>> => {
  const placed = new Map<Role, Array<Cell>>();
  const put = (role: Role, cell: Cell) => {
    const cells = placed.get(role);
    if (cells === undefined) placed.set(role, [cell]);
    else cells.push(cell);
  };
  const positioned = header.columns.filter((column) => column.x !== undefined);
  if (positioned.length === 0) {
    for (const column of header.columns) {
      const cell = line[column.index];
      if (cell !== undefined && cell.text.trim() !== "") put(column.role, cell);
    }
    return placed;
  }
  const byLeft = positioned.toSorted((left, right) => left.x! - right.x!);
  for (const [index, cell] of line.entries()) {
    if (cell.x === undefined || cell.text.trim() === "") continue;
    const marker = /^(cr|dr)\.?$/i.test(cell.text.trim());
    if (marker) {
      const before = line[index - 1];
      const balance = placed.get("balance");
      if (before && balance?.at(-1) === before) {
        balance[balance.length - 1] = { ...before, text: before.text + " " + cell.text };
        continue;
      }
      if (before && [...AMOUNT_ROLES].some((role) => placed.get(role)?.at(-1) === before)) {
        put("drcr", cell);
        continue;
      }
    }
    // A bare integer is money only right under a money column, as a yen amount is; never a
    // cheque number.
    const whole = /^\d{1,15}$/.test(cell.text.trim());
    // A number money only by its decimal comma ("2026,11") printed where a Reference starts stays
    // the reference.
    const underReference =
      pointDecimal(cell.text, digits) !== cell.text &&
      byLeft.some((column) => column.role === "reference" && Math.abs(column.x! - cell.x!) <= 4);
    if (whole || (looksLikeMoney(cell.text, digits) && !underReference)) {
      const right = cell.right ?? cell.x;
      const center = (cell.x + right) / 2;
      const numeric = byLeft.filter((column) => NUMERIC_ROLES.has(column.role));
      const nearest = numeric.toSorted(
        (left, other) => distance(left, right, center) - distance(other, right, center),
      )[0];
      // A right-aligned figure can start left of its heading but still overlaps it.
      if (
        nearest !== undefined &&
        right >= nearest.x! - 4 &&
        distance(nearest, right, center) < (whole ? 12 : 160)
      ) {
        put(nearest.role, cell);
        continue;
      }
    }
    const words = whole ? byLeft.filter((one) => !NUMERIC_ROLES.has(one.role)) : byLeft;
    const column = words.findLast((one) => one.x! <= cell.x! + 4) ?? words[0] ?? byLeft[0]!;
    // A centred Narration heading can start well to the right of its text.
    const between =
      column.role === "date" &&
      column.right !== undefined &&
      cell.x > column.right &&
      byLeft[byLeft.indexOf(column) + 1]?.role === "description";
    put(between ? "description" : column.role, cell);
  }
  return placed;
};
const distance = (
  column: { readonly x?: number; readonly right?: number },
  right: number,
  center: number,
) => {
  const columnRight = column.right ?? column.x!;
  const columnCenter = (column.x! + columnRight) / 2;
  return Math.min(Math.abs(columnRight - right), Math.abs(columnCenter - center));
};

const joined = (cells: ReadonlyArray<Cell> | undefined) =>
  (cells ?? [])
    .map((cell) => cell.text.trim())
    .filter((text) => text !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
const typed = (cell: Cell, tidy: (text: string) => string) =>
  cell.serial === undefined ? tidy(cell.text) : cell.text;
const firstAmount = (
  cells: ReadonlyArray<Cell> | undefined,
  digits: number,
  kind: Statement["kind"] = "account",
  tidy: (text: string) => string = (text) => text,
) => {
  for (const cell of cells ?? []) {
    const amount = parseAmount(typed(cell, tidy), digits, kind);
    if (amount !== undefined) return amount;
  }
  return undefined;
};

/** "1.200" is one and a fifth, or one thousand two hundred. "1,200" is never the first. */
const POINT_AND_THREE = /(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])/;
/**
 * How the amounts of a table write their thousands, by all of them and the balances around them:
 * what takes a point that parts thousands out, or the text nothing settles. A currency without
 * decimals has only thousands.
 */
const thousandsIn = (
  texts: ReadonlyArray<string>,
  around: ReadonlyArray<string>,
  digits: number,
) => {
  const drop = (text: string) => text.replace(/(?<=\d)\.(?=\d{3}(?!\d))/g, "");
  if (digits === 0) return { tidy: drop };
  if (digits === 3) {
    const tokens = [...texts, ...around].flatMap((text) =>
      [...text.matchAll(new RegExp(AVALON_FIGURE, "gu"))].map((hit) => hit[0]),
    );
    // A comma before three places could multiply every amount by a thousand.
    const open = tokens.find((token) => /,\d{3}$/.test(token));
    if (open) {
      const fits = (decimalMark: "." | ",") =>
        tokens.every((token) => avalonFigure(token, { decimalMark }) !== undefined);
      const point = fits(".");
      if (point === fits(",")) return { unclear: open };
      return { tidy: (text: string) => asPoint(text, point ? "." : ",") };
    }
  }
  const open = digits === 2 ? texts.find((text) => POINT_AND_THREE.test(text)) : undefined;
  if (open === undefined) return { tidy: (text: string) => text };
  const all = [...texts, ...around];
  const comma = all.some((text) => /,\d{1,2}(?!\d)|\.\d{3}\.\d{3}/.test(text));
  const point = all.some((text) => /\.\d{1,2}(?!\d)|,\d{2,3},\d{3}/.test(text));
  if (comma === point) return { unclear: open };
  return { tidy: comma ? drop : (text: string) => text };
};
/** A line that sums others up or carries a balance over, with no day of its own. */
const TOTAL_LINE =
  /^\W*(?:(?:sub|sous|grand|page|day|daily|card|account|period|month)[\s-]*)?totals?\b(?:(?:[^\p{L}]|\b[A-Z]{3}\b)*$|[^\p{L}]*\b(?:of|for|due|amount|new|purchases?|payments?|debits?|credits?|charges?|fees|interest|spent|spending|transactions?|withdrawals?|deposits?|balance|this|general|geral|g\u00e9n\u00e9ral|de|des|del|do|dos|da|das|du)\b)/iu;
const CARRIED =
  /\bsum(?:me|a)?\b|balance|brought|carried|forward|\b[bc]\/f\b|saldo|solde|\u5408\u8A08|\u5C0F\u8A08|\u7E70\u8D8A/i;
/** A shop called Total, or TotalEnergies, is none. */
const isSum = (text: string) => TOTAL_LINE.test(text.trim()) || CARRIED.test(text);
/** A Type column's words for money given back. */
const GIVEN_BACK =
  /\b(refund(ed)?|returns?|returned|reversal|cashback|gutschrift|erstattung|remboursement|reembolso|devolucion|estorno|rimborso|terugbetaling)\b|\u8FD4\u91D1|\u8FD4\u54C1/;
/** What a card's own statement says of itself and an account's never does. */
const OWED = /\b(?:total (?:amount )?dues?|minimum (?:amount |payment )?due|credit limit)\b/i;

const END_OF_TABLE =
  /statement summary|^\s*\*+\s*end of statement|opening balance.*closing bal|closing balance includes/i;

type Draft = {
  /** Of an amount in a column with nothing beside it that says which way it went: its sign. */
  loose: 1 | -1 | null;
  payee: string;
  /** Its amount as printed. */
  printed: string;
  date: string;
  description: string;
  reference: string | null;
  amountMinor: number;
  direction: Direction | null;
  column: Direction | "Dr/Cr" | null;
  signedAmount: boolean;
  balanceMinor: number | null;
  /** Its amount can't be told, so it is left out: it only marks where the balances have a gap. */
  skipped?: true;
};

/** How a statement reads: its currency, and the date order its region uses when it doesn't show one. */
export interface StatementReading {
  readonly decimalMark?: "." | "," | undefined;
  readonly currency: string;
  readonly dateOrder: DateOrder;
  /**
   * The person whose statement it is stands by: what the file doesn't prove is asked, and no line is
   * left out without a word. `dates` and `way` are what they said of it so far.
   */
  readonly asks?: {
    readonly dates?: DayOrder | undefined;
    readonly way?: Direction | undefined;
  };
}

const HEAD_DATES = new RegExp(DATE_TEXT, "gi");
const CLOSED = new RegExp(
  String.raw`\b(?:statement|closing|billing|generated|as (?:on|of))\b[^\d\n]{0,24}${DATE_TEXT}`,
  "i",
);
/** A statement covers no longer than this before the day it was closed. */
const COVERS_DAYS = 100;
/**
 * The orders days with a year of two digits can be in. The year is the part that stays when the
 * others move; with nothing to tell by, a year first that would be long ago is left out.
 */
const shortOrders = (days: ReadonlyArray<string>): ReadonlyArray<DayOrder> => {
  const parts = days.map((text) => text.trim().split(/[/.-]/));
  const [firsts, lasts] = [0, 2].map(
    (at) => new Set(parts.map((one) => one[at]!.slice(0, 2))).size,
  );
  const read = (order: DayOrder) => days.map((text) => parseDay(text, order));
  const isLongAgo = () => {
    const [first, other] = [read("ymd")[0]!, read("dmy")[0] ?? read("mdy")[0]];
    return other !== undefined && Number(other.slice(0, 4)) - Number(first.slice(0, 4)) >= 10;
  };
  return (["ymd", "dmy", "mdy"] as const).filter(
    (order) =>
      read(order).every((day) => day !== undefined) &&
      (order === "ymd"
        ? !(lasts === 1 && firsts! > 1) && !isLongAgo()
        : !(firsts === 1 && lasts! > 1)),
  );
};
const SHORT_DAY = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2}(?!\d)/;
const orderFromHead = (head: string, days: ReadonlyArray<string>): DateOrder | undefined => {
  const said = dateOrderSaid([...head.matchAll(HEAD_DATES)].map((found) => found[0]));
  if (said !== undefined) return said;
  const period = PERIOD.exec(head);
  const closed = period === null ? CLOSED.exec(head) : null;
  if (period === null && closed === null) return undefined;
  const fits = (["dmy", "mdy"] as const).filter((order) => {
    const read = (text: string) => parseDay(text, order);
    const to = read(period?.[2] ?? closed?.[1] ?? "");
    if (to === undefined) return false;
    const from = period === null ? addDays(to, -COVERS_DAYS) : read(period[1]!);
    return (
      from !== undefined &&
      days.every((text) => {
        const day = read(text);
        return day === undefined || (day >= from && day <= to);
      })
    );
  });
  return fits.length === 1 ? fits[0] : undefined;
};

/** The facts around the table: the account, the bank and the stated balances. */
const readFacts = (
  lines: ReadonlyArray<Line>,
  { currency, price, head: text }: { currency: string; price: string; head: string },
  tidy: (text: string) => string,
) => {
  const card = CARD.exec(text);
  const account = ACCOUNT.exec(text);
  const digits = (found: RegExpExecArray | null) =>
    found === null ? null : (/(\d{4})\D*$/.exec(found[1]!)?.[1] ?? null);
  const bank = bankIn(text)?.name ?? null;
  const isCard =
    /\bcard\s+(?:statement|ending(?: in)?\s*[:*-]*\s*\d{4})\b|カード\s*利用明細/i.test(text) ||
    (card !== null && /\bcredit card\b/i.test(text)) ||
    OWED.test(text);
  const kind: Statement["kind"] = isCard ? "card" : "account";
  // The file's own Account column says which account it is, whatever its text matched.
  const column = isCard ? null : accountOf(lines);
  return {
    kind,
    bank,
    account: isCard ? digits(card) : (column ?? digits(account) ?? digits(card)),
    ...statedBalances(lines, currencyDigits(currency), kind, tidy, price),
  };
};

const balanceValue = (amount: ParsedAmount, kind: Statement["kind"]) =>
  amount.negative || amount.marker === (kind === "card" ? "credit" : "debit")
    ? -amount.minor
    : amount.minor;

const OPENING = /^(opening|previous|last statement)\s*(bal|balance|statement balance|dues?)\b/;
const CLOSING = /^(closing|total)\s*(bal|balance|dues?|amount due)\b|^total amount due\b/;
const FORWARD = {
  opening: /\b(?:brought\s+forward|b\/f)\b/i,
  closing: /\b(?:carried\s+forward|c\/f)\b/i,
};
const FORWARD_LABEL = new RegExp(
  String.raw`^(?:bal(?:ance)?\s+)?(${FORWARD.opening.source}|${FORWARD.closing.source})`,
  "i",
);

/**
 * Opening and closing balances, written beside their label ("Opening Balance : 1,000.00") or
 * as a summary row of labels with the figures on the line under it.
 */
const statedBalances = (
  lines: ReadonlyArray<Line>,
  digits: number,
  kind: Statement["kind"],
  tidy: (text: string) => string,
  price: string,
) => {
  const inline = (labels: string) =>
    new RegExp(
      String.raw`(${labels})\s*(?::|-\s)?\s*([+(\-−]?\s*(?:${MARK})?\s*[+\-−]?\s*${price}\s*[)\-−]?\s*(?:cr|dr)?)(?!\d|[.,]\d)`,
      "giu",
    );
  const stated = inline(
    "opening balance|previous balance|closing balance|closing bal|total dues|total amount due",
  );
  const extra = inline(
    String.raw`(?:\b(?:opening|closing)\s+bal\b|${FORWARD.opening.source}|${FORWARD.closing.source})\.?`,
  );
  type Side = "opening" | "closing";
  const balances: Partial<Record<Side, ParsedAmount>> = {};
  const fallback: Partial<Record<Side, ParsedAmount>> = {};
  const set = (label: string, amount: ParsedAmount | undefined, added: boolean) => {
    if (amount === undefined) return;
    const side =
      OPENING.test(words(label)) || (added && FORWARD.opening.test(label)) ? "opening" : "closing";
    const target = added ? fallback : balances;
    if (amount.conflictingSign || target[side] === undefined) target[side] = amount;
  };
  // A payment mentioning a previous balance is not a statement summary.
  const header = findHeader(lines);
  const transaction = (line: Line, at: number) => {
    if (header === undefined) return isDated(lineText(line).trimStart());
    if (at <= header.at) return false;
    const cells = placeCells(line, header, digits);
    const day = cells.get("date")?.[0];
    return (
      day !== undefined &&
      (day.serial !== undefined || isDated(day.text)) &&
      (firstAmount(cells.get("amount"), digits) ??
        firstAmount(cells.get("debit"), digits) ??
        firstAmount(cells.get("credit"), digits)) !== undefined
    );
  };
  const first = lines.findIndex(transaction);
  const last = lines.findLastIndex(transaction);
  for (const [at, line] of lines.entries()) {
    const text = lineText(line);
    const summary = (token: string) => {
      const cell = line.find((one) => one.text === token.trim());
      return parseAmount(typed(cell ?? { text: token }, tidy), digits, kind);
    };
    if (first >= 0 && at >= first && at <= last) continue;
    for (const found of text.matchAll(stated)) set(found[1]!, summary(found[2]!), false);
    for (const found of text.matchAll(extra)) set(found[1]!, summary(found[2]!), true);
    const labels = line.flatMap((cell, index) => {
      const said = words(cell.text);
      if (OPENING.test(said) || CLOSING.test(said)) return [{ said, index, cell, added: false }];
      const forward = at + 1 !== first && FORWARD_LABEL.exec(cell.text.trim());
      return forward ? [{ said: forward[1]!, index, cell, added: true }] : [];
    });
    if (
      labels.length === 0 ||
      /\d[.,]\d/.test(text) ||
      line.some((cell) => cell.serial !== undefined) ||
      findHeader([line]) !== undefined
    )
      continue;
    const next = lines[at + 1];
    if (next === undefined) continue;
    const figures = next.filter(
      (cell) => parseAmount(typed(cell, tidy), digits, kind) !== undefined,
    );
    for (const label of labels) {
      const figure =
        label.cell.x === undefined
          ? next[label.index]
          : figures.toSorted(
              (left, right) =>
                Math.abs(centerOf(left) - centerOf(label.cell)) -
                Math.abs(centerOf(right) - centerOf(label.cell)),
            )[0];
      if (figure !== undefined)
        set(label.said, parseAmount(typed(figure, tidy), digits, kind), label.added);
    }
  }
  // A carry or abbreviation can fill a missing balance, never displace a printed one.
  const opening = balances.opening ?? fallback.opening;
  const closing = balances.closing ?? fallback.closing;
  const valueOf = (amount: ParsedAmount | undefined) =>
    amount === undefined || amount.conflictingSign ? null : balanceValue(amount, kind);
  return {
    openingMinor: valueOf(opening),
    closingMinor: valueOf(closing),
    /** What a balance whose sign and mark disagree could be. */
    doubted: {
      openingMinor: opening?.conflictingSign ? [opening.minor, -opening.minor] : [],
      closingMinor: closing?.conflictingSign ? [closing.minor, -closing.minor] : [],
    },
  };
};
const centerOf = (cell: Cell) => ((cell.x ?? 0) + (cell.right ?? cell.x ?? 0)) / 2;

/** Every transaction in the table, multi-line narrations joined, repeated page headers skipped. */
export const readTable = (lines: ReadonlyArray<Line>, given: StatementReading): TableResult => {
  const { asks, currency } = given;
  const digits = currencyDigits(currency);
  const header = findHeader(lines);
  if (header === undefined)
    return {
      _tag: "no_table",
      reason:
        "Avalon Flow found no table with a date, a description and an amount column in this file.",
    };
  const refused = (reason: string): TableResult => ({ _tag: "no_table", reason });
  const table = linesUnder(lines, header).map((one) => ({
    ...one,
    cells: placeCells(one.line, one.header, digits),
  }));
  const unclear = [header, ...table.map((one) => one.header)].find((one) => one.unclear)?.unclear;
  if (unclear !== undefined)
    return refused(
      `It has more than one column of amounts (${unclear.map((one) => `“${one.slice(0, 40)}”`).join(", ")}). Leave only the one that was charged and choose it again.`,
    );
  // The statement's own dates decide their order where any can only be read one way.
  const days = table
    .flatMap(({ cells, isHeading }) => (isHeading ? [] : (cells.get("date")?.slice(0, 1) ?? [])))
    .filter((cell) => cell.serial === undefined)
    .map((cell) => cell.text);
  const head = lines.slice(0, header.at).map(lineText).join("\n");
  const dates = orderIn(days, head, given);
  if (typeof dates !== "string" && "about" in dates) return { _tag: "asks", ask: dates };
  const order = typeof dates === "string" ? dates : dates.order;
  const amounts = table.flatMap(({ cells, isHeading }) =>
    isHeading
      ? []
      : [...NUMERIC_ROLES].flatMap((role) =>
          (cells.get(role) ?? []).flatMap((cell) => (cell.serial === undefined ? [cell.text] : [])),
        ),
  );
  // A balance stands beside its label, or on the line under it.
  const around = lines
    .slice(0, header.at)
    .filter((line, at, all) => isSum(lineText(line)) || (at > 0 && isSum(lineText(all[at - 1]!))))
    .flatMap((line) =>
      line.flatMap((cell) =>
        cell.serial === undefined ? [cell.text.replace(HEAD_DATES, "")] : [],
      ),
    );
  const { decimalMark } = given;
  const thousands = decimalMark
    ? { tidy: (text: string) => asPoint(text, decimalMark) }
    : thousandsIn(amounts, around, digits);
  if (thousands.unclear !== undefined)
    return refused(
      `“${thousands.unclear.trim().slice(0, 40)}” in it can be read two ways. Choose the bank's PDF or Excel file instead.`,
    );
  const reading = { currency, head, ...figuresIn(amounts, lines) };
  const { doubted, ...facts } = readFacts(lines, reading, thousands.tidy);
  const rowsOf = (carries: boolean) =>
    draftsIn(table, given, order, facts.kind, thousands.tidy, carries);
  /** Whether the balances bore out the rows last settled, whatever else is said of them. */
  let isProved = false;
  const settle = (carries: boolean): TableResult => {
    isProved = false;
    const found = rowsOf(carries);
    if ("reason" in found) return refused(found.reason);
    if (found.drafts.every((draft) => draft.skipped))
      return refused("Avalon Flow found the table's columns but no transactions in it.");
    const { drafts } = found;
    const reversed = drafts[0]!.date > drafts.at(-1)!.date;
    const balances = { ...facts };
    const doubts = {
      openingMinor: [...doubted.openingMinor],
      closingMinor: [...doubted.closingMinor],
    };
    let isCrossed = false;
    for (const side of ["openingMinor", "closingMinor"] as const) {
      const opening = side === "openingMinor";
      const last = opening === reversed;
      const row = drafts[last ? drafts.length - 1 : 0]!;
      const label = opening
        ? /^(?:opening balance|(?:balance )?(?:brought forward|b\/f))\.?$/i
        : /^(?:closing balance|(?:balance )?(?:carried forward|c\/f))\.?$/i;
      if (
        !label.test(row.description) ||
        row.balanceMinor === null ||
        Math.abs(row.balanceMinor) !== row.amountMinor
      )
        continue;
      const crosses =
        row.direction !== null &&
        movement(facts.kind, row.direction, row.amountMinor) !== BigInt(row.balanceMinor);
      isCrossed ||= crosses;
      const stated = balances[side];
      if (crosses || (stated !== null && stated !== row.balanceMinor))
        doubts[side].push(row.balanceMinor, ...(stated === null ? [] : [stated]));
      balances[side] = doubts[side].length > 0 ? null : row.balanceMinor;
      if (last) drafts.pop();
      else drafts.shift();
      if (drafts.every((draft) => draft.skipped))
        return refused("This statement has a balance but no payments.");
    }
    const isRunning = /\brunning\s+bal(?:ance)?\b/i.test(lineText(lines[header.at]!));
    const marked =
      facts.kind === "card" &&
      table.some(
        ({ cells, isRow }) => isRow && /\d\s*(?:cr|dr)\.?$/i.test(joined(cells.get("balance"))),
      );
    const settleAs = (
      rows: ReadonlyArray<Draft>,
      said: StatementReading["asks"],
      openingMinor = balances.openingMinor,
    ) =>
      settleWay(rows, said, { ...balances, openingMinor }, marked, (some, kind) =>
        statementOf(some, { ...balances, openingMinor }, kind, reading, isRunning, !!asks),
      );
    // An unsigned amount goes by the balance before it. Without one, a single answer can't settle all.
    const isUnproved =
      (doubts.openingMinor.length > 0 || drafts.some((draft) => draft.skipped)) &&
      drafts.some((draft) => draft.balanceMinor !== null) &&
      drafts.some((draft) => draft.loose !== null) &&
      !drafts.some((draft) => draft.signedAmount || draft.printed.includes("+"));
    let settled =
      doubts.openingMinor.map((one) => settleAs(drafts, asks, one)).find(addsUp) ??
      settleAs(drafts, isUnproved ? undefined : asks);
    // The balance's own line contradicts its column, and nothing else vouches for the columns.
    if (
      isCrossed &&
      asks !== undefined &&
      settled._tag === "read" &&
      settled.statement.check.status === "unchecked" &&
      drafts.every((draft) => draft.loose === null)
    )
      settled = settleAs(
        drafts.map((draft) =>
          draft.skipped ? draft : { ...draft, loose: draft.direction === "credit" ? -1 : 1 },
        ),
        asks,
      );
    const { left } = found;
    if (settled._tag !== "read") return settled;
    const { statement } = settled;
    isProved = addsUp(settled);
    const isDoubtful = doubts.openingMinor.length + doubts.closingMinor.length > 0;
    if (left === 0 && !isDoubtful) return settled;
    const notes = [
      ...(isDoubtful ? [BALANCES_DIFFER] : statement.check.line === NO_WAY ? [NO_WAY] : []),
      ...(left > 0
        ? [`Possible payments left unread: ${left}. Check the dates and amounts before importing.`]
        : []),
    ];
    const check: BalanceCheck =
      statement.check.status === "off"
        ? statement.check
        : { status: "unchecked", line: notes.join(" ") };
    return {
      _tag: "read",
      statement: {
        ...statement,
        openingMinor: balances.openingMinor,
        closingMinor: balances.closingMinor,
        ...(left > 0 ? { left } : {}),
        ...(isDoubtful && check.status !== "off" ? { balancesDiffer: true as const } : {}),
        check,
      },
    };
  };
  if (asks === undefined) {
    const result = settle(false);
    if (result._tag !== "read" || typeof dates === "string") return result;
    const { statement } = result;
    const line = `${statement.check.line} Check the dates: read ${dates.example} as ${parseDay(dates.example, order)}.`;
    return { _tag: "read", statement: { ...statement, check: { ...statement.check, line } } };
  }
  const carried = settle(true);
  // On a page, a line without a day can be the detail of the one above: only the totals tell.
  const isPage = header.columns.some((column) => column.x !== undefined);
  return isPage && !isProved ? settle(false) : carried;
};

/** The order a table's days are in, or what has to be asked of whose statement it is. */
const orderIn = (
  days: ReadonlyArray<string>,
  head: string,
  { asks, dateOrder }: StatementReading,
): DayOrder | StatementAsk | { order: DateOrder; example: string } => {
  if (asks?.dates !== undefined) return asks.dates;
  const numeric = days.filter((text) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d/.test(text.trim()));
  const dotted = numeric.length > 0 && numeric.every((text) => /^\d+\.\d+\./.test(text.trim()));
  const issuer = head
    .split("\n")
    .filter((line, at) => at === 0 || /\b(bank|statement)\b/i.test(line));
  const bank = regionNamedIn(issuer.join("\n"))?.dateOrder;
  if (asks === undefined) {
    const proved = dateOrderSaid(days) ?? orderFromHead(head, days) ?? bank;
    if (proved !== undefined) return proved;
    const order = dotted ? "dmy" : dateOrder;
    for (const text of numeric) {
      const example = /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/.exec(text.trim())?.[0];
      if (!example) continue;
      const first = parseDay(example, "dmy");
      const second = parseDay(example, "mdy");
      if (first && second && first !== second) return { order, example };
    }
    return order;
  }
  const isShort = numeric.length > 0 && numeric.every((text) => SHORT_DAY.test(text.trim()));
  const said = isShort ? undefined : dateOrderSaid(numeric);
  const orders =
    said !== undefined ? [said] : isShort ? shortOrders(numeric) : (["dmy", "mdy"] as const);
  const reads = (text: string) =>
    new Set(orders.flatMap((order) => parseDay(text, order) ?? [])).size > 1;
  const open = numeric.find(reads);
  if (open === undefined) return orders[0] ?? dateOrder;
  const proved = orders.includes("ymd") ? undefined : (orderFromHead(head, numeric) ?? bank);
  return (
    proved ??
    (dotted && orders.includes("dmy")
      ? "dmy"
      : { about: "dates", text: open.trim().slice(0, 40), orders })
  );
};

/** The table's lines as drafts, or why it can't be read. `carries`: a day printed once holds on. */
const draftsIn = (
  table: ReadonlyArray<
    ReturnType<typeof linesUnder>[number] & { readonly cells: ReturnType<typeof placeCells> }
  >,
  { asks, currency }: StatementReading,
  order: DayOrder,
  kind: Statement["kind"],
  tidy: (text: string) => string,
  carries: boolean,
) => {
  const digits = currencyDigits(currency);
  const drafts: Array<Draft> = [];
  // A card's lone spending column can contain signed reversals as well as purchases.
  const signedSpend =
    kind === "card" &&
    table.some(
      ({ cells, isRow }) => isRow && firstAmount(cells.get("debit"), digits, kind, tidy)?.negative,
    );
  let ended = false;
  let left = 0;
  for (const { cells, header, isHeading, isRow, line } of table) {
    const text = lineText(line);
    if (text.trim() === "" || /^page\s+\d+(\s+of\s+\d+)?$/i.test(text.trim())) continue;
    if (
      !isRow &&
      (TOTAL_LINE.test(text.trim()) ||
        /^(?:minimum (?:amount |payment )?due|(?:credit|cash(?: advance)?|overdraft) limit)\b/i.test(
          text.trim(),
        ))
    )
      continue;
    if (END_OF_TABLE.test(text.trim()) && !isDated(text.trimStart())) {
      ended = drafts.length > 0;
      continue;
    }
    // A repeated header on the next page, or another table's.
    if (isHeading) {
      ended = false;
      continue;
    }
    const isDescribed = header.columns.some((column) => column.role === "description");
    const dateCell = cells.get("date")?.[0];
    const dateColumn = header.columns.find((column) => column.role === "date");
    const hasMoney = [...AMOUNT_ROLES].some((role) =>
      cells.get(role)?.some((cell) => /[1-9]/.test(cell.text)),
    );
    let date = dateCell === undefined ? undefined : parseDay(dateCell.text, order, dateCell.serial);
    if (date === undefined && hasMoney && !ended && !isSum(text)) {
      const isBlank =
        dateCell === undefined &&
        (dateColumn?.x !== undefined || line[dateColumn?.index ?? 0]?.unsaved !== true);
      if (isBlank && carries && !ended) date = drafts.at(-1)?.date;
      if (date === undefined) {
        left += 1;
        continue;
      }
    }
    if (date === undefined) {
      if (isSum(text)) continue;
      // The next line of the row above's narration.
      const last = drafts.at(-1);
      const more = joined(cells.get("description"));
      const money = [...cells.entries()].some(
        ([role, found]) => NUMERIC_ROLES.has(role) && found.length > 0,
      );
      if (
        last !== undefined &&
        (!ended || cells.size === 1) &&
        more !== "" &&
        !money &&
        last.description.length < 2_000
      )
        last.description = `${last.description} ${more}`.trim();
      if (last !== undefined && !ended && last.reference === null) {
        const reference = joined(cells.get("reference"));
        if (reference !== "" && !money) last.reference = reference;
      }
      continue;
    }
    ended = false;
    if (
      [...NUMERIC_ROLES].some(
        (role) =>
          (cells.get(role) ?? []).filter((cell) => parseAmount(typed(cell, tidy), digits, kind))
            .length > 1,
      )
    ) {
      left += 1;
      const stated = (cells.get("balance") ?? []).flatMap(
        (cell) => parseAmount(typed(cell, tidy), digits, kind) ?? [],
      );
      const [only] = stated;
      drafts.push({
        loose: null,
        payee: "",
        printed: "",
        date,
        description: joined(cells.get("description")),
        reference: null,
        amountMinor: 0,
        direction: null,
        column: null,
        signedAmount: false,
        balanceMinor:
          only === undefined || stated.length > 1 || only.conflictingSign
            ? null
            : balanceValue(only, kind),
        skipped: true,
      });
      continue;
    }
    const debit = firstAmount(cells.get("debit"), digits, kind, tidy);
    const credit = firstAmount(cells.get("credit"), digits, kind, tidy);
    const amount = firstAmount(cells.get("amount"), digits, kind, tidy);
    const balance = firstAmount(cells.get("balance"), digits, kind, tidy);
    const drcr = words(joined(cells.get("drcr")));
    const creditMark = /^(cr|c|h|haben|bij|credito)$|\b(credit|deposit)\b/.test(drcr);
    const debitMark = /^(dr|d|s|soll|af|debet|debito)$|\b(debit|withdrawal)\b/.test(drcr);
    const out = debit !== undefined && debit.minor > 0;
    const incoming = credit !== undefined && credit.minor > 0;
    const chosen = out ? debit : incoming ? credit : amount;
    // "Refund" beside an amount with no sign says which way it went. With a sign, the sign does.
    const isBack =
      GIVEN_BACK.test(`${drcr} ${joined(cells.get("drcr"))}`) &&
      chosen?.negative === false &&
      chosen.marker === null;
    const marked = creditMark || isBack ? "credit" : debitMark ? "debit" : null;
    if (!chosen?.minor) {
      const isUnread = [...AMOUNT_ROLES].some((role) =>
        cells
          .get(role)
          ?.some(
            (cell) =>
              /[1-9]/.test(cell.text) && parseAmount(typed(cell, tidy), digits, kind) === undefined,
          ),
      );
      if (isUnread && asks !== undefined)
        return {
          reason: `An amount on ${date} can't be read as ${currency}, so no lines are shown.`,
        };
      if (
        isUnread ||
        header.columns.some(
          ({ index, role, x }) => AMOUNT_ROLES.has(role) && x === undefined && line[index]?.unsaved,
        )
      )
        left += 1;
      continue;
    }
    const printed =
      cells.get(out ? "debit" : incoming ? "credit" : "amount")?.[0]?.text.trim() ?? "";
    const spending = out && signedSpend && !header.columns.some((one) => one.role === "credit");
    const column = out && !spending ? "debit" : incoming ? "credit" : null;
    const directionOf = (value: ParsedAmount) =>
      value.marker ?? (value.negative ? (kind === "card" ? "credit" : "debit") : null);
    const direction = column ?? marked ?? directionOf(chosen);
    const disagrees = (value: ParsedAmount) =>
      value.conflictingSign ||
      value.minor !== chosen.minor ||
      (directionOf(value) !== null && directionOf(value) !== direction);
    if (
      (out && incoming) ||
      (creditMark && debitMark) ||
      balance?.conflictingSign ||
      (marked && marked !== direction) ||
      disagrees(chosen) ||
      (amount && amount !== chosen && disagrees(amount))
    )
      return {
        reason: `The signs and debit or credit marks disagree on ${date}. Send an export with a single direction for each row.`,
      };
    const payee = joined(cells.get("payee"));
    // A plus is a sign like a minus: only "Cr" and "Dr" say which way the money went.
    const isMarked = chosen.marker !== null && !printed.includes("+");
    drafts.push({
      loose: column !== null || marked !== null || isMarked ? null : chosen.negative ? -1 : 1,
      payee: isDescribed ? payee : "",
      printed,
      date,
      description: isDescribed ? joined(cells.get("description")) : payee,
      reference: joined(cells.get("reference")) || null,
      amountMinor: chosen.minor,
      direction,
      column: column ?? (marked === null ? null : "Dr/Cr"),
      signedAmount: column === null && chosen.negative,
      balanceMinor: balance === undefined ? null : balanceValue(balance, kind),
    });
  }
  return { drafts, left };
};

/** A line that is likely money back, or a card paid off. */
const NOT_BOUGHT =
  /payment|received|thank|refund|reversal|cashback|credit|interest|zahlung|gutschrift|erstattung|paiement|rembours|virement|\bpago|abono|reembolso|devoluci|pagamento|estorno|betaling|入金|返金|返品/i;
const addsUp = (one: TableResult) =>
  one._tag === "read" && one.statement.check.status === "adds_up";
const otherWay = (way: Direction): Direction => (way === "debit" ? "credit" : "debit");
/**
 * Which way the amounts of one column went: by the marks others in it
 * carry, by the balances they come to, or by what the person says of one of them. A sign alone
 * proves nothing: banks print what was paid with a minus, without one, and with a plus.
 */
const settleWay = (
  drafts: ReadonlyArray<Draft>,
  asks: StatementReading["asks"],
  facts: Balances,
  marked: boolean,
  finish: (drafts: ReadonlyArray<Draft>, kind: Statement["kind"]) => TableResult,
): TableResult => {
  const loose = drafts.filter((draft) => draft.loose !== null);
  const card = facts.kind === "card";
  if (!card && (!asks || !loose.length)) return finish(drafts, facts.kind);
  const balances = [
    facts.openingMinor,
    facts.closingMinor,
    ...drafts.map((row) => row.balanceMinor),
  ];
  const negative = balances.some((value) => value !== null && value < 0);
  const positive = balances.some((value) => value !== null && value > 0);
  // Debt printed with a minus moves like a bank account. Cr/Dr already names the side.
  const basis = card && !marked && negative ? "account" : facts.kind;
  const unclearCard = card && !marked && negative === positive;
  const signed = loose.some((row) => row.signedAmount || row.printed.includes("+"));
  const opposite = basis === "card" ? "account" : "card";
  if (!loose.length) {
    const result = finish(drafts, basis);
    if (marked || addsUp(result)) return result;
    // When a column states the direction, its movement can disprove a summary label.
    const other = finish(drafts, opposite);
    return addsUp(other) ? other : result;
  }
  if (!asks && !signed && !unclearCard) return finish(drafts, basis);
  const by = (plus: Direction, kind = basis) =>
    finish(
      drafts.map((draft) =>
        draft.loose === null
          ? draft
          : {
              ...draft,
              direction: draft.loose === 1 ? plus : otherWay(plus),
              signedAmount: false,
            },
      ),
      kind,
    );
  // One bought, of the sign most of those have: "did you pay this" of a card paid off asks the reverse.
  const bought = loose.filter((draft) => !NOT_BOUGHT.test(`${draft.payee} ${draft.description}`));
  const shown = bought.length > 0 ? bought : loose;
  const sign = shown.filter((draft) => draft.loose === 1).length * 2 >= shown.length ? 1 : -1;
  const sample = shown.find((draft) => draft.loose === sign)!;
  if (asks?.way !== undefined) {
    const plus = sign === 1 ? asks.way : otherWay(asks.way);
    const own = by(plus);
    const other = by(plus, opposite);
    return addsUp(own) || !addsUp(other) ? own : other;
  }
  const marks = new Set(
    drafts.flatMap((draft) => (draft.loose === null && !draft.skipped ? [draft.direction] : [])),
  );
  const [mark] = marks;
  if (marks.size === 1 && mark != null && loose.every((draft) => draft.loose === 1))
    return by(otherWay(mark));
  const hasRunning = drafts.some((draft) => draft.balanceMinor !== null);
  const hasTotals = facts.openingMinor !== null && facts.closingMinor !== null;
  if (!unclearCard && (hasRunning || (hasTotals && facts.kind === "card"))) {
    const [paid, back] = [by("debit"), by("credit")];
    if (addsUp(paid) !== addsUp(back)) return addsUp(paid) ? paid : back;
    if (!addsUp(paid)) {
      const inferred = finish(drafts, basis);
      if (addsUp(inferred)) return inferred;
      if (
        ![paid, back].every(
          (result) => result._tag === "read" && result.statement.check.status === "unchecked",
        )
      )
        return basis === "card" ? paid : back;
    }
  }
  if (asks === undefined) {
    const result = signed ? by(basis === "card" ? "debit" : "credit") : finish(drafts, basis);
    if (result._tag !== "read" || result.statement.check.status === "off") return result;
    const check = {
      status: "unchecked",
      line: NO_WAY,
    } as const;
    return { _tag: "read", statement: { ...result.statement, check } };
  }
  return {
    _tag: "asks",
    ask: {
      about: "way",
      text: `${(sample.payee || sample.description).slice(0, 100)}, ${sample.printed}`.replace(
        /^, /,
        "",
      ),
    },
  };
};

/** The rows as they settle against their balances, or why they don't. */
const statementOf = (
  drafts: ReadonlyArray<Draft>,
  facts: Omit<ReturnType<typeof readFacts>, "doubted">,
  kind: Statement["kind"],
  { currency, foreign }: { currency: string; foreign: RegExp },
  isRunning: boolean,
  isOwn: boolean,
): TableResult => {
  const step = isRunning
    ? undefined
    : dailyStep(drafts.filter((draft) => !draft.skipped || draft.balanceMinor !== null));
  const basis = { ...facts, kind };
  const settled = step === undefined ? settleOrder(drafts, basis) : settleDays(drafts, basis, step);
  if (settled.problem !== undefined) {
    if (settled.problem === "ambiguous") {
      const missing =
        facts.openingMinor === null
          ? facts.closingMinor === null
            ? "an opening or closing balance"
            : "an opening balance"
          : facts.closingMinor === null
            ? "a closing balance"
            : "signed amounts";
      return {
        _tag: "no_table",
        reason: `Avalon Flow couldn't verify the order of these transactions. Send a statement with ${missing}.`,
      };
    }
    const row = drafts[settled.index]!;
    const where = `on ${row.date} (row ${settled.index + 1})`;
    if (settled.problem === "daily")
      return {
        _tag: "no_table",
        reason: `The amounts on ${row.date} don't match the day's balance. Check that day's transactions in the bank's export.`,
      };
    if (settled.problem === "unknown")
      return {
        _tag: "no_table",
        hold: true,
        reason: `Avalon Flow couldn't tell whether the amount ${where} was a debit or credit. Send a statement with a previous balance and running balances, or signed amounts.`,
      };
    const balance = row.balanceMinor === null ? "closing balance" : "running balance";
    const source = row.column === null ? "the amount" : `the ${row.column} column`;
    return {
      _tag: "no_table",
      reason: `The ${balance} and ${source} disagree ${where}. Check that row in the bank's export.`,
    };
  }
  const printed = drafts.map((draft, index): CheckedRow => {
    return {
      index,
      date: draft.date,
      description: draft.description.slice(0, 500),
      reference: draft.reference === null ? null : draft.reference.slice(0, 120),
      amountMinor: draft.amountMinor,
      direction: settled.directions[index]!,
      balanceMinor: draft.balanceMinor,
      foreign: foreignIn(draft.description, currency, foreign),
      ...(isOwn && draft.payee !== "" ? { payee: draft.payee.slice(0, 200) } : {}),
      ...(draft.skipped ? { skipped: true } : {}),
    };
  });
  const rows = step === undefined ? printed : dayEndRows(printed, step);
  const check = checkBalances(
    kind,
    settled.reversed ? rows.toReversed() : rows,
    facts.openingMinor,
    facts.closingMinor,
    currency,
  );
  return {
    _tag: "read",
    statement: {
      ...facts,
      currency,
      rows: rows.filter((row) => !row.skipped),
      check,
    },
  };
};

const movement = (kind: Statement["kind"], direction: Direction, minor: number) =>
  (direction === "credit") === (kind === "account") ? BigInt(minor) : -BigInt(minor);

type CheckedRow = StatementRow & Pick<Draft, "skipped">;
type Movement = Pick<Draft, "date" | "balanceMinor" | "amountMinor" | "direction" | "skipped"> & {
  readonly signedAmount?: boolean;
};
type Balances = Pick<Statement, "kind" | "openingMinor" | "closingMinor">;

/** Only a complete column, constant within every day and in date order, can be daily.
 * A single repeated balance amid changing same-day balances is still a broken running chain. */
const dailyStep = (rows: ReadonlyArray<Movement>) => {
  if (rows.length < 2) return undefined;
  const reversed = rows[0]!.date > rows.at(-1)!.date;
  let repeated = false;
  for (const [i, row] of rows.entries()) {
    if (row.balanceMinor === null) return undefined;
    const before = rows[i - 1];
    if (before === undefined) continue;
    if (before.date === row.date) {
      if (before.balanceMinor !== row.balanceMinor) return undefined;
      repeated = true;
    } else if (before.date > row.date !== reversed) return undefined;
  }
  return repeated ? (reversed ? -1 : 1) : undefined;
};

/** An end-of-day balance says nothing about the balance after an earlier row that day. */
const dayEndRows = (rows: ReadonlyArray<CheckedRow>, step = dailyStep(rows)) => {
  return step === undefined
    ? rows
    : rows.map((row, index) =>
        rows[index + step]?.date === row.date ? { ...row, balanceMinor: null } : row,
      );
};

const settleDays = (
  rows: ReadonlyArray<Movement>,
  { kind, openingMinor }: Balances,
  step: 1 | -1,
) => {
  const directions: Direction[] = [];
  const signed = rows.some((one) => one.signedAmount);
  let previous = openingMinor;
  let net = 0n;
  let unsigned = 0n;
  const pending: number[] = [];
  let hasGap = false;
  for (
    let index = step === 1 ? 0 : rows.length - 1;
    index >= 0 && index < rows.length;
    index += step
  ) {
    const row = rows[index]!;
    const direction = row.direction ?? (signed ? (kind === "card" ? "debit" : "credit") : null);
    if (row.skipped) {
      directions[index] = "debit";
      hasGap = true;
    } else if (direction === null) {
      pending.push(index);
      unsigned += BigInt(row.amountMinor);
    } else {
      directions[index] = direction;
      net += movement(kind, direction, row.amountMinor);
    }
    if (rows[index + step]?.date === row.date) continue;
    const change =
      previous === null || hasGap || row.balanceMinor === null
        ? null
        : BigInt(row.balanceMinor) - BigInt(previous);
    if (pending.length > 0) {
      // Only the two extremes prove that every unmarked amount went the same way.
      if (change === null || (change !== net + unsigned && change !== net - unsigned))
        return { problem: "unknown", index: pending[0]! } as const;
      for (const i of pending)
        directions[i] = change > net === (kind === "account") ? "credit" : "debit";
    } else if (change !== null && change !== net) return { problem: "daily", index } as const;
    previous = row.balanceMinor;
    net = 0n;
    unsigned = 0n;
    pending.length = 0;
    hasGap = false;
  }
  return { directions, lastStated: previous, reversed: step === -1 };
};

/** Unticked rows are also filed on Confirm, so never send an unresolved direction for review. */
const settleDirections = (
  drafts: ReadonlyArray<Movement>,
  { kind, openingMinor, closingMinor }: Balances,
  reversed: boolean,
) => {
  let previous = openingMinor === null ? null : BigInt(openingMinor);
  const signed = drafts.some((one) => one.signedAmount);
  const directions: Direction[] = [];
  let lastStated = null;
  let pending: number | undefined;
  for (let position = 0; position < drafts.length; position++) {
    const index = reversed ? drafts.length - 1 - position : position;
    const draft = drafts[index]!;
    if (draft.skipped) {
      if (pending !== undefined) return { problem: "unknown", index: pending } as const;
      previous = draft.balanceMinor === null ? null : BigInt(draft.balanceMinor);
      directions[index] = "debit";
      continue;
    }
    const balance = draft.balanceMinor ?? (position === drafts.length - 1 ? closingMinor : null);
    if (draft.balanceMinor !== null) lastStated = draft.balanceMinor;
    let direction = draft.direction;
    if (previous !== null && balance !== null && pending === undefined) {
      const moved = BigInt(balance) - previous;
      if (moved === BigInt(draft.amountMinor) || moved === -BigInt(draft.amountMinor)) {
        const inferred = moved > 0n === (kind === "account") ? "credit" : "debit";
        if (direction && direction !== inferred) return { problem: "balance", index } as const;
        direction = inferred;
      } else if (draft.balanceMinor !== null) return { problem: "balance", index } as const;
    }
    if (direction === null) {
      if (signed) direction = kind === "card" ? "debit" : "credit";
      else if (kind === "card" && previous !== null) {
        // Some cards mark only payments. The next balance proves the unmarked
        // spends only if it matches the maximum possible increase in dues.
        pending ??= index;
        direction = "debit";
      } else return { problem: "unknown", index } as const;
    }
    if (previous !== null) previous += movement(kind, direction, draft.amountMinor);
    if (pending !== undefined && balance !== null) {
      if (previous !== BigInt(balance)) return { problem: "unknown", index: pending } as const;
      pending = undefined;
    }
    if (draft.balanceMinor !== null) previous = BigInt(draft.balanceMinor);
    directions[index] = direction;
  }
  if (pending !== undefined) return { problem: "unknown", index: pending } as const;
  const fits = closingMinor === null || previous === null || previous === BigInt(closingMinor);
  return { directions, closing: previous, lastStated, fits, reversed };
};

/** Value dates can cross. Use dates to prefer an order, never to override a balance.
 * Keep directions indexed by file position for matching and Undo. */
const settleOrder = (rows: ReadonlyArray<Movement>, facts: Balances) => {
  const running = rows.some((row) => row.balanceMinor !== null);
  const first = rows[0]!.date;
  const last = rows.at(-1)!.date;
  const reversed = running && first > last;
  const preferred = settleDirections(rows, facts, reversed);
  if (!running || rows.length === 1 || (first !== last && preferred.fits)) return preferred;
  const other = settleDirections(rows, facts, !reversed);
  if (!other.fits) return preferred;
  if (!preferred.fits) return other;
  if (
    preferred.closing !== other.closing ||
    preferred.lastStated !== other.lastStated ||
    preferred.directions.some((direction, i) => direction !== other.directions[i])
  )
    return { problem: "ambiguous" } as const;
  return preferred;
};

/** A signed amount for people; only ever given one `isExact` holds. */
const signedMoney = (value: number | bigint, currency: string) => {
  const minor = BigInt(value);
  return `${minor < 0n ? "−" : ""}${formatMoney({ minor: Number(minor < 0n ? -minor : minor), currency })}`;
};
const money = signedMoney;

/**
 * Whether the statement adds up: opening plus credits less debits is closing (a card's dues go
 * the other way), and each running balance follows from the one before it. Never guessed.
 */
export const checkBalances = (
  kind: "account" | "card",
  rows: ReadonlyArray<CheckedRow>,
  opening: number | null,
  closing: number | null,
  currency: string,
): BalanceCheck => {
  const sign = (row: StatementRow) => movement(kind, row.direction, row.amountMinor);
  const tooLarge = { status: "off", line: TOO_LARGE } as const;
  let previous = opening === null ? null : BigInt(opening);
  let isBorneOut = false;
  for (const row of rows) {
    if (row.skipped) {
      previous = row.balanceMinor === null ? null : BigInt(row.balanceMinor);
      continue;
    }
    if (row.balanceMinor === null) {
      if (previous !== null) previous += sign(row);
      continue;
    }
    if (previous !== null && previous + sign(row) !== BigInt(row.balanceMinor))
      return isExact(previous + sign(row))
        ? {
            status: "off",
            line: `The running balance doesn't follow on ${row.date} (row ${row.index + 1}): ${money(previous, currency)} ${sign(row) >= 0n ? "+" : "−"} ${money(row.amountMinor, currency)} isn't the ${money(row.balanceMinor, currency)} shown. A row may be missing or misread.`,
          }
        : tooLarge;
    isBorneOut ||= previous !== null;
    previous = BigInt(row.balanceMinor);
  }
  // Totals can't come out with a payment missing, but the balances either side of it still can.
  if (rows.some((row) => row.skipped))
    return isBorneOut
      ? { status: "adds_up", line: "The balances shown follow from one another." }
      : NOT_ENOUGH;
  const total = (some: ReadonlyArray<StatementRow>, each: (row: StatementRow) => bigint) =>
    some.reduce((sum, row) => sum + each(row), 0n);
  // Without a printed opening, start at the first printed balance and check only
  // what follows. Subtracting the first transaction would make it prove itself.
  const firstIndex = opening === null ? rows.findIndex((row) => row.balanceMinor !== null) : 0;
  const first = rows[firstIndex]?.balanceMinor ?? null;
  const initial = opening ?? first;
  const end = closing ?? rows.at(-1)?.balanceMinor ?? null;
  if (initial === null || end === null || (opening === null && firstIndex === rows.length - 1))
    return NOT_ENOUGH;
  const start = BigInt(initial);
  const checked = opening === null ? rows.slice(firstIndex + 1) : rows;
  const net = total(checked, sign);
  const credits = total(
    checked.filter((row) => row.direction === "credit"),
    (row) => BigInt(row.amountMinor),
  );
  const debits = total(
    checked.filter((row) => row.direction === "debit"),
    (row) => BigInt(row.amountMinor),
  );
  if (![net, start, credits, debits, start + net].every(isExact)) return tooLarge;
  const sum =
    kind === "account"
      ? `${money(start, currency)} + credits ${money(credits, currency)} − debits ${money(debits, currency)}`
      : `${money(start, currency)} + spends ${money(debits, currency)} − payments ${money(credits, currency)}`;
  const gap = start + net - BigInt(end);
  if (gap !== 0n)
    return {
      status: "off",
      line: `It doesn't add up: ${sum} is ${money(start + net, currency)}, but the statement's closing balance is ${money(end, currency)}, ${money(gap < 0n ? -gap : gap, currency)} apart.`,
    };
  return {
    status: "adds_up",
    line:
      opening === null
        ? `After the first balance: ${sum} = ${money(end, currency)}.`
        : `It adds up: ${sum} = ${money(end, currency)}.`,
  };
};

/** A file past one of the readers' bounds: reported as unreadable, never read further. */
export class TooLarge extends Schema.TaggedError<TooLarge>()("AvalonStatementTooLarge", {
  reason: Schema.String,
}) {}
export const isTooLarge = Schema.is(TooLarge);

/** The widest line Avalon keeps and the most cells and lines it reads from one file. */
export const LINE_CAPS = { width: 256, cells: 2_000_000, lines: 100_000 } as const;
export const EMPTY_CELL: Cell = { text: "" };
const TOO_MANY = "The file has far more cells than a statement; send a shorter period.";

/** Counts every cell a reader makes, padding included, and stops it at the caps. */
export const cellBudget = () => {
  let cells = 0;
  let lines = 0;
  return {
    cells: (count: number) => {
      cells += count;
      if (cells > LINE_CAPS.cells) throw new TooLarge({ reason: TOO_MANY });
    },
    line: () => {
      lines += 1;
      if (lines > LINE_CAPS.lines) throw new TooLarge({ reason: TOO_MANY });
    },
  };
};
const cellOf = (text: string): Cell => (text === "" ? EMPTY_CELL : { text });

/** Reads CSV, or tab-, semicolon- or pipe-separated text, quotes and line breaks in quotes included. */
export const delimitedLines = (text: string): ReadonlyArray<Line> => {
  const sample = text.slice(0, 20_000).split(/\r?\n/).slice(0, 60);
  const delimiter =
    [",", "\t", ";", "|"]
      .map((one) => ({
        one,
        score: sample.filter((line) => line.split(one).length >= 4).length,
        // A day, a name and an amount: told by three only where nothing parts a line in four.
        few: sample.filter((line) => line.split(one).length === 3).length,
      }))
      .toSorted((left, right) => right.score - left.score || right.few - left.few)[0]?.one ?? ",";
  const budget = cellBudget();
  const lines: Array<Array<Cell>> = [];
  let cells: Array<Cell> = [];
  let cell = "";
  let quoted = false;
  const push = () => {
    if (cells.length < LINE_CAPS.width) {
      budget.cells(1);
      cells.push(cellOf(cell.trim()));
    }
    cell = "";
  };
  const end = () => {
    budget.line();
    lines.push(cells);
    cells = [];
  };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else if (char === '"') quoted = false;
      else if (cell.length < 4_000) cell += char;
      continue;
    }
    if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === delimiter) push();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      push();
      end();
    } else if (cell.length < 4_000) cell += char;
  }
  if (cell !== "" || cells.length > 0) {
    push();
    end();
  }
  return lines;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
const codePoint = (value: number, whole: string) =>
  Number.isInteger(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : whole;
const unescape = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,8}|#\d{1,8}|[a-z]{1,8});/gi, (whole, name: string) =>
    name.startsWith("#x") || name.startsWith("#X")
      ? codePoint(Number.parseInt(name.slice(2), 16), whole)
      : name.startsWith("#")
        ? codePoint(Number(name.slice(1)), whole)
        : (ENTITIES[name.toLowerCase()] ?? whole),
  );

/**
 * An HTML table, as some banks' ".xls" downloads are: each row's cells as text. One pass over
 * the tags, closing a cell or row where the next one starts, as browsers do.
 */
export const htmlLines = (html: string): ReadonlyArray<Line> => {
  const budget = cellBudget();
  const lines: Array<Array<Cell>> = [];
  let row: Array<Cell> | undefined;
  let cell: Array<string> | undefined;
  let size = 0;
  const endCell = () => {
    if (cell === undefined) return;
    if (row !== undefined && row.length < LINE_CAPS.width) {
      budget.cells(1);
      row.push(cellOf(unescape(cell.join("")).replace(/\s+/g, " ").trim()));
    }
    cell = undefined;
    size = 0;
  };
  const endRow = () => {
    endCell();
    if (row === undefined) return;
    budget.line();
    lines.push(row);
    row = undefined;
  };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    const text = html.slice(at, open === -1 ? html.length : open);
    if (cell !== undefined && text !== "" && size < 4_000) {
      cell.push(text);
      size += text.length;
    }
    if (open === -1) break;
    if (html.startsWith("<!--", open)) {
      const close = html.indexOf("-->", open + 4);
      at = close === -1 ? html.length : close + 3;
      continue;
    }
    const close = html.indexOf(">", open + 1);
    if (close === -1) break;
    at = close + 1;
    const head = /^(\/?)\s*([a-z][a-z0-9]{0,15})/i.exec(
      html.slice(open + 1, Math.min(close, open + 40)),
    );
    if (head === null) continue;
    const closing = head[1] === "/";
    const name = head[2]!.toLowerCase();
    if (name === "tr") {
      endRow();
      if (!closing) row = [];
    } else if (name === "td" || name === "th") {
      endCell();
      if (!closing) {
        row ??= [];
        cell = [];
      }
    } else if (name === "table" && closing) endRow();
    else if (name === "br" && cell !== undefined) cell.push(" ");
    else if ((name === "script" || name === "style") && !closing) {
      const end = new RegExp(`</${name}`, "gi");
      end.lastIndex = at;
      at = end.exec(html)?.index ?? html.length;
    }
  }
  endRow();
  return lines;
};
