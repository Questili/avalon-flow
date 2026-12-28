import type { AvalonMoney } from "./avalonMoney.ts";

/**
 * Avalon's one description of each currency, and the one way an amount is written and read back.
 * The server, generated documents, agents' text and both clients all go through here; adding a
 * currency is one row. Stored `minor` amounts use `decimals`, which follow CLDR as Node's Intl
 * reports them (`avalonCurrency.test.ts` holds the two together), so nothing already stored moves.
 */

export interface AvalonCurrencyInfo {
  readonly code: string;
  /** Minor units per major one, as a power of ten: 2 for USD, 0 for JPY and PKR, 3 for KWD. */
  readonly decimals: number;
  /** What precedes an amount: "$", "₹", or the code and a no-break space ("PKR 1,500"). */
  readonly symbol: string;
  /** "indian" groups lakh and crore (12,34,567); "western" groups thousands. */
  readonly grouping: "indian" | "western";
  /** The major and minor unit as a document writes them in words: the code and nothing where unknown. */
  readonly major: string;
  readonly minor: string;
}

const ZERO_DECIMALS =
  "AFN ALL BIF CLP COP DJF GNF HUF IDR IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PKR PYG RWF SLL SOS SYP UGX VND VUV XAF XOF XPF YER";
const THREE_DECIMALS = "BHD JOD KWD LYD OMR TND";
const CODES = `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN
BZD CAD CDF CHF CLP CNY COP CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL
GHS GIP GMD GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF
KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR
MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG
SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD
UYU UZS VES VND VUV WST XAF XCD XCG XDR XOF XPF XSU YER ZAR ZMW ZWG ZWL`;

/** Where a currency differs from "its code, two decimals, thousands, no unit words". */
const ROWS: Readonly<Record<string, Partial<Omit<AvalonCurrencyInfo, "code" | "decimals">>>> = {
  INR: { symbol: "₹", grouping: "indian", major: "Rupees", minor: "Paise" },
  USD: { symbol: "$", major: "US Dollars", minor: "Cents" },
  EUR: { symbol: "€", major: "Euros", minor: "Cents" },
  GBP: { symbol: "£", major: "Pounds", minor: "Pence" },
  AED: { major: "Dirhams", minor: "Fils" },
  SGD: { symbol: "S$", major: "Singapore Dollars", minor: "Cents" },
  AUD: { symbol: "A$", minor: "Cents" },
  BHD: { minor: "Fils" },
  BRL: { symbol: "R$", minor: "Centavos" },
  CAD: { symbol: "CA$", minor: "Cents" },
  CNY: { symbol: "CN¥" },
  HKD: { symbol: "HK$", minor: "Cents" },
  ILS: { symbol: "₪" },
  JPY: { symbol: "¥", major: "Yen" },
  KRW: { symbol: "₩" },
  KWD: { minor: "Fils" },
  MXN: { symbol: "MX$", minor: "Centavos" },
  NZD: { symbol: "NZ$", minor: "Cents" },
  OMR: { minor: "Baisa" },
  PHP: { symbol: "₱", minor: "Centavos" },
  QAR: { minor: "Dirhams" },
  SAR: { minor: "Halalas" },
  TWD: { symbol: "NT$" },
  VND: { symbol: "₫" },
  XCD: { symbol: "EC$" },
};

const words = (list: string) => new Set(list.split(/\s+/));
const ZERO = words(ZERO_DECIMALS);
const THREE = words(THREE_DECIMALS);
/** ISO 4217's own code for no currency: what a company keeps until its country is chosen. Never stored on money. */
export const AVALON_NO_CURRENCY = "XXX";
/** The home currency of a profile stored before companies chose theirs, and of a Space's own examples. */
export const AVALON_DEFAULT_HOME_CURRENCY = "INR";
/** Every ISO 4217 code Avalon accepts. */
export const AVALON_CURRENCY_CODES: ReadonlySet<string> = words(CODES);
export const isAvalonCurrency = (code: string) => AVALON_CURRENCY_CODES.has(code);

