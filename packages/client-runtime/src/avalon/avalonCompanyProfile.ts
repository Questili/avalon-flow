import type { AvalonOrgId, AvalonWidget, AvalonWidgetId } from "@t3tools/contracts/avalonChat";
import {
  AvalonCompanyBank,
  AvalonCompanyProfileData,
  AvalonCompanyTax,
  AvalonCountryCardState,
  AvalonCountryCode,
  type AvalonCompanyProfile,
  type AvalonCompanyProfileSetInput,
  AvalonSecondTax,
  AvalonTaxNumber,
} from "@t3tools/contracts/avalonFinance";
import { regionOf, regionWords } from "@t3tools/contracts/avalonRegion";
import { avalonCompanySaid } from "@t3tools/shared/avalonProduct";
import { msg, mSource, type M, type Msg } from "gt-i18n";
import { avalonRateDay } from "./avalonCurrency.ts";
import { avalonSearchText } from "./avalonSearchText.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The company's legal and bank details, as the owner reads and edits them in Settings. */

export const AVALON_COMPANY = {
  loading: "Loading company details",
  title: "Company details",
  summary: "Legal name, tax ids and bank details",
  private:
    "Private. Only owners, and teammates they trust with company details, see these. Agents read them only when asked for something that needs them, like an invoice.",
  loadFailed: "Couldn't load your company details",
  edit: "Edit",
  save: "Save",
  cancel: "Cancel",
  saved: "Saved.",
  notSet: "Not set",
  countryRequired: msg("Choose a country before saving a draft with an amount."),
  /** The first time, when only what a printed page needs is asked. */
  firstTitle: msg("Your details"),
  firstName: msg("Name"),
  firstAddress: msg("Address"),
  moreDetails: msg("More details"),
  nameNeeded: msg("Anything you print needs your name."),
  notRegistered: (tax: string) => `Not registered for ${tax}`,
  timeZone: "Time zone",
  timeZoneUse: "Check-ins, due days and your agents' times follow it.",
  timeZoneStays: msg("It stays the same when you travel."),
  timeZoneFromHost: msg("None set yet, so Avalon Flow uses the computer's."),
  empty: "Nothing here yet. Add what goes on your invoices.",
  /** A new company's suggested country, the device's, which it takes only with a tap. */
  useCountry: (name: string) => `Use ${name}?`,
  country: "Country",
  countryPick: "Pick a country",
  countrySearch: "Find a country",
  countryNoMatch: "No country matches that.",
  changed:
    "These changed while you were editing. What you typed is still here. Check what's new, then save again.",
  onlyOwner: {
    title: "Company details aren't open to you",
    detail: "Owners keep the company's details. Ask one of them if something needs changing.",
  },
  noAvalon: {
    title: "No company here",
    detail: "Connect to the computer that runs your Avalon Flow to see its company details.",
  },
  export: {
    title: "Your data",
    leaves: msg(
      "It's not a full backup. Keys, sign-ins and the company's bank details stay out, and so do archived Spaces and chats, private memory and the Trash.",
    ),
    closing: msg("To close the company, ask whoever runs the computer your Avalon Flow is on."),
    action: "Download",
    preparing: "Preparing…",
    started: "Your download has started.",
    failed: "Couldn't start the download.",
  },
};

/** "Show as text": the company written out in one text, to read or copy. */
export const AVALON_COMPANY_TEXT = {
  title: msg("Show as text"),
  detail: msg("Company details, people and what each can open, in one text you can copy."),
  careful: msg(
    "It holds what you may see, which can include tax and bank details. Check who will see it before you paste it. Changing a copy changes nothing here.",
  ),
  loading: msg("Loading the text"),
  loadFailed: msg("Couldn't load the text"),
  refused: {
    title: msg("This isn't open to you"),
    detail: msg("Ask an owner if you need it."),
  },
  copy: msg("Copy text"),
  copied: msg("Copied"),
  copyFailed: msg("Couldn't copy the text."),
};

/** Web Settings → Company details, said to whoever runs the company. */
export const AVALON_COMPANY_SETTINGS = {
  purpose: "Only owners, and teammates they trust with company details, see this.",
  company: "Company",
  companyDetail: "Agents read these only for work that needs them, like an invoice.",
  bank: "Bank account",
  legalName: "Name and address",
  notSet: "Not set",
  editTitle: "Edit company details",
  /** The first time, while nothing is filled in. */
  add: "Add company details",
  save: "Save details",
  countryHelp: "Type a country's name or code, such as Japan or GB.",
  exportRow: "Download everything",
  exportDetail: "A copy of your company's work in Avalon Flow, in one zip.",
  timeAndLimits: "Time and limits",
  timeZoneDetail: (zone: string) => `${zone} · check-ins and due days follow it`,
  timeZoneFailed: "Couldn't change the time zone.",
};

export type AvalonCompanyFieldId =
  | "legalName"
  | "tradeName"
  | "address"
  | "phone"
  | "startedOn"
  | "country"
  | "financialYearStartMonth"
  | "taxName"
  | "taxRate"
  | "pricesInclude"
  | "taxNumber"
  | "notRegistered"
  | "secondTaxName"
  | "secondTaxRate"
  | "secondTaxNumber"
  | "pan"
  | "placeOfSupply"
  | "sac"
  | "lutNumber"
  | "lutDate"
  | "accountName"
  | "accountNumber"
  | "bankCode"
  | "swift"
  | "bankName"
  | "branch"
  | "upi";

