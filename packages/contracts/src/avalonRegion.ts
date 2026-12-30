/**
 * What a company's country decides for it: the currency it keeps its books in, the month its
 * financial year starts, the tax it charges, and what its papers and forms call things. One row
 * per country, by ISO 3166 code. A country with no row reads the plain words and names its own tax.
 */

/** How a number is written once its spaces are out, in classes a RegExp and GLOB both read. */
export interface AvalonWritten {
  readonly like: string;
  readonly say: string;
  /** One that fits, with room in its last long run of digits to count up. */
  readonly such: string;
}

/** What papers and forms say. A row gives only where its country differs from `PLAIN`. */
export interface AvalonRegionWords {
  /** The heading of an invoice that charges tax, and of one from a registered company that charges none. */
  readonly invoice: string;
  readonly untaxedInvoice: string;
  /** The code goods and services are classed by. */
  readonly itemCode: string;
  /** Tax a client keeps back from a payment and hands to the tax office itself. */
  readonly withheldTax: string;
  /** The way to pay from a phone. */
  readonly paymentApp: string;
  readonly accountNumber: string;
  /** Where its row names no number or code of its own. */
  readonly taxNumber: string;
  readonly bankCode: string;
  /** What an invoice says when the client accounts for the tax. */
  readonly customerPays: string;
  /** The price a tax is worked out on. */
  readonly beforeTax: string;
  /** Beside a total spelled out, and at the foot of a page nobody signs. Empty where neither is the custom. */
  readonly amountInWords: string;
  readonly unsigned: string;
}
const PLAIN: AvalonRegionWords = {
  invoice: "Invoice",
  untaxedInvoice: "Invoice",
  itemCode: "Item code",
  withheldTax: "Tax withheld",
  paymentApp: "Payment app",
  accountNumber: "Account number",
  taxNumber: "Tax number",
  bankCode: "Bank code",
  customerPays: "Reverse charge: the customer accounts for the tax.",
  beforeTax: "Before tax",
  amountInWords: "",
  unsigned: "",
};

export interface CompanyRegion {
  readonly currency: string;
  readonly financialYearStartMonth: number;
  /** The tax a company here charges, as its invoices name it. Null where there is none. */
  readonly tax: string | null;
  readonly taxIdLabel: string;
  /** The Dates list's first categories: the filings this country asks of a company. */
  readonly filings: ReadonlyArray<readonly [key: string, label: string]>;
  readonly words?: Partial<AvalonRegionWords>;
  /** The company's own tax number, where every one is written alike. */
  readonly ownTaxNumber?: AvalonWritten;
  /** The code beside an account number that says which bank, where one is used. */
  readonly bankCode?: AvalonWritten & { readonly label: string };
  /** A second tax on the same price, set by the province: "QST" beside GST. Its examples. */
  readonly secondTax?: string;
  /** What a document says in place of its tax lines when the company is not registered for it. */
  readonly notRegistered?: string;
  readonly customerAccounts?: string;
  /**
   * A tax split by state: halves within one, whole across two, none on an export under an
   * undertaking. Its papers then say where a thing is supplied and carry these words.
   */
  readonly byState?: {
    readonly central: string;
    readonly across: string;
    readonly exported: string;
    readonly exportTaxed: string;
  };
  /** How numbers in anyone's records are written here; one from abroad goes in a field of its own. */
  readonly written?: Readonly<
    Partial<Record<"tax_number" | "bank_code" | "postcode", AvalonWritten>>
  >;
}

const LETTER = "[A-Z]";
const DIGIT = "[0-9]";
const EITHER = "[0-9A-Z]";

const GSTIN: AvalonWritten = {
  like: `${DIGIT.repeat(2)}${LETTER.repeat(5)}${DIGIT.repeat(4)}${LETTER}[1-9A-Z]Z${EITHER}`,
  say: "That isn't a GSTIN. It has 15 letters and digits.",
  such: "29ABCDE1234F1Z5",
};
const IFSC: AvalonWritten = {
  like: `${LETTER.repeat(4)}0${EITHER.repeat(6)}`,
  say: "That isn't an IFSC. It has 11 letters and digits.",
  such: "HDFC0001234",
};
const TAX_INVOICE = { invoice: "Tax invoice" };
const IBAN = { accountNumber: "IBAN" };
const SPELLED = {
  amountInWords: "Amount in words",
  unsigned: "This is a computer-generated document and needs no signature.",
};
const GULF = { ...IBAN, ...SPELLED };