/** A currency's description; an unknown code reads as its code with two decimals. */
export const avalonCurrency = (code: string): AvalonCurrencyInfo => {
  const row = ROWS[code] ?? {};
  return {
    code,
    decimals: ZERO.has(code) ? 0 : THREE.has(code) ? 3 : 2,
    symbol: code === AVALON_NO_CURRENCY ? "" : (row.symbol ?? `${code}\u00a0`),
    grouping: row.grouping ?? "western",
    major: row.major ?? code,
    minor: row.minor ?? "",
  };
};

/** Received major units per one owed major unit, rounded to six places. Owed must be positive. */
export const avalonImpliedRate = (owed: AvalonMoney, received: AvalonMoney): string => {
  const microsPerUnit = 1_000_000n;
  const scale = avalonCurrency(owed.currency).decimals - avalonCurrency(received.currency).decimals;
  const numerator = BigInt(received.minor) * microsPerUnit * 10n ** BigInt(Math.max(scale, 0));
  const denominator = BigInt(owed.minor) * 10n ** BigInt(Math.max(-scale, 0));
  const micros = (numerator * 2n + denominator) / (denominator * 2n);
  return `${micros / microsPerUnit}.${String(micros % microsPerUnit).padStart(6, "0")}`;
};

/** Digits grouped with commas: thousands, or lakh and crore (12,34,567). */
export const avalonGroupDigits = (digits: string, grouping: AvalonCurrencyInfo["grouping"]) =>
  grouping === "indian" && digits.length > 3
    ? `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${digits.slice(-3)}`
    : digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

const SCALES = {
  indian: [
    [1e7, "Cr"],
    [1e5, "L"],
    [1e3, "K"],
  ],
  western: [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ],
} as const;
const trimmed = (value: number) => {
  const text = value.toFixed(2);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
};
/** A size for an axis: `4.2L` and `1.5Cr` when grouped the Indian way, `4.2K` and `1.5M` otherwise. */
export const avalonCompactNumber = (value: number, grouping: AvalonCurrencyInfo["grouping"]) => {
  const scale = SCALES[grouping].find(([at]) => value >= at);
  return scale === undefined ? trimmed(value) : `${trimmed(value / scale[0])}${scale[1]}`;
};

export interface AvalonMoneyFormat {
  /** "always" writes every minor digit (`₹1,200.00`), "some" only when they aren't all zero. */
  readonly cents?: "always" | "some";
  /** "compact" is for a chart axis: `₹4.2L`, `$1.5M`; never exact. */
  readonly style?: "full" | "compact";
  /** The bare exact number a spreadsheet or a form field takes: `-1200.50`, no symbol or grouping. */
  readonly bare?: boolean;
  readonly minus?: string;
  /** Written as this locale writes numbers, for a page someone keeps: `€1.234,56`. */
  readonly locale?: string;
}

/** The thousands and decimal marks of a locale; none where it writes them as English does. */
const marksOf = (locale: string | undefined) => {
  if (locale === undefined) return undefined;
  const parts = new Intl.NumberFormat(locale).formatToParts(12345.5);
  const mark = (type: string) => parts.find((one) => one.type === type)?.value;
  return {
    group: (mark("group") ?? ",").replace("\u202f", "\u00a0"),
    decimal: mark("decimal") ?? ".",
  };
};

/** An exact amount as people read it: `₹4,20,000.00`, `$1,200.50`, `¥1,200`, `-PKR 1,500`. */
export const formatAvalonMoney = (
  minor: number | bigint,
  currency: string,
  format: AvalonMoneyFormat = {},
): string => {
  const info = avalonCurrency(currency);
  const value = BigInt(minor);
  const size = value < 0n ? -value : value;
  const sign = value < 0n ? (format.minus ?? "-") : "";
  const unit = 10n ** BigInt(info.decimals);
  if (format.style === "compact") {
    return `${sign}${info.symbol}${avalonCompactNumber(Number(size) / Number(unit), info.grouping)}`;
  }
  const part = size % unit;
  const fraction =
    info.decimals > 0 && (format.cents === "always" || part !== 0n)
      ? `.${part.toString().padStart(info.decimals, "0")}`
      : "";
  const whole = (size / unit).toString();
  if (format.bare === true) return `${sign}${whole}${fraction}`;
  const marks = marksOf(format.locale);
  const grouped = avalonGroupDigits(whole, info.grouping);
  return marks === undefined
    ? `${sign}${info.symbol}${grouped}${fraction}`
    : `${sign}${info.symbol}${grouped.replaceAll(",", marks.group)}${fraction.replace(".", marks.decimal)}`;
};