export type AvalonCompanyDraft = Readonly<Record<AvalonCompanyFieldId, string>>;

interface FieldSpec {
  readonly id: AvalonCompanyFieldId;
  readonly label: string;
  readonly placeholder?: string;
  readonly multiline?: true;
  /** Ids written in capitals with no spaces. */
  readonly code?: true;
  /** A calendar day, picked rather than typed. */
  readonly day?: true;
  /** Typed on a phone's number keys. */
  readonly phone?: true;
  /** What it changes, where its name alone doesn't say. */
  readonly help?: string | Msg;
  readonly problem?: string;
  /** What decides it is in the company's country, and what else that country says of it. */
  readonly here?: (country: string | null) => Partial<FieldSpec> | null;
  /** Common on invoices: show blanks even for fields the starter template can omit. */
  readonly invoice?: true;
  /** A yes-or-no choice: the draft holds "yes" or "". */
  readonly choice?: true;
  /** Means something only for a company registered for its tax: no gap and no field without it. */
  readonly registered?: true;
}

const PLAIN = regionWords(null);
const SECOND = "Second tax";
const DAY = "Write the day as YYYY-MM-DD, like 2026-04-01.";
const RATE = "Write the rate as a percent from 0 to 100, like 20 or 7.5.";

/** Where a tax is split by state, invoices say more: an income tax id, a place of supply, an undertaking. */
const byState = (country: string | null) =>
  regionOf(country)?.byState === undefined ? null : ({} as Partial<FieldSpec>);
const oneTax = (country: string | null) => (byState(country) === null ? {} : null);
const taxHere = (country: string | null): Partial<FieldSpec> | null => {
  const name = regionOf(country)?.tax;
  return byState(country) !== null ? null : name == null ? {} : { placeholder: name };
};
const secondTax = (country: string | null): Partial<FieldSpec> | null => {
  const name = regionOf(country)?.secondTax;
  return name === undefined ? null : { placeholder: name };
};