const vat = (currency: string, words: Partial<AvalonRegionWords> = {}): CompanyRegion => ({
  currency,
  financialYearStartMonth: 1,
  tax: "VAT",
  taxIdLabel: "VAT number",
  filings: [["vat", "VAT"]],
  words,
});
/** The EU's common rules: the client's own country taxes a sale between businesses across a border. */
const eu = (currency = "EUR"): CompanyRegion => ({
  ...vat(currency, IBAN),
  customerAccounts: "Reverse charge.",
});
const noTax = (currency: string, words: Partial<AvalonRegionWords> = {}): CompanyRegion => ({
  currency,
  financialYearStartMonth: 1,
  tax: null,
  taxIdLabel: "Tax number",
  filings: [],
  words,
});

const REGIONS: Readonly<Record<string, CompanyRegion>> = {
  IN: {
    // oxlint-disable-next-line t3code/avalon-one-format -- the region table is where India's currency lives.
    currency: "INR",
    financialYearStartMonth: 4,
    tax: "GST",
    taxIdLabel: "GSTIN",
    filings: [
      ["gst", "GST"],
      ["tds", "TDS"],
    ],
    words: {
      ...TAX_INVOICE,
      ...SPELLED,
      untaxedInvoice: "Bill of supply",
      beforeTax: "Taxable value",
      itemCode: "HSN or SAC",
      withheldTax: "TDS",
      paymentApp: "UPI",
    },
    ownTaxNumber: GSTIN,
    bankCode: { ...IFSC, label: "IFSC" },
    notRegistered: "GST not charged: the supplier is not registered under GST.",
    byState: {
      central: "CGST",
      across: "IGST",
      exported:
        "SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX",
      exportTaxed: "SUPPLY MEANT FOR EXPORT ON PAYMENT OF INTEGRATED TAX",
    },
    written: {
      tax_number: GSTIN,
      bank_code: IFSC,
      postcode: {
        like: `[1-9]${DIGIT.repeat(5)}`,
        say: "That isn't a PIN code. It has 6 digits.",
        such: "560001",
      },
    },
  },
  GB: {
    ...vat("GBP"),
    financialYearStartMonth: 4,
    customerAccounts: "Reverse charge.",
    filings: [
      ["vat", "VAT"],
      ["paye", "PAYE"],
    ],
    bankCode: {
      label: "Sort code",
      like: DIGIT.repeat(6),
      say: "That isn't a sort code. It has 6 digits.",
      such: "200000",
    },
  },
  US: {
    currency: "USD",
    financialYearStartMonth: 1,
    tax: "Sales tax",
    taxIdLabel: "EIN",
    filings: [["sales tax", "Sales tax"]],
    bankCode: {
      label: "Routing number",
      like: DIGIT.repeat(9),
      say: "That isn't a routing number. It has 9 digits.",
      such: "021000021",
    },
  },
  AU: {
    currency: "AUD",
    financialYearStartMonth: 7,
    tax: "GST",
    taxIdLabel: "ABN",
    filings: [
      ["bas", "BAS"],
      ["payg", "PAYG"],
    ],
    words: TAX_INVOICE,
    bankCode: {
      label: "BSB",
      like: DIGIT.repeat(6),
      say: "That isn't a BSB. It has 6 digits.",
      such: "062000",
    },
  },
  NZ: {
    currency: "NZD",
    financialYearStartMonth: 4,
    tax: "GST",
    taxIdLabel: "GST number",
    filings: [["gst", "GST"]],
    words: TAX_INVOICE,
  },
  CA: {
    currency: "CAD",
    financialYearStartMonth: 1,
    tax: "GST/HST",
    taxIdLabel: "GST/HST number",
    filings: [["gst", "GST/HST"]],
    secondTax: "QST, PST or RST",
  },
  SG: {
    currency: "SGD",
    financialYearStartMonth: 1,
    tax: "GST",
    taxIdLabel: "GST registration number",
    filings: [["gst", "GST"]],
    words: TAX_INVOICE,
  },
  JP: {
    currency: "JPY",
    financialYearStartMonth: 4,
    tax: "Consumption tax",
    taxIdLabel: "Registration number",
    filings: [["consumption tax", "Consumption tax"]],
    ownTaxNumber: {
      like: `T${DIGIT.repeat(13)}`,
      say: "That isn't a registration number. It is T and 13 digits.",
      such: "T1234567890123",
    },
  },
  AE: {
    ...vat("AED", { ...TAX_INVOICE, ...GULF }),
    taxIdLabel: "TRN",
    ownTaxNumber: {
      like: DIGIT.repeat(15),
      say: "That isn't a TRN. It has 15 digits.",
      such: "100123456700003",
    },
  },
  SA: vat("SAR", { ...TAX_INVOICE, ...GULF }),
  BH: vat("BHD", { ...TAX_INVOICE, ...GULF }),
  OM: vat("OMR", { ...TAX_INVOICE, ...GULF }),
  KW: noTax("KWD", GULF),
  QA: noTax("QAR", GULF),
  CH: { ...vat("CHF", IBAN) },
  NO: { ...vat("NOK", IBAN) },
  ZA: vat("ZAR", TAX_INVOICE),
  // Which tax a sale here bears depends on what is sold, so the company names its own.
  BR: { ...noTax("BRL"), taxIdLabel: "CNPJ", words: { paymentApp: "Pix" } },
  ...Object.fromEntries(
    "AT BE CY EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK BG"
      .split(" ")
      .map((code) => [code, eu()]),
  ),
  CZ: eu("CZK"),
  DK: eu("DKK"),
  HU: eu("HUF"),
  PL: eu("PLN"),
  RO: eu("RON"),
  SE: eu("SEK"),
  DE: {
    ...eu(),
    ownTaxNumber: {
      like: `DE${DIGIT.repeat(9)}`,
      say: "That isn't a VAT number. It is DE and 9 digits.",
      such: "DE123456789",
    },
    notRegistered: "No VAT is charged: small business exemption under § 19 UStG.",
  },
};