const escape = (text: string) => text.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&");
// Every symbol a currency is written with, plus the ways people type the common ones, longest
// first so "A$" is read before "$" and "US$" before both.
const NAMED: ReadonlyArray<readonly [RegExp, string]> = [
  ...Object.entries(ROWS).flatMap(([code, row]) =>
    row.symbol === undefined ? [] : [[row.symbol, code] as const],
  ),
  ["US$", "USD"] as const,
]
  .sort(([a], [b]) => b.length - a.length)
  .map(([symbol, code]) => [new RegExp(`(?<!\\p{L})${escape(symbol)}`, "gu"), code] as const);
/** Words and marks people write for a currency beside its code and its symbol. */
export const AVALON_SPOKEN_CURRENCIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\brs\.?(?=\s|\d|$)|\brupees?\b/giu, "INR"],
  [/￥|円/gu, "JPY"],
  [/元/gu, "CNY"],
  [/(?<!\p{L})zł(?!\p{L})/giu, "PLN"],
  [/(?<!\p{L})kč(?!\p{L})/giu, "CZK"],
  [/₺/gu, "TRY"],
  [/₴/gu, "UAH"],
  [/₦/gu, "NGN"],
  [/฿/gu, "THB"],
  [/د\.إ\.?/gu, "AED"],
  [/ر\.س\.?/gu, "SAR"],
  [/د\.ك\.?/gu, "KWD"],
];
/** Currencies written with one mark: it means the one the amount would be in anyway, where that is among them. */
const SHARED: Readonly<Record<string, ReadonlySet<string>>> = {
  USD: words(
    "ARS AUD BBD BMD BND BSD BZD CAD CLP COP CUP DOP FJD GYD HKD JMD KYD LRD MXN NAD NZD SBD SGD SRD TTD TWD UYU XCD",
  ),
  GBP: words("EGP FKP GIP LBP SDG SHP SSP SYP"),
  JPY: words("CNY"),
  CNY: words("TWD HKD MOP"),
  INR: words("LKR MUR NPR PKR SCR"),
};
/** Marks that name one currency and no other. */
const PLAIN_MARK = /^(?:US\$|円|\p{L}+[$¥])$/u;
/** The currency a mark or word says, where the amount would else be in `fallback`. */
export const avalonMarkedCurrency = (code: string, said: string, fallback: string): string =>
  !PLAIN_MARK.test(said.trim()) && SHARED[code]?.has(fallback) === true ? fallback : code;
let marks: Map<string, Set<string>> | undefined;
const plainMark = (mark: string) => {
  const bare = mark.replace(/\.$/u, "");
  return bare.length > 1 ? bare.toLowerCase() : bare;
};
/** Every currency written with a mark or called by a name, by locale data: "$" and "pounds" are many. */
export const avalonWrittenWith = (mark: string): ReadonlySet<string> | undefined => {
  if (marks === undefined) {
    marks = new Map();
    const add = (said: string, currency: string) =>
      marks!.set(plainMark(said), (marks!.get(plainMark(said)) ?? new Set()).add(currency));
    for (const currency of AVALON_CURRENCY_CODES)
      for (const currencyDisplay of ["narrowSymbol", "name"] as const) {
        const format = new Intl.NumberFormat("en", {
          style: "currency",
          currency,
          currencyDisplay,
        });
        for (const count of [1, 2]) {
          const said = format.formatToParts(count).find((one) => one.type === "currency")?.value;
          if (said === undefined) continue;
          add(said, currency);
          if (currencyDisplay === "name") add(said.split(" ").at(-1)!, currency);
        }
      }
  }
  return marks.get(plainMark(mark));
};
const MULTIPLIERS: ReadonlyArray<readonly [RegExp, bigint]> = [
  [/\b(?:crores?|cr)\b/giu, 10_000_000n],
  [/\b(?:lakhs?|lacs?|lakh)\b/giu, 100_000n],
  [/\b(?:billions?|bn|mrd)\b/giu, 1_000_000_000n],
  [/\b(?:millions?|mn|mio)\b/giu, 1_000_000n],
  [/[億亿]/gu, 100_000_000n],
  [/[万萬]/gu, 10_000n],
  [/\b(?:thousand|k)\b|(?<=\d)k\b/giu, 1_000n],
];
// Read in an amount only, never when spotting money in a title, where "5 m" or "10L" is a size.
const SHORT_MULTIPLIERS: ReadonlyArray<readonly [RegExp, bigint]> = [
  [/(?<=\d\s?)m\b/giu, 1_000_000n],
  [/(?<=\d\s?)l\b/giu, 100_000n],
];
// A rough figure is still the figure: "~90k", "about 9 lakh".
const ROUGHLY = /^(?:~|≈|about|around|approx\.?|approximately|roughly|nearly|almost)\s*/iu;