/** The form in the order an invoice needs it. */
const AVALON_COMPANY_SECTIONS: ReadonlyArray<{
  readonly title: string;
  readonly fields: ReadonlyArray<FieldSpec>;
}> = [
  {
    title: "Company",
    fields: [
      { id: "legalName", label: "Legal name", invoice: true },
      { id: "tradeName", label: "Trading name" },
      {
        id: "address",
        label: "Registered address",
        placeholder: "Street, city and postal code",
        multiline: true,
        invoice: true,
        help: msg("New invoices and drafts use it. Issued ones keep the address they had."),
      },
      {
        id: "phone",
        label: msg("Phone number"),
        phone: true,
        help: msg("Printed under the address on new invoices and drafts, so clients see it."),
      },
      {
        id: "startedOn",
        label: msg("Company started on"),
        day: true,
        problem: DAY,
      },
    ],
  },
  {
    title: "Tax",
    fields: [
      {
        id: "country",
        label: "Country",
        placeholder: "Pick a country",
        invoice: true,
        problem: "Pick a country from the list, or type its name or code.",
      },
      {
        id: "financialYearStartMonth",
        label: "Financial year starts in",
        placeholder: "Month",
        problem: "Name the month the year starts in, like January or April.",
      },
      {
        id: "taxName",
        label: "Tax charged",
        placeholder: "Name of the tax",
        here: taxHere,
        problem: "Name the tax in 40 characters or fewer, like VAT.",
      },
      {
        id: "taxRate",
        label: "Usual tax rate, in percent",
        here: oneTax,
        problem: RATE,
      },
      { id: "pricesInclude", label: "Prices include tax", here: oneTax, choice: true },
      {
        id: "taxNumber",
        label: PLAIN.taxNumber,
        code: true,
        here: (country) => {
          const region = regionOf(country);
          const own = region?.ownTaxNumber;
          return {
            ...(region === undefined ? {} : { label: region.taxIdLabel }),
            ...(own === undefined ? {} : { invoice: true as const, problem: own.say }),
          };
        },
      },
      {
        id: "notRegistered",
        label: AVALON_COMPANY.notRegistered("tax"),
        here: (country) => {
          const region = regionOf(country);
          return region?.tax === null
            ? null
            : region === undefined
              ? {}
              : { label: AVALON_COMPANY.notRegistered(region.tax) };
        },
        choice: true,
      },
      {
        id: "secondTaxName",
        label: SECOND,
        here: secondTax,
      },
      {
        id: "secondTaxRate",
        label: `${SECOND} rate, in percent`,
        here: (country) => secondTax(country) && {},
        problem: RATE,
      },
      {
        id: "secondTaxNumber",
        label: `${SECOND} number`,
        here: (country) => secondTax(country) && {},
        code: true,
      },
      {
        id: "pan",
        here: byState,
        label: "PAN",
        code: true,
        problem: "A PAN is 10 characters, like ABCDE1234F.",
      },
      {
        id: "placeOfSupply",
        here: (country) => {
          const region = regionOf(country);
          return region?.byState === undefined
            ? null
            : region.tax === null
              ? {}
              : {
                  help: msg`If you charge ${{ tax: region.tax }}, this decides which kind. If you have a ${{ number: region.taxIdLabel }}, the state in it is used instead.`,
                };
        },
        label: msg("State you sell from"),
        invoice: true,
        registered: true,
      },
      {
        id: "sac",
        here: byState,
        registered: true,
        label: "Usual SAC code",
        problem: "A SAC code is 4 to 8 digits.",
      },
      {
        id: "lutNumber",
        here: byState,
        registered: true,
        label: "LUT ARN, for exports",
        code: true,
        problem: "An LUT ARN is 8 to 20 letters and digits.",
      },
      {
        id: "lutDate",
        here: byState,
        registered: true,
        label: "LUT filed on",
        day: true,
        problem: DAY,
      },
    ],
  },
  {
    title: "Bank",
    fields: [
      { id: "accountName", label: "Account name", invoice: true },
      {
        id: "accountNumber",
        label: PLAIN.accountNumber,
        here: (country) => ({ label: regionWords(country).accountNumber }),
        code: true,
        invoice: true,
        problem: "An account number is 6 to 34 letters and digits.",
      },
      {
        id: "bankCode",
        label: PLAIN.bankCode,
        here: (country) => {
          const region = regionOf(country);
          if (region === undefined) return {};
          const code = region.bankCode;
          if (code !== undefined) return { label: code.label, problem: code.say, invoice: true };
          // An IBAN says which bank by itself.
          return region.words?.accountNumber === undefined ? {} : null;
        },
        code: true,
      },
      {
        id: "swift",
        label: "SWIFT or BIC",
        code: true,
      },
      { id: "bankName", label: "Bank", invoice: true },
      { id: "branch", label: "Branch" },
      {
        id: "upi",
        here: byState,
        label: `${regionWords("IN").paymentApp} ID`,
        placeholder: "name@bank",
        problem: "A UPI ID looks like name@bank.",
      },
    ],
  },
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
/** A month typed as its name, its first three letters or its number. */
const monthOf = (text: string): number | null => {
  const typed = text.trim().toLowerCase();
  if (/^\d{1,2}$/.test(typed))
    return Number(typed) >= 1 && Number(typed) <= 12 ? Number(typed) : null;
  const index = MONTHS.findIndex(
    (name) => typed.length >= 3 && name.toLowerCase().startsWith(typed),
  );
  return index === -1 ? null : index + 1;
};
const MONEY_FIELDS = [
  "country",
  "financialYearStartMonth",
  "taxName",
  "taxRate",
  "pricesInclude",
  "secondTaxName",
  "secondTaxRate",
  "secondTaxNumber",
] as const;
const isMoneyField = (id: AvalonCompanyFieldId): id is (typeof MONEY_FIELDS)[number] =>
  (MONEY_FIELDS as ReadonlyArray<string>).includes(id);

const BANK = [
  "accountName",
  "accountNumber",
  "bankCode",
  "swift",
  "bankName",
  "branch",
  "upi",
] as const;
/** India keeps its two under names of their own, from before other countries had any. */
const numberIn = (country: string | null) => (byState(country) === null ? "taxNumber" : "gstin");
const codeIn = (country: string | null) => (byState(country) === null ? "code" : "ifsc");
/** A host too old to say its country is in India. */
const countryOf = (profile: AvalonCompanyProfile) =>
  profile.country === undefined ? "IN" : profile.country;
const isBank = (id: AvalonCompanyFieldId): id is (typeof BANK)[number] =>
  (BANK as ReadonlyArray<string>).includes(id);

const isTaxNumber = Schema.is(Schema.NullOr(AvalonTaxNumber));
const isSwift = Schema.is(AvalonCompanyBank.fields.swift);
const fitsHere = (
  field: "ownTaxNumber" | "bankCode",
  value: string | null,
  country: string | null,
) => {
  const like = regionOf(country)?.[field]?.like;
  return value === null || like === undefined || new RegExp(`^(?:${like})$`).test(value);
};
const valid: Record<
  AvalonCompanyFieldId,
  (value: string | null, country: string | null) => boolean
> = {
  country: Schema.is(Schema.NullOr(AvalonCountryCode)),
  financialYearStartMonth: (value) => value !== null && monthOf(value) !== null,
  taxName: Schema.is(Schema.NullOr(AvalonCompanyTax.fields.name)),
  taxRate: Schema.is(AvalonCompanyTax.fields.rate),
  legalName: Schema.is(AvalonCompanyProfileData.fields.legalName),
  tradeName: Schema.is(AvalonCompanyProfileData.fields.tradeName),
  address: Schema.is(AvalonCompanyProfileData.fields.address),
  phone: Schema.is(AvalonCompanyProfileData.fields.phone),
  startedOn: Schema.is(AvalonCompanyProfileData.fields.startedOn),
  pricesInclude: () => true,
  taxNumber: (value, country) => isTaxNumber(value) && fitsHere("ownTaxNumber", value, country),
  notRegistered: () => true,
  secondTaxName: Schema.is(Schema.NullOr(AvalonSecondTax.fields.name)),
  secondTaxRate: Schema.is(AvalonSecondTax.fields.rate),
  secondTaxNumber: isTaxNumber,
  pan: Schema.is(AvalonCompanyProfileData.fields.pan),
  placeOfSupply: Schema.is(AvalonCompanyProfileData.fields.placeOfSupply),
  sac: Schema.is(AvalonCompanyProfileData.fields.sac),
  lutNumber: Schema.is(AvalonCompanyProfileData.fields.lutNumber),
  lutDate: Schema.is(AvalonCompanyProfileData.fields.lutDate),
  accountName: Schema.is(AvalonCompanyBank.fields.accountName),
  accountNumber: Schema.is(AvalonCompanyBank.fields.accountNumber),
  bankCode: (value, country) =>
    (value === null || /^[0-9A-Z]{3,20}$/.test(value)) && fitsHere("bankCode", value, country),
  swift: (value) => isSwift(value),
  bankName: Schema.is(AvalonCompanyBank.fields.bankName),
  branch: Schema.is(AvalonCompanyBank.fields.branch),
  upi: Schema.is(AvalonCompanyBank.fields.upi),
};

const YES = "yes";
const stored = (profile: AvalonCompanyProfile, id: AvalonCompanyFieldId): string | null => {
  const country = countryOf(profile);
  if (id === "bankCode") return profile.bank[codeIn(country)] ?? null;
  if (isBank(id)) return profile.bank[id] ?? null;
  switch (id) {
    case "taxNumber":
      return profile[numberIn(country)] ?? null;
    case "pricesInclude":
      return profile.tax?.pricesInclude === true ? YES : null;
    case "secondTaxName":
      return profile.secondTax?.name ?? null;
    case "secondTaxRate":
      return profile.secondTax?.rate ?? null;
    case "secondTaxNumber":
      return profile.secondTax?.number ?? null;
    case "country":
      return profile.country ?? null;
    case "financialYearStartMonth":
      return MONTHS[(profile.financialYearStartMonth ?? 4) - 1] ?? null;
    case "taxName":
      return profile.tax?.name ?? null;
    case "taxRate":
      return profile.tax?.rate ?? null;
    case "notRegistered":
      return profile.taxRegistered === false ? YES : null;
    default:
      return profile[id] ?? null;
  }
};

const ALPHABET = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
const keepsZone = (region: string, zone: string): boolean => {
  const locale: Intl.Locale & { getTimeZones?: () => ReadonlyArray<string> | undefined } =
    new Intl.Locale(`und-${region}`);
  // An old code (UK, DD) reads as the country it is now.
  return locale.region === region && locale.getTimeZones?.()?.includes(zone) === true;
};
const namedRegion = (locale: string): string | null => {
  const language = (typeof navigator === "undefined" ? undefined : navigator.language) ?? locale;
  return /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?-([A-Z]{2})\b/.exec(language)?.[1] ?? null;
};
const regionsByZone = new Map<string, string | null>();

/** This device's country where its language and its clock name the same one: certain enough to need no asking. */
export function avalonSureDeviceRegion(): string | null {
  try {
    const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const named = namedRegion(locale);
    return named !== null && keepsZone(named, timeZone) ? named : null;
  } catch {
    return null;
  }
}

/**
 * This device's country: where its clock is, since many computers outside the US are set to US
 * English; else the one its locale names, such as GB from en-GB. Null where neither says.
 */
export function avalonDeviceRegion(): string | null {
  try {
    const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const named = namedRegion(locale);
    if (named !== null && keepsZone(named, timeZone)) return named;
    let zoned = regionsByZone.get(timeZone);
    if (zoned === undefined) {
      const codes = ALPHABET.flatMap((first) => ALPHABET.map((second) => first + second));
      zoned = codes.find((code) => keepsZone(code, timeZone)) ?? null;
      regionsByZone.set(timeZone, zoned);
    }
    return zoned ?? named;
  } catch {
    return null;
  }
}

export interface AvalonCountryChoice {
  readonly code: string;
  readonly name: string;
}

// Supranational groups, unknown, and ISO user-assigned ranges (AA, QM-QZ, X?) are not countries.
const NON_COUNTRY_CODES: ReadonlySet<string> = new Set(["AA", "EU", "EZ", "UN", "ZZ"]);
const isCountryCode = (code: string) =>
  /^[A-Z]{2}$/.test(code) &&
  !code.startsWith("X") &&
  !(code >= "QM" && code <= "QZ") &&
  !NON_COUNTRY_CODES.has(code);

// Letters such as ʼ, ʻ and ー count as accents here, so "Мянма" still finds "Мʼянма".
const countrySearchText = (text: string) => avalonSearchText(text.replace(/\p{Diacritic}/gu, ""));

interface CountryEntry extends AvalonCountryChoice {
  readonly folded: string;
  readonly shortFolded: string | null;
}

let cachedDisplayNames: Intl.DisplayNames | null | undefined;
let cachedCountries: ReadonlyArray<CountryEntry> | null = null;

const regionDisplayNames = (): Intl.DisplayNames | null => {
  if (cachedDisplayNames !== undefined) return cachedDisplayNames;
  try {
    cachedDisplayNames = new Intl.DisplayNames(undefined, { type: "region", fallback: "none" });
  } catch {
    cachedDisplayNames = null;
  }
  return cachedDisplayNames;
};

const canonicalRegion = (code: string): string => {
  try {
    return new Intl.Locale(`und-${code}`).region ?? code;
  } catch {
    return code;
  }
};

const countryEntries = (): ReadonlyArray<CountryEntry> => {
  if (cachedCountries !== null) return cachedCountries;
  const names = regionDisplayNames();
  if (names === null) {
    cachedCountries = [];
    return cachedCountries;
  }
  let shortNames: Intl.DisplayNames | null = null;
  try {
    shortNames = new Intl.DisplayNames(undefined, {
      type: "region",
      style: "short",
      fallback: "none",
    });
  } catch {
    shortNames = null;
  }
  const list: Array<CountryEntry> = [];
  for (let first = 65; first <= 90; first++) {
    for (let second = 65; second <= 90; second++) {
      const code = String.fromCharCode(first, second);
      if (!isCountryCode(code)) continue;
      // Drop deprecated and alias codes (such as UK -> GB, DD -> DE, FX -> FR) so each country appears once.
      if (canonicalRegion(code) !== code) continue;
      const name = names.of(code);
      if (name === undefined || name === code) continue;
      const short = shortNames?.of(code);
      const folded = countrySearchText(name);
      const shortFolded =
        short !== undefined && short !== code && countrySearchText(short) !== folded
          ? countrySearchText(short)
          : null;
      list.push({ code, name, folded, shortFolded });
    }
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  cachedCountries = list;
  return cachedCountries;
};

/** Every real country `Intl.DisplayNames` knows, sorted by name, computed once. */
export const avalonCountries = (): ReadonlyArray<AvalonCountryChoice> => countryEntries();

/**
 * Countries matching `query`, ignoring case and accents: exact code or name match first, then
 * name prefix, then any match in name or code.
 */
export function avalonCountryChoices(query: string): ReadonlyArray<AvalonCountryChoice> {
  const entries = countryEntries();
  const q = countrySearchText(query);
  if (q === "") return entries;
  const exact: Array<CountryEntry> = [];
  const prefix: Array<CountryEntry> = [];
  const rest: Array<CountryEntry> = [];
  for (const entry of entries) {
    const code = entry.code.toLowerCase();
    if (code === q || entry.folded === q || entry.shortFolded === q) exact.push(entry);
    else if (
      entry.folded.startsWith(q) ||
      (entry.shortFolded !== null && entry.shortFolded.startsWith(q))
    )
      prefix.push(entry);
    else if (
      entry.folded.includes(q) ||
      (entry.shortFolded !== null && entry.shortFolded.includes(q)) ||
      code.startsWith(q)
    )
      rest.push(entry);
  }
  return [...exact, ...prefix, ...rest];
}

/**
 * The ISO two-letter code for a country typed by its name, short name or code (ignoring case and
 * accents); null when nothing matches.
 */
export function avalonCountryCodeOf(text: string): string | null {
  const q = countrySearchText(text);
  if (q === "") return null;
  const entries = countryEntries();
  if (entries.length === 0) {
    const upper = text.trim().toUpperCase();
    return isCountryCode(upper) ? upper : null;
  }
  const found = entries.find(
    (entry) => entry.code.toLowerCase() === q || entry.folded === q || entry.shortFolded === q,
  );
  return found?.code ?? null;
}

/**
 * The form as the profile reads. A company that never saved its details is offered `region`, the
 * device's, as its country: saving it brings that country's currency, year and tax. A new company
 * still `waiting` on its country gets it only as a suggestion (`avalonCompanyCountrySuggestion`).
 */
export const avalonCompanyDraftOf = (
  profile: AvalonCompanyProfile,
  region: string | null = null,
  waiting = false,
): AvalonCompanyDraft => {
  const draft = Object.fromEntries(
    AVALON_COMPANY_SECTIONS.flatMap((section) =>
      section.fields.map((field) => [
        field.id,
        field.id === "country"
          ? profile.country == null
            ? ""
            : avalonCountryName(profile.country)
          : (stored(profile, field.id) ?? ""),
      ]),
    ),
  ) as AvalonCompanyDraft;
  return !waiting && profile.rev === 0 && profile.country == null && region !== null
    ? { ...draft, country: avalonCountryName(region) }
    : draft;
};

/** "India" for IN, or the code where this device can't name it. */
export const avalonCountryName = (code: string): string => {
  try {
    return regionDisplayNames()?.of(code) ?? code;
  } catch {
    return code;
  }
};

/** The device's country offered while none is typed, taken only with a tap. */
export const avalonCountryOffer = (
  typed: string,
  region: string | null,
): { readonly label: string; readonly country: string } | null =>
  region === null || typed.trim() !== "" || !valid.country(region, region)
    ? null
    : {
        label: AVALON_COMPANY.useCountry(avalonCountryName(region)),
        country: avalonCountryName(region),
      };

/** The country a card offers: what the company's records name, else the device's where they allow it. */
export const avalonCountryCardRegion = (
  fits: ReadonlyArray<string> | null,
  device: string | null,
): string | null =>
  fits === null
    ? device
    : fits.length === 1
      ? (fits[0] ?? null)
      : device !== null && fits.includes(device)
        ? device
        : null;

/**
 * The device's country offered to a company still waiting on its own, while none is typed: it is
 * in the draft only once accepted, so a save that didn't choose a country never sets one.
 */
export const avalonCompanyCountrySuggestion = (
  draft: AvalonCompanyDraft,
  region: string | null,
  waiting: boolean,
): { readonly label: string; readonly accept: () => AvalonCompanyDraft } | null => {
  const offer = waiting ? avalonCountryOffer(draft.country, region) : null;
  return offer === null
    ? null
    : { label: offer.label, accept: () => ({ ...draft, country: offer.country }) };
};

/** The form's sections for a company in `country`, in that country's words. */
const avalonCompanySections = (country: string | null) =>
  AVALON_COMPANY_SECTIONS.map((section) => ({
    ...section,
    fields: section.fields.flatMap((field) => {
      const here = field.here === undefined ? {} : field.here(country);
      return here === null ? [] : [{ ...field, ...here }];
    }),
  }));

/**
 * The draft after a tap on a choice: saying the company isn't registered clears its tax number,
 * and typing a number unsays it.
 */
export const avalonCompanyDraftEdit = (
  draft: AvalonCompanyDraft,
  id: AvalonCompanyFieldId,
  value: string | boolean,
): AvalonCompanyDraft => {
  if (id === "notRegistered")
    return value === true
      ? { ...draft, notRegistered: YES, taxNumber: "" }
      : { ...draft, notRegistered: "" };
  const next = { ...draft, [id]: typeof value === "string" ? value : value ? YES : "" };
  return id === "taxNumber" && String(value).trim() !== "" ? { ...next, notRegistered: "" } : next;
};

/** The sections while editing: they follow the country typed or picked, once it matches one. */
export const avalonCompanyEditSections = (
  profile: AvalonCompanyProfile,
  draft: AvalonCompanyDraft,
) => {
  const typed = draft.country.trim();
  const resolved = typed === "" ? null : avalonCountryCodeOf(typed);
  const sections = avalonCompanySections(
    profile.country === undefined ? "IN" : typed === "" ? null : (resolved ?? profile.country),
  );
  if (draft.notRegistered === "") return sections;
  return sections.map((section) => ({
    ...section,
    fields: section.fields.filter((field) => field.registered !== true),
  }));
};

const FIRST: ReadonlyArray<AvalonCompanyFieldId> = [
  "legalName",
  "address",
  "country",
  "accountNumber",
  "bankCode",
];
export const avalonCompanyNamed = (profile: AvalonCompanyProfile) =>
  profile.legalName !== null || profile.tradeName !== null;
/**
 * What is asked before there is a name: who a page is from and how to pay them, and the country
 * only while nobody has chosen one. Null after that, when the whole form is the one to change.
 */
export const avalonCompanyFirstFields = (
  profile: AvalonCompanyProfile,
  draft: AvalonCompanyDraft,
  m: M = mSource,
): ReadonlyArray<FieldSpec> | null => {
  if (avalonCompanyNamed(profile)) return null;
  const fields = avalonCompanyEditSections(profile, draft).flatMap((one) => one.fields);
  return FIRST.flatMap((id) => {
    const field = fields.find((one) => one.id === id);
    if (field === undefined || (id === "country" && profile.country != null)) return [];
    if (id === "legalName") return [{ ...field, label: m(AVALON_COMPANY.firstName) }];
    if (id !== "address") return [field];
    // Nothing has gone out with another address yet.
    const { help: _, ...address } = field;
    return [{ ...address, label: m(AVALON_COMPANY.firstAddress) }];
  });
};

const TAX: ReadonlyArray<AvalonCompanyFieldId> = AVALON_COMPANY_SECTIONS.flatMap(({ fields }) =>
  fields.flatMap(({ id }) =>
    isBank(id) ||
    ["legalName", "tradeName", "address", "phone", "startedOn", "financialYearStartMonth"].includes(
      id,
    )
      ? []
      : [id],
  ),
);
/**
 * What two people's changes are kept or taken as one. A country decides the year, the tax and
 * what the bank numbers are, so where the two name different countries all of that is one.
 */
export const avalonCompanyGroups = (mine: AvalonCompanyDraft, live: AvalonCompanyDraft) => [
  "legalName" as const,
  "tradeName" as const,
  "address" as const,
  "phone" as const,
  "startedOn" as const,
  ...(mine.country.trim() === live.country
    ? ["financialYearStartMonth" as const, TAX, BANK]
    : [["financialYearStartMonth" as const, ...TAX, ...BANK]]),
];

/** What someone else saved, as a clash names it: labels in their country's words. */
export const avalonCompanyClash = (profile: AvalonCompanyProfile, m: M) => {
  const saved = avalonCompanyDraftOf(profile);
  const fields = [...AVALON_COMPANY_SECTIONS, ...avalonCompanySections(countryOf(profile))].flatMap(
    (section) => section.fields,
  );
  const answer = (value: string) => (value === "" ? m(msg("No")) : m(msg("Yes")));
  return {
    live: {
      ...saved,
      pricesInclude: answer(saved.pricesInclude),
      notRegistered: answer(saved.notRegistered),
    },
    labels: Object.fromEntries(fields.map(({ id, label }) => [id, label])) as Record<
      AvalonCompanyFieldId,
      string
    >,
  };
};

/** Nothing has been filled in yet. */
export const avalonCompanyEmpty = (profile: AvalonCompanyProfile) =>
  Object.entries(avalonCompanyDraftOf(profile)).every(
    ([id, value]) => isMoneyField(id as AvalonCompanyFieldId) || value === "",
  );

/**
 * What was typed as the host keeps it: trimmed, empty as none. Bank codes and countries with a
 * strict own tax-number format strip spaces and hyphens; unrestricted tax numbers keep hyphens;
 * percentage rates accept a single decimal comma (rejecting mixed or repeated separators).
 */
const cleaned = (field: FieldSpec, text: string, country: string | null): string | null => {
  if (field.id === "taxRate" || field.id === "secondTaxRate") {
    const trimmed = text.trim();
    if (trimmed === "") return null;
    const commas = trimmed.split(",").length - 1;
    return commas === 1 && !trimmed.includes(".") ? trimmed.replace(",", ".") : trimmed;
  }
  const keepHyphens =
    field.id === "secondTaxNumber" ||
    (field.id === "taxNumber" && regionOf(country)?.ownTaxNumber === undefined);
  const value = field.code
    ? text.replace(keepHyphens ? /\s/g : /[\s-]/g, "").toUpperCase()
    : text.trim();
  return value === "" ? null : value;
};

/**
 * The edit as the host takes it: only what changed, with `null` clearing a field. `input` is null
 * when nothing changed; `problems` names each field that can't be saved as typed.
 */
export function avalonCompanyInput(
  orgId: AvalonOrgId,
  profile: AvalonCompanyProfile,
  draft: AvalonCompanyDraft,
):
  | { readonly ok: true; readonly input: AvalonCompanyProfileSetInput | null }
  | {
      readonly ok: false;
      readonly problems: Readonly<Partial<Record<AvalonCompanyFieldId, string>>>;
    } {
  const problems: Partial<Record<AvalonCompanyFieldId, string>> = {};
  const top: Record<string, unknown> = {};
  const bank: Record<string, string | null> = {};
  const money: Partial<Record<(typeof MONEY_FIELDS)[number], string | null>> = {};
  const country = avalonCountryCodeOf(draft.country) ?? countryOf(profile);
  for (const field of avalonCompanyEditSections(profile, draft).flatMap(
    (section) => section.fields,
  )) {
    let value: string | null;
    if (field.id === "country") {
      const raw = draft.country.trim();
      if (raw === "") {
        value = null;
      } else {
        const matched = avalonCountryCodeOf(raw);
        if (matched !== null) {
          value = matched;
        } else if (profile.country != null && raw === avalonCountryName(profile.country)) {
          value = profile.country;
        } else {
          problems.country = field.problem ?? `${field.label} is not valid.`;
          continue;
        }
      }
    } else {
      value = cleaned(field, draft[field.id], country);
    }
    if (value === stored(profile, field.id)) continue;
    if (!valid[field.id](value, country)) {
      problems[field.id] =
        field.problem ??
        (field.code
          ? `Check the ${field.label}: it doesn't look right.`
          : `${field.label} is too long.`);
      continue;
    }
    if (isMoneyField(field.id)) money[field.id] = value;
    else if (field.id === "notRegistered") top.taxRegistered = value === null ? null : false;
    else if (field.id === "bankCode") bank[codeIn(country)] = value;
    else if (field.id === "taxNumber") top[numberIn(country)] = value;
    else (isBank(field.id) ? bank : top)[field.id] = value;
  }
  if (money.country !== undefined) top.country = money.country;
  if (money.financialYearStartMonth != null)
    top.financialYearStartMonth = monthOf(money.financialYearStartMonth);
  const isMoved = money.country !== undefined;
  const region = regionOf(country);
  if (
    money.taxName !== undefined ||
    money.taxRate !== undefined ||
    money.pricesInclude !== undefined
  ) {
    const had = isMoved ? undefined : profile.tax;
    const rate = money.taxRate === undefined ? (had?.rate ?? null) : money.taxRate;
    // A rate with no name is for the one tax its country has.
    const usual = rate === null ? null : (region?.tax ?? null);
    const name = (money.taxName === undefined ? had?.name : money.taxName) ?? usual;
    if (name === null && rate !== null)
      problems.taxName = "Name the tax this rate is for, like VAT.";
    else
      top.tax =
        name === null
          ? null
          : {
              name,
              rate,
              pricesInclude:
                money.pricesInclude === undefined
                  ? (had?.pricesInclude ?? null)
                  : money.pricesInclude === YES,
            };
  }
  if (
    money.secondTaxName !== undefined ||
    money.secondTaxRate !== undefined ||
    money.secondTaxNumber !== undefined
  ) {
    const had = isMoved ? undefined : profile.secondTax;
    const said = (id: "secondTaxName" | "secondTaxRate" | "secondTaxNumber", was?: string | null) =>
      money[id] === undefined ? (was ?? null) : money[id];
    const rate = said("secondTaxRate", had?.rate);
    const number = said("secondTaxNumber", had?.number);
    const name = said("secondTaxName", had?.name);
    if (name === null && (rate !== null || number !== null))
      problems.secondTaxName = "Name the second tax, like QST.";
    else top.secondTax = name === null ? null : { name, rate, number };
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  if (Object.keys(top).length === 0 && Object.keys(bank).length === 0)
    return { ok: true, input: null };
  return {
    ok: true,
    input: {
      orgId,
      rev: profile.rev,
      ...top,
      ...(Object.keys(bank).length === 0 ? {} : { bank }),
    } as AvalonCompanyProfileSetInput,
  };
}

/** "Apr 1, 2026" for a stored `YYYY-MM-DD`; anything else as it was written. */
const readDay = (day: string) => (/^\d{4}-\d{2}-\d{2}$/.test(day) ? avalonRateDay(day) : day);

/** The filled-in fields of a section, to read. */
export function avalonCompanyRead(profile: AvalonCompanyProfile): ReadonlyArray<{
  readonly title: string;
  readonly rows: ReadonlyArray<{
    readonly id: AvalonCompanyFieldId;
    readonly label: string;
    readonly value: string;
    /** Empty, but included on this screen: `value` is "Not set". */
    readonly missing: boolean;
  }>;
}> {
  // A UPI id is a way to be paid too: with one, the account's details are no gap.
  const paid = profile.bank.accountNumber !== null || profile.bank.upi !== null;
  return avalonCompanySections(countryOf(profile)).map((section) => ({
    title: section.title,
    rows: section.fields.flatMap((field) => {
      if (field.choice) return [];
      // A company not registered has no tax number to set: that is no gap.
      if (field.id === "taxNumber" && profile.taxRegistered === false)
        return [
          {
            id: field.id,
            label: field.label,
            value: AVALON_COMPANY.notRegistered(
              regionOf(countryOf(profile))?.tax ?? profile.tax?.name ?? "tax",
            ),
            missing: false,
          },
        ];
      const value = stored(profile, field.id);
      if (value === null && field.registered === true && profile.taxRegistered === false) return [];
      // A tax number that names the state answers for it.
      const answered =
        (paid && isBank(field.id)) || (field.id === "placeOfSupply" && profile.gstin !== null);
      const missing = value === null && field.invoice === true && !answered;
      if (value === null && !missing) return [];
      const shown = value === null ? AVALON_COMPANY.notSet : field.day ? readDay(value) : value;
      return [{ id: field.id, label: field.label, value: shown, missing }];
    }),
  }));
}

/**
 * The phone's one screen to read: the country in words and the tax as one line ("VAT at 20%");
 * the year's first month stays on the computer's page.
 */
export function avalonCompanyGlance(
  profile: AvalonCompanyProfile,
): ReturnType<typeof avalonCompanyRead> {
  const rate = profile.tax?.rate ?? null;
  return avalonCompanyRead(profile)
    .map((section) => ({
      ...section,
      rows: section.rows.flatMap((row) => {
        if (["financialYearStartMonth", "taxRate", "secondTaxRate"].includes(row.id)) return [];
        if (row.missing) return [row];
        if (row.id === "country") return [{ ...row, value: avalonCountryName(row.value) }];
        if (row.id === "taxName" && rate !== null)
          return [{ ...row, value: `${row.value} at ${rate}%` }];
        if (row.id === "secondTaxName" && profile.secondTax?.rate)
          return [{ ...row, value: `${row.value} at ${profile.secondTax.rate}%` }];
        return [row];
      }),
    }))
    .filter((section) => section.rows.length > 0);
}

/** The card that asks an older company's owners for its country, once a round. */
export const AVALON_COUNTRY_ASK = {
  question: (company: string) =>
    `Which country is ${company} in? It sets tax words and date formats.`,
  country: "Country",
  choose: "Choose a country",
  save: "Save",
  notNow: "Not now",
  chose: (name: string, country: string) => `${name} chose ${country}.`,
  notNowAgain: (by: string) => `${by} said not now. Avalon Flow asks again in 30 days.`,
  notNowDone: (by: string) =>
    `${by} said not now. Avalon Flow won't ask again; Settings, Company details has it.`,
  setElsewhere: (country: string) => `Set to ${country} in Settings.`,
  failed: "Couldn't save the country.",
};

/** The same question asked at the first amount somebody types, before there is a currency for it. */
export const AVALON_COUNTRY_FIRST = {
  /** Over and under the phone's country row, until it is chosen. */
  title: msg("Choose your country"),
  detail: msg("Amounts, tax and dates follow it."),
  question: msg("Where are you based?"),
  others: msg("An owner needs to choose your country before an amount can be saved."),
};

/** How a country card closed, in one line. */
export const avalonCountryAskLine = (
  answered: NonNullable<AvalonCountryCardState["answered"]>,
): string => {
  switch (answered._tag) {
    case "chose":
      return AVALON_COUNTRY_ASK.chose(answered.by, avalonCountryName(answered.country));
    case "not_now":
      return answered.round === 1
        ? AVALON_COUNTRY_ASK.notNowAgain(answered.by)
        : AVALON_COUNTRY_ASK.notNowDone(answered.by);
    case "set":
      return AVALON_COUNTRY_ASK.setElsewhere(avalonCountryName(answered.country));
  }
};

export interface AvalonCountryCardView {
  readonly orgId: AvalonOrgId;
  readonly widgetId: AvalonWidgetId;
  readonly question: string;
  /** Still waiting on an answer: the picker and its buttons show. */
  readonly open: boolean;
  /** How it was answered; null while open, or when it closed unanswered. */
  readonly closed: string | null;
  /** The countries the company's records allow; null when the host doesn't say. */
  readonly fits: ReadonlyArray<string> | null;
  readonly accessibilityLabel: string;
}

const decodeCountryCard = Schema.decodeUnknownOption(AvalonCountryCardState);

export function avalonCountryCardView(widget: AvalonWidget): AvalonCountryCardView | null {
  const decoded = decodeCountryCard(widget.state);
  if (Option.isNone(decoded)) return null;
  const { company, answered } = decoded.value;
  const question = AVALON_COUNTRY_ASK.question(avalonCompanySaid(company));
  const closed = answered === undefined ? null : avalonCountryAskLine(answered);
  return {
    orgId: widget.orgId,
    widgetId: widget.widgetId,
    question,
    open: answered === undefined && widget.closedAt === null,
    closed,
    fits: decoded.value.fits ?? null,
    accessibilityLabel: closed === null ? question : `${question} ${closed}`,
  };
}