/** Where a usual week isn't off on Saturday and Sunday, by the day's number; 0 is Sunday. */
const DAYS_OFF: Readonly<Record<string, ReadonlyArray<number>>> = {
  ...Object.fromEntries(
    "BD BH DZ EG IL IQ JO KW LY MV OM QA SA SD SY YE"
      .split(" ")
      .map((country) => [country, [5, 6]]),
  ),
  AF: [4, 5],
  BN: [0, 5],
  IR: [5],
};
const WEEKEND: ReadonlyArray<number> = [0, 6];
export const usualDaysOff = (country: string | null | undefined): ReadonlyArray<number> =>
  country != null && Object.hasOwn(DAYS_OFF, country) ? DAYS_OFF[country]! : WEEKEND;

/** Where paper is Letter size, as Unicode's CLDR lists it. Everywhere else it is A4. */
const LETTER_PAPER = new Set("BZ CA CL CO CR GT MX NI PA PH PR SV US VE".split(" "));
export const paperOf = (country: string | null | undefined): "us-letter" | "a4" =>
  country != null && LETTER_PAPER.has(country) ? "us-letter" : "a4";

/** The country's row; none for a country with no row, or none at all. */
export const regionOf = (country: string | null | undefined): CompanyRegion | undefined =>
  country == null || !Object.hasOwn(REGIONS, country) ? undefined : REGIONS[country];

/** What papers and forms say in this country. */
export const regionWords = (country: string | null | undefined): AvalonRegionWords => ({
  ...PLAIN,
  ...regionOf(country)?.words,
});

/** The tax a company here charges and what its documents say when it is not registered for it. */
export const unregisteredTax = (country: string | null, ownTax: string | undefined) => {
  const region = regionOf(country);
  const tax = region?.tax ?? ownTax ?? "Tax";
  return {
    tax,
    taxIdLabel: region?.taxIdLabel ?? "tax number",
    line: region?.notRegistered ?? `${tax} not charged: the supplier is not registered for ${tax}.`,
  };
};

/**
 * The locale Avalon Flow's English text is written in for a company here: English as that country
 * writes its days and numbers where it is known, else day before month as most of the world does.
 */
export const localeOf = (country: string | null | undefined): string | undefined => {
  if (country == null) return undefined;
  const known = LOCALES.get(country);
  if (known !== undefined) return known;
  const own = `en-${country}`;
  const locale = new Intl.DateTimeFormat(own).resolvedOptions().locale === own ? own : "en-001";
  LOCALES.set(country, locale);
  return locale;
};
const LOCALES = new Map<string, string>();

/** Number and money marks for a country: Latin digits with regional decimal/group marks, never for English dates. */
export const numberLocaleOf = (country: string | null | undefined): string | undefined => {
  if (country == null) return undefined;
  const known = NUMBER_LOCALES.get(country);
  if (known !== undefined) return known;
  let tag: string | undefined;
  try {
    const lang = new Intl.Locale(`und-${country}`).maximize().language;
    if (lang && lang !== "und") tag = `${lang}-${country}-u-nu-latn`;
  } catch {
    // Non-ISO region falls back to localeOf/en-001.
  }
  const locale = new Intl.NumberFormat(
    [...(tag ? [tag] : []), `${localeOf(country)}-u-nu-latn`, "en-001-u-nu-latn"],
    { numberingSystem: "latn" },
  ).resolvedOptions().locale;
  NUMBER_LOCALES.set(country, locale);
  return locale;
};
const NUMBER_LOCALES = new Map<string, string>();