export interface AvalonNumberFormat {
  readonly locale?: string | undefined;
  readonly decimalMark?: "." | "," | undefined;
}

/** Form defaults are ungrouped decimal strings, not user input to be guessed at. */
export const avalonLocalFigure = (canonical: string, locale?: string) =>
  locale && /^-?\d+\.\d+$/u.test(canonical)
    ? canonical.replace(".", marksOf(locale)!.decimal)
    : canonical;

/** One unsigned figure, preserving all digits until the caller applies its own precision. */
export const avalonFigure = (number: string, format: AvalonNumberFormat = {}) => {
  const marks = marksOf(format.locale);
  const read = (decimal: string, group: string) => {
    const [whole, fraction, extra] = number.split(decimal, 3);
    if (!whole || extra !== undefined || (fraction !== undefined && !/^\d{1,18}$/u.test(fraction)))
      return undefined;
    const digits = whole.replaceAll(group, "");
    if (!/^\d{1,18}$/u.test(digits)) return undefined;
    if (
      whole !== digits &&
      (digits.startsWith("0") ||
        !(["western", "indian"] as const).some(
          (style) => avalonGroupDigits(digits, style).replaceAll(",", group) === whole,
        ))
    )
      return undefined;
    return { whole: digits, fraction: fraction ?? "" };
  };
  if (format.decimalMark !== undefined)
    return read(format.decimalMark, format.decimalMark === "." ? "," : ".");
  const local = marks && read(marks.decimal, marks.group);
  if (local) return local;
  // A pasted value can use the other convention if it has only one valid reading.
  const standard = read(".", ",");
  const comma = read(",", ".");
  if (marks && standard && comma && number !== standard.whole) return undefined;
  return standard ?? comma;
};

/**
 * A spoken or written amount in minor units: "4.2 lakh", "₹1,23,456.78", "$12.5", "1.5 crore",
 * "12k", "9L", "1.2m", "~90k", "about 90k", "JPY 1500", "-20", "1.234,56 EUR". The currency is the one the text names, else
 * `fallback`; naming two, a grouping that reads no one way, more decimals than the currency has,
 * or a figure past a safe integer is refused with why. Below zero is the caller's to take or not.
 */
