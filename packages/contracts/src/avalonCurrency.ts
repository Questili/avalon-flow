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

const currencyMarks = new Map<string, ReadonlySet<string>>();
const family = (marks: string, codes: string) => {
  const currencies = words(codes);
  for (const mark of marks.split("|")) currencyMarks.set(mark.toLowerCase(), currencies);
};
const dollars =
  "USD AUD BBD BMD BND BSD BZD CAD FJD GYD HKD JMD KYD LRD NAD NZD SBD SGD SRD TTD TWD XCD";
family("$", dollars + " ARS CLP COP CUP DOP MXN UYU");
family("dollar|dollars", dollars);
family("peso|pesos", "ARS CLP COP CUP DOP MXN PHP UYU");
family("dinar|dinars", "BHD DZD IQD JOD KWD LYD RSD TND");
family("£|pound|pounds", "GBP EGP FKP GIP LBP SDG SHP SSP SYP");
family("¥|￥", "JPY CNY");
family("元", "CNY TWD HKD MOP");
family("₩", "KRW KPW");
family("Re|Rs|₨|रु|rupee|rupees", "INR LKR MUR NPR PKR SCR");
family("US$|US dollar|US dollars", "USD");
family("Canadian dollar|Canadian dollars", "CAD");
family("Australian dollar|Australian dollars", "AUD");
family("euro|euros", "EUR");
family("₽", "RUB");
family("円|yen", "JPY");
family("yuan", "CNY");
family("dirham|dirhams", "AED MAD");
family("riyal|riyals", "SAR QAR YER");
family("Fr|franc|francs", "CHF XAF XOF XPF BIF DJF GNF KMF RWF");
family("zł", "PLN");
family("kč", "CZK");
family("₺", "TRY");
family("₴", "UAH");
family("₦", "NGN");
family("฿", "THB");
family("د.إ", "AED");
family("ر.س", "SAR");
family("د.ك", "KWD");
family("RMB", "CNY");
family("RM", "MYR");
family("Rp", "IDR");
family("Tk", "BDT");
family("kr", "SEK NOK DKK ISK");
family("C$", "CAD NIO");

for (const [code, { symbol }] of Object.entries(ROWS))
  if (symbol && !currencyMarks.has(symbol.toLowerCase())) family(symbol, code);

export const avalonWrittenWith = (word: string, home = "") => {
  if (isAvalonCurrency(word)) return new Set([word]);
  const mark = word.trim().replace(/\.$/u, "").replace(/\s+/gu, " ").toLowerCase();
  const codes = currencyMarks.get(mark);
  return /^(?:re|rm|rp|tk|fr)$/u.test(mark) && !codes?.has(home) ? undefined : codes;
};

const scales = new Map<string, bigint>();
for (const [factor, names] of [
  [1_000n, "k thousand"],
  [10_000n, "万 萬"],
  [100_000n, "l lakh lakhs lac lacs लाख"],
  [1_000_000n, "m million millions mn mio"],
  [10_000_000n, "crore crores"],
  [100_000_000n, "億 亿"],
  [1_000_000_000n, "billion billions bn mrd"],
] as const)
  for (const word of names.split(" ")) scales.set(word, factor);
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

/** Exact integer minor units from unsigned whole/fraction digit strings and scale factor. */
export const avalonScaleMinor = (
  whole: string,
  fraction: string,
  decimals: number,
  multiplier = 1n,
): { readonly minor: number } | { readonly reason: "precision" | "overflow" } => {
  if (!/^\d+$/u.test(whole) || (fraction !== "" && !/^\d+$/u.test(fraction)))
    return { reason: "overflow" };
  const scaled = BigInt(whole + fraction) * multiplier * 10n ** BigInt(decimals);
  const divisor = 10n ** BigInt(fraction.length);
  if (scaled % divisor !== 0n) return { reason: "precision" };
  const minor = scaled / divisor;
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return { reason: "overflow" };
  return { minor: Number(minor) };
};