export const parseAvalonMoney = (
  text: string,
  fallback: string,
  format: AvalonNumberFormat = {},
): { readonly money: AvalonMoney } | { readonly error: string; readonly ambiguous?: true } => {
  let rest = text.trim().replace(/\/-$/u, "").replace(ROUGHLY, "");
  const named = new Set<string>();
  for (const [pattern, code] of [...NAMED, ...AVALON_SPOKEN_CURRENCIES])
    rest = rest.replace(pattern, (said) => {
      named.add(avalonMarkedCurrency(code, said, fallback));
      return " ";
    });
  rest = rest.replace(/\b[A-Za-z]{3}\b/gu, (word) => {
    const code = word.toUpperCase();
    if (!isAvalonCurrency(code)) return word;
    named.add(code);
    return " ";
  });
  let multiplier = 1n;
  for (const [pattern, factor] of [...MULTIPLIERS, ...SHORT_MULTIPLIERS])
    rest = rest.replace(pattern, () => {
      multiplier *= factor;
      return " ";
    });
  const signed = rest.replace(/[\s_]|(?<=\d)['’](?=\d{3}(?!\d))/gu, "");
  const negative = /^[-\u2212]/u.test(signed);
  const number = negative ? signed.slice(1) : signed;
  const quoted = text.slice(0, 40);
  if (named.size > 1) return { error: `${quoted} names two currencies. Give one amount.` };
  const currency = named.values().next().value ?? fallback;
  if (!isAvalonCurrency(currency))
    return { error: `${currency.slice(0, 10)} is not a currency code such as USD.` };
  const { decimals, grouping } = avalonCurrency(currency);
  if (
    !format.locale &&
    !format.decimalMark &&
    /^[1-9]\d{0,2}[.,]\d{3}$/u.test(number) &&
    (number.includes(".") || decimals === 3)
  )
    return {
      ambiguous: true,
      error: `${quoted} can be read two ways. Enter the amount without grouping or specify the decimal separator.`,
    };
  const found = avalonFigure(number, format);
  if (
    found === undefined ||
    (decimals === 0 && found.fraction && number.includes(",") && !number.includes("."))
  ) {
    const digits = number.replace(/[,.]/gu, "");
    if (/^\d{1,18}$/u.test(digits) && digits !== number)
      return {
        error: `${quoted} is not an amount. Write it as ${digits} or ${
          decimals > 0 && digits.length > decimals
            ? `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
            : avalonGroupDigits(digits, grouping)
        }.`,
      };
    return { error: `${quoted} is not an amount. Give a number such as 4200, 4,200.50 or 12k.` };
  }
  const { fraction } = found;
  const scaled = BigInt(found.whole + fraction) * multiplier * 10n ** BigInt(decimals);
  const divisor = 10n ** BigInt(fraction.length);
  if (scaled % divisor !== 0n)
    return {
      error: `${quoted} has more decimals than ${currency} has; round it to ${decimals}.`,
    };
  const minor = scaled / divisor;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER))
    return { error: `${quoted} is too large an amount.` };
  return { money: { minor: Number(negative ? -minor : minor), currency } };
};

/** RegExp source, for the "u" flag: a mark any currency is written with, before or after a figure. */
export const AVALON_MONEY_MARK = String.raw`(?:\p{Sc}|円|元|د\.إ|ر\.س|د\.ك)`;
/** RegExp source, for "iu": a word or code that says money. Codes that are also English words are out. */
export const AVALON_MONEY_WORD = `(?:${[
  String.raw`rs\.?|kr\.?|zł|kč|rupees?|dollars?|bucks|euros?|pounds?|dirhams?|riyals?|dinars?|yen|yuan|rmb|reais|pesos?|francs?|kron(?:er|or|ur)|liras?|baht|ringgit|rupiah|shekels?|nairas?|shillings?|rand`,
  ...[...AVALON_CURRENCY_CODES].filter(
    (code) => !/^(?:ALL|AMD|ANG|BAM|BOB|COP|CUP|GEL|LAK|MAD|MOP|PEN|RON|SOS|TOP|TRY)$/.test(code),
  ),
].join("|")})`;

const EDGES = /^[("'“‘[]+|[)"'”’\]:;,!?]+$|\.$/gu;
/**
 * Whether free text holds a figure `parseAvalonMoney` reads as money by its marks alone: a symbol,
 * a code, a currency word or a multiplier ("₹4,200", "0 INR", "45k"). A bare "4,200 owed" isn't,
 * and a three-letter code counts only in capitals, so "try 3 options" stays words.
 */
export const mentionsAvalonMoney = (text: string) => {
  const words = text.split(/[\s/]+/u).map((word) => word.replace(EDGES, ""));
  const near = (word: string | undefined) =>
    word === undefined || (/^[a-z]{3}$/iu.test(word) && word !== word.toUpperCase()) ? "" : word;
  return words.some((word, index) => {
    if (!/\d/u.test(word)) return false;
    const [before, after] = [near(words[index - 1]), near(words[index + 1])];
    return [`${before} ${word} ${after}`, `${before} ${word}`, `${word} ${after}`, word].some(
      (said) =>
        "money" in parseAvalonMoney(said, "XXX") ||
        (MULTIPLIERS.some(([pattern]) => said.search(pattern) >= 0) &&
          "money" in parseAvalonMoney(said, "USD")),
    );
  });
};