/** One unsigned figure, preserving all digits until the caller applies its own precision. */
export const avalonFigure = (number: string, format: AvalonNumberFormat = {}) => {
  const normalized = number.replace(/[\p{Zs}_]/gu, " ").replace(/’/gu, "'");
  const marks = marksOf(format.locale);
  const read = (decimal: string, group: string) => {
    const [whole, fraction, extra] = normalized.split(decimal, 3);
    if (!whole || extra !== undefined || (fraction !== undefined && !/^\d{1,18}$/u.test(fraction)))
      return undefined;
    const altGroup = whole.match(/[ ']/u)?.[0] ?? group;
    const digits = whole.replaceAll(altGroup, "");
    if (!/^\d{1,18}$/u.test(digits)) return undefined;
    if (
      whole !== digits &&
      (digits.startsWith("0") ||
        !(["western", "indian"] as const).some(
          (style) => avalonGroupDigits(digits, style).replaceAll(",", altGroup) === whole,
        ))
    )
      return undefined;
    return { whole: digits, fraction: fraction ?? "" };
  };
  if (format.decimalMark !== undefined)
    return read(format.decimalMark, format.decimalMark === "." ? "," : ".");
  const local = marks && read(marks.decimal, marks.group === "\u00a0" ? " " : marks.group);
  if (local) return local;
  // A pasted value can use the other convention if it has only one valid reading.
  const standard = read(".", ",");
  const comma = read(",", ".");
  if (marks && standard && comma && standard.whole !== comma.whole) return undefined;
  return standard ?? comma;
};

export interface AvalonMoneyOptions extends AvalonNumberFormat {
  readonly fixed?: string | undefined;
  readonly source?: "file" | "tool" | "bank" | undefined;
}
type Reading =
  | { reason: "printed" | "inferred"; money: AvalonMoney }
  | { reason?: "invalid" | "decimal" | "currency"; error: string };

export const AVALON_FIGURE = /(?:(?<![Rr][Ss])[.,])?\d(?:[\d.,٫٬'’_\p{Zs}]*\d)?/u;
const PART =
  /(?:US|Canadian|Australian)[\p{Zs}\t]+dollars?\.?|\p{L}{1,3}\p{Sc}|\p{Sc}|[元円万萬億亿]|\p{L}\.\p{L}\.?|[\p{L}\p{M}]+\.?|[+−–—-]|\([\p{L}]+\)/giu;
const credit = /^(?:credit|cr)$/iu;
const negative = /^(?:dr|debit|od|overdrawn|overdraft|negative|minus|[-−–—])$/iu;
const plain = (word: string) => word.replace(/^\(|\)$|\.$/gu, "");

const sign = /[+−–—-]/u;
const gap = String.raw`[\p{Zs}\t]*`;
const LEFT = new RegExp(`(${sign.source}|(?<![\\p{L}\\p{M}])(?:${PART.source}))${gap}$`, "iu");
const RIGHT = new RegExp(`^${gap}([万萬億亿]|(?:${PART.source})(?![\\p{L}\\p{M}]))`, "iu");
/** The same vocabulary, without interpreting the words or choosing a currency. */
export function avalonAmountSpan(text: string, start: number, end: number, home?: string) {
  for (const direction of [LEFT, RIGHT]) {
    for (let n = 0; n < 16; n++) {
      const left = direction === LEFT;
      const near = left ? text.slice(Math.max(0, start - 64), start) : text.slice(end, end + 64);
      const hit = direction.exec(near);
      if (!hit) break;
      const token = plain(hit[1]!);
      if (!left && token === "+") break;
      if (
        !/^(?:[+−–—-]|cents?|paise|pence|mil|paisa)$/u.test(token) &&
        !credit.test(token) &&
        !negative.test(token) &&
        !scales.has(token.toLowerCase()) &&
        !moneyWord.test(token) &&
        !/\p{Sc}/u.test(token) &&
        !avalonWrittenWith(token, home)
      )
        break;
      if (left) start -= hit[0].length;
      else end += hit[0].length;
    }
  }
  const before = /\(\p{Zs}*$/u.exec(text.slice(Math.max(0, start - 64), start));
  end += /^\p{Zs}*\/-/u.exec(text.slice(end, end + 64))?.[0].length ?? 0;
  const after = /^\p{Zs}*\)/u.exec(text.slice(end, end + 64));
  if (before && after) return { start: start - before[0].length, end: end + after[0].length };
  return { start, end };
}

/** One bounded amount. A fixed currency is a constraint, not a suggestion. */
export const parseAvalonMoney = (
  text: string,
  fallback: string,
  format: AvalonMoneyOptions = {},
): Reading => {
  const quoted = text.slice(0, 40);
  const invalid: Reading = {
    reason: "invalid",
    error: quoted + " is not an amount. Give a number such as 4200, 4,200.50 or 12k.",
  };
  if (text.length > 200) return invalid;
  const raw = text
    .trim()
    .replace(/(\d)\.$/u, "$1")
    .replace(/\s+only$/iu, "")
    .replace(/^'\s*/u, "")
    .replace(ROUGHLY, "");
  const bracket = /^([^\d()]*)\(([^()]*\d[^()]*)\)([^\d()]*)$/u.exec(raw);
  const body = (bracket ? bracket[1]! + bracket[2]! + bracket[3]! : raw).replace(/\s*\/-\s*$/u, "");
  const hit = AVALON_FIGURE.exec(body);
  if (!hit) return invalid;
  let minus = Boolean(bracket);
  let signed = minus;
  let multiplier = 1n;
  let codes: string[] | undefined;
  const unit = format.fixed ?? fallback;
  let usual: string | undefined;
  const conflict: Reading = {
    error: format.fixed
      ? "This is kept in " + format.fixed + "."
      : quoted + " names two currencies. Give one amount.",
  };
  // People type "2 cr" for crore; a file, a mail or a tool may be quoting a bank's credit.
  const typed = !format.source && !format.decimalMark;
  const before = body.slice(0, hit.index);
  const after = body.slice(hit.index + hit[0].length);
  if (/\d/u.test(after)) return { error: "Write the whole amount as one number." };
  for (const [i, part] of [before, after].entries()) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.replace(PART, "").trim()) return invalid;
    for (const token of trimmed.match(PART) ?? []) {
      const word = plain(token);
      const crore = /^cr$/iu.test(word) && format.source !== "bank";
      const factor = i === 1 && (crore && typed ? 10_000_000n : scales.get(word.toLowerCase()));
      if (factor) {
        if (factor <= multiplier) return invalid;
        multiplier *= factor;
        continue;
      }
      if (crore && !typed)
        return {
          error: '"Cr" can mean crore or credit. Write "' + hit[0] + ' crore" or the full amount.',
        };
      if (word === "+" || negative.test(word) || credit.test(word)) {
        if (signed) return { error: "Give one sign for the amount." };
        signed = true;
        minus = negative.test(word);
        continue;
      }
      const candidates = avalonWrittenWith(word.toUpperCase(), unit);
      if (!candidates) return invalid;
      if (/^(?:[£元₩₨]|rs|रु)$/iu.test(word) || (!format.source && /^[$¥￥]$/u.test(word)))
        usual = candidates.values().next().value;
      codes = codes ? codes.filter((c) => candidates.has(c)) : [...candidates];
      if (!codes.length || (format.fixed && !codes.includes(format.fixed))) return conflict;
    }
  }
  const currency = !codes || codes.includes(unit) ? unit : codes.length === 1 ? codes[0] : usual;
  if (!currency || !isAvalonCurrency(currency))
    return { reason: "currency", error: "Give the currency code with the amount." };
  const { decimals, grouping } = avalonCurrency(currency);
  const number = hit[0].replace(/^([.,])/u, "0$1");
  const single = /^[1-9]\d{0,2}([.,])\d{3}$/u.exec(number)?.[1];
  if (single && !format.decimalMark) {
    const marks = marksOf(format.locale);
    const fractionFits = decimals === 3 || multiplier !== 1n;
    if (decimals === 3 && (marks?.decimal === "٫" || (format.source && single === "."))) {
      format = { ...format, decimalMark: "." };
    } else if (
      marks
        ? single !== marks.group && (single !== marks.decimal || !fractionFits)
        : single === "." || fractionFits
    ) {
      const whole = Number(number.replace(single, "")) * Number(multiplier) * (minus ? -1 : 1);
      const fraction = whole / 1000;
      return {
        reason: "decimal",
        error:
          fractionFits || whole % 10 ** (3 - decimals) === 0
            ? `"${quoted}" can be read two ways. Type ${whole} or ${fraction}${String(fraction) === quoted ? "0" : ""}.`
            : `"${quoted}" has too many decimal places. Did you mean ${whole}?`,
      };
    }
  }
  const found =
    avalonFigure(number, format) ??
    (format.decimalMark && /^\d+[.,]\d{1,2}$/u.test(number) ? avalonFigure(number) : undefined);
  if (
    !found ||
    (decimals === 0 &&
      found.fraction &&
      multiplier === 1n &&
      number.includes(",") &&
      !number.includes("."))
  ) {
    const digits = number.replace(/[,.]/gu, "");
    if (!/^\d{1,18}$/u.test(digits) || digits === number) return invalid;
    const example =
      decimals > 0 && digits.length > decimals
        ? digits.slice(0, -decimals) + "." + digits.slice(-decimals)
        : avalonGroupDigits(digits, grouping);
    return {
      reason: "invalid",
      error: quoted + " is not an amount. Write it as " + digits + " or " + example + ".",
    };
  }
  const scaled = avalonScaleMinor(found.whole, found.fraction, decimals, multiplier);
  if ("reason" in scaled)
    return {
      error:
        scaled.reason === "overflow"
          ? quoted + " is too large an amount."
          : decimals === 0
            ? currency + " amounts must be whole numbers."
            : "This takes up to " + decimals + " decimal places in " + currency + ".",
    };
  return {
    reason: codes && (codes.length === 1 || usual) ? "printed" : "inferred",
    money: { minor: minus && scaled.minor ? -scaled.minor : scaled.minor, currency },
  };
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

// Keep even an unsupported currency word in a mail quote, so it cannot become local money.
const moneyWord = new RegExp(`^${AVALON_MONEY_WORD}$`, "iu");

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
    if (!/\d/u.test(word) || /^[a-z]\d/iu.test(word)) return false;
    const [before, after] = [near(words[index - 1]), near(words[index + 1])];
    return [`${before} ${word} ${after}`, `${before} ${word}`, `${word} ${after}`, word].some(
      (said) =>
        "money" in parseAvalonMoney(said, "XXX", { decimalMark: "." }) ||
        ([...said.matchAll(PART)].some(
          ([part]) => !/^[ml]$/iu.test(part) && scales.has(part.toLowerCase()),
        ) &&
          "money" in parseAvalonMoney(said, "USD")),
    );
  });
};
