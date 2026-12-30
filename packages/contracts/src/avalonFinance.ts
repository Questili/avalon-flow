import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { EnvironmentAuthorizationError, AuthAvalonChatScope } from "./auth.ts";
import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  AvalonAttachment,
  AvalonChatError,
  AvalonLabelText,
  AvalonOrgId,
  AvalonTrimmedText,
  AvalonWidgetId,
} from "./avalonChat.ts";
import { AvalonCompanyFile, AvalonCompanyFileInput } from "./avalonCompanyFile.ts";
import { AVALON_DEFAULT_HOME_CURRENCY } from "./avalonCurrency.ts";
import {
  AvalonCurrency,
  AvalonDay,
  AvalonListFieldKey,
  AvalonListId,
  AvalonMoney,
} from "./avalonMoney.ts";
import { TimeOfDay } from "./avalonTime.ts";
import { AvalonGstin, AvalonRecordState } from "./avalonWork.ts";

/**
 * Lists as configuration and the money they hold: list definitions, the cross-list dates view,
 * invoices' payments, the Money summary and the company profile. Owner only. Every figure is
 * computed by the server from integer minor units, one total per currency.
 */

export const AvalonWritableListFieldType = Schema.Literals([
  "text",
  "choice",
  "date",
  "person",
  "link",
  "money",
  "file",
]);
export const AvalonListFieldType = Schema.Literals([
  ...AvalonWritableListFieldType.literals,
  "number",
  "yesno",
]);
export type AvalonListFieldType = typeof AvalonListFieldType.Type;
export { AvalonListFieldKey };
const Label = AvalonLabelText.check(Schema.isMaxLength(60));

/** One typed field of a list. A retired field keeps its values on entries and takes no new ones. */
export const AvalonListField = Schema.Struct({
  key: AvalonListFieldKey,
  label: Label,
  type: AvalonListFieldType,
  /** A choice field's options. */
  choices: Schema.optional(Schema.Array(Label).check(Schema.isMaxLength(30))),
  /** What a link field points at. */
  link: Schema.optional(Schema.Literals(["clients", "projects", "list"])),
  linkList: Schema.optional(Schema.String),
  contact: Schema.optional(Schema.Boolean),
  /** Money fields always are. */
  sensitive: Schema.Boolean,
  retired: Schema.optional(Schema.Literal(true)),
});
export type AvalonListField = typeof AvalonListField.Type;

const AvalonStateLabels = Schema.Struct({
  open: Schema.optional(Label),
  doing: Schema.optional(Label),
  waiting: Schema.optional(Label),
  done: Schema.optional(Label),
  dropped: Schema.optional(Label),
});

/**
 * How a list numbers what it issues (CGST Rule 46(b)): a prefix, a series per Indian financial
 * year or one running series, and the digits the count is padded to, such as `AVALON/26-27/014`.
 * The server issues a number when an entry is issued, never at draft; it is never reused.
 */
export const AvalonNumberingRule = Schema.Struct({
  prefix: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,8}$/)),
  series: Schema.Literals(["financial_year", "running"]),
  width: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(6)),
});
export type AvalonNumberingRule = typeof AvalonNumberingRule.Type;

/** A list's one number check: a number field below or above another number field or a fixed number. */
export const AvalonListCheck = Schema.Struct({
  field: AvalonListFieldKey,
  below: Schema.optional(Schema.Union([AvalonListFieldKey, Schema.Finite])),
  above: Schema.optional(Schema.Union([AvalonListFieldKey, Schema.Finite])),
});
export type AvalonListCheck = typeof AvalonListCheck.Type;

export const AvalonRegisterVisibility = Schema.Struct({
  place: Schema.Literals(["clients", "money", "docs", "none"]),
  contactFields: Schema.Array(AvalonListFieldKey),
  requiresBooks: Schema.Boolean,
  neverTeam: Schema.Boolean,
});
export type AvalonRegisterVisibility = typeof AvalonRegisterVisibility.Type;
export const AvalonComputedName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-zA-Z0-9_]{0,39}$/),
);
/** A straight-line program: an argument may reference only an input or an earlier result. */
export const AvalonComputedField = Schema.Struct({
  name: AvalonComputedName,
  label: Label,
  kind: Schema.Literals(["number", "money", "choice", "text"]),
  op: Schema.Literals([
    "add",
    "sub",
    "mul",
    "div",
    "round",
    "days_since",
    "days_until",
    "is_overdue",
    "eq",
    "ne",
    "gt",
    "gte",
    "lt",
    "lte",
    "and",
    "or",
    "if",
  ]),
  args: Schema.Array(
    Schema.Union([Schema.Struct({ field: AvalonComputedName }), Schema.Finite, Label]),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(3)),
});
export type AvalonComputedField = typeof AvalonComputedField.Type;

export const AvalonRegisterAction = Schema.Struct({
  id: AvalonComputedName,
  label: Label,
  gate: Schema.Literals(["team", "clients", "money", "books", "owner_level"]),
  whenState: Schema.optional(AvalonRecordState),
  when: Schema.optional(
    Schema.Struct({ field: AvalonComputedName, equals: Schema.Union([Schema.Finite, Label]) }),
  ),
  patch: Schema.Record(
    AvalonListFieldKey,
    Schema.NullOr(Schema.Union([AvalonTrimmedText, Schema.Finite, AvalonMoney])),
  ),
  inputs: Schema.optional(
    Schema.Array(
      Schema.Struct({
        field: AvalonListFieldKey,
        required: Schema.optional(Schema.Boolean),
        label: Schema.optional(Label),
      }),
    ).check(Schema.isMaxLength(20)),
  ),
  issueNumber: Schema.optional(Schema.Struct({ prefix: AvalonNumberingRule.fields.prefix })),
  spawn: Schema.optional(
    Schema.Struct({
      list: AvalonListId,
      titleTemplate: AvalonTrimmedText.check(Schema.isMaxLength(240)),
      linkField: Schema.optional(AvalonListFieldKey),
    }),
  ),
  requiresConfirm: Schema.Boolean,
});
export type AvalonRegisterAction = typeof AvalonRegisterAction.Type;
export const AvalonListRollup = Schema.Struct({
  name: AvalonComputedName,
  from: AvalonListId,
  via: AvalonListFieldKey,
  sum: Schema.optional(AvalonListFieldKey),
  op: Schema.optional(Schema.Literals(["count", "sum", "avg", "min", "max"])),
  field: Schema.optional(AvalonComputedName),
});

export const AvalonRegisterChildSpec = Schema.Struct({
  from: AvalonListId,
  via: AvalonListFieldKey,
  label: Label,
  columns: Schema.Array(AvalonComputedName).check(Schema.isMinLength(1), Schema.isMaxLength(24)),
  writable: Schema.optional(
    Schema.Struct({
      add: Schema.optional(Schema.Boolean),
      edit: Schema.optional(Schema.Boolean),
      remove: Schema.optional(Schema.Boolean),
      fields: Schema.optional(Schema.Array(AvalonListFieldKey).check(Schema.isMaxLength(24))),
    }),
  ),
});
export type AvalonRegisterChildSpec = typeof AvalonRegisterChildSpec.Type;

const AvalonRegisterFeatures = {
  computed: Schema.optional(Schema.Array(AvalonComputedField).check(Schema.isMaxLength(24))),
  actions: Schema.optional(Schema.Array(AvalonRegisterAction).check(Schema.isMaxLength(12))),
  lookups: Schema.optional(
    Schema.Array(Schema.Struct({ via: AvalonListFieldKey, field: AvalonComputedName })).check(
      Schema.isMaxLength(12),
    ),
  ),
  children: Schema.optional(Schema.Array(AvalonRegisterChildSpec).check(Schema.isMaxLength(8))),
  discussion: Schema.optional(Schema.Boolean),
  steps: Schema.optional(Schema.Boolean),
};
export const AvalonListDefinition = Schema.Struct({
  ...AvalonRegisterFeatures,
  visibility: Schema.optional(AvalonRegisterVisibility),
  rollups: Schema.optional(Schema.Array(AvalonListRollup).check(Schema.isMaxLength(10))),
  list: AvalonListId,
  name: Label,
  /** Singular noun for one entry ("task", "invoice", "leave request"); optional for older hosts. */
  noun: Schema.optional(Label),
  /** Its entries' key prefix: `EXP` makes `EXP-31`. */
  prefix: Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9]{0,5}$/)),
  /** Work and the light CRM: code depends on them and their shape is fixed. */
  builtIn: Schema.Boolean,
  /** Which of the five states it uses, and what it calls them. */
  states: Schema.Array(AvalonRecordState),
  stateLabels: AvalonStateLabels,
  defaultState: AvalonRecordState,
  categories: Schema.Array(Label),
  /** How a category reads where that differs from how it is stored: `gst` as `GST`. */
  categoryLabels: Schema.optional(Schema.Record(Schema.String, Label)),
  fields: Schema.Array(AvalonListField),
  remindOn: Schema.optional(AvalonListFieldKey),
  /**
   * One check on every entry: a number field below or above another number field or a fixed
   * number. Sent only to a caller that accepts `check`, which reads one of `below` and `above`.
   */
  check: Schema.optional(AvalonListCheck),
  /** New entries are labelled sensitive. */
  sensitive: Schema.Boolean,
  team: Schema.optional(Schema.Boolean),
  teamSince: Schema.optional(Schema.NullOr(NonNegativeInt)),
  /**
   * The bank register: where statements and bank alerts go, whatever it is called. Sent only on
   * that list, and only to the owner and co-owners.
   */
  bankRegister: Schema.optional(Schema.Literal(true)),
  /** Its entries carry an amount, in `currency` unless they say otherwise. */
  amount: Schema.Boolean,
  currency: AvalonCurrency,
  /** Its entries are paid over time: each keeps its payments and a balance, as invoices do. */
  payments: Schema.optional(Schema.Literal(true)),
  /** What the entry's `dueAt` and `dateAt` are called here; absent when it has none. */
  dueLabel: Schema.optional(Label),
  dateLabel: Schema.optional(Label),
  /** Its entries get a number from the server when issued. */
  numbering: Schema.optional(AvalonNumberingRule),
  archivedAt: Schema.NullOr(IsoDateTime),
  rev: NonNegativeInt,
  /** On a teammate's active team lists, whether the host would accept Archive. */
  canArchive: Schema.optional(Schema.Boolean),
  /** Entries that are neither done nor dropped. */
  open: NonNegativeInt,
});
export type AvalonListDefinition = typeof AvalonListDefinition.Type;

const ProfileText = Schema.NullOr(AvalonTrimmedText.check(Schema.isMaxLength(500)));
export const AvalonCompanyBank = Schema.Struct({
  accountName: ProfileText,
  accountNumber: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9A-Z]{6,34}$/))),
  ifsc: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z]{4}0[A-Z0-9]{6}$/))),
  bankName: ProfileText,
  branch: ProfileText,
  upi: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[\w.-]{2,256}@[A-Za-z]{2,64}$/))),
  /** The bank's code outside India, as its region calls it: a sort code, a routing number. */
  code: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9A-Z]{3,20}$/)))),
  /** SWIFT or BIC, for money from abroad. */
  swift: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/))),
  ),
});
export type AvalonCompanyBank = typeof AvalonCompanyBank.Type;
/** Logo files a recipe may show: drawn as sent, never re-encoded. */
const AVALON_LOGO_MIME_TYPES = ["image/png", "image/jpeg", "image/svg+xml"] as const;
/** The largest logo file the host keeps. */
export const AVALON_LOGO_MAX_BYTES = 10 * 1024 * 1024;
/** The company's logo: Avalon's own copy of an image the owner sent, kept with the profile. */
export const AvalonCompanyLogo = Schema.Struct({
  attachmentId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  name: AvalonTrimmedText.check(Schema.isMaxLength(255)),
  mimeType: Schema.Literals(AVALON_LOGO_MIME_TYPES),
  bytes: NonNegativeInt,
  /** In pixels; `null` for an SVG with no size of its own. */
  width: Schema.NullOr(NonNegativeInt),
  height: Schema.NullOr(NonNegativeInt),
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
});
export type AvalonCompanyLogo = typeof AvalonCompanyLogo.Type;
/** Fonts every recipe can use: Typst's own and the open-licence ones Avalon fetches. */
export const AVALON_RECIPE_FONTS = [
  "Poppins",
  "Mukta",
  "Libertinus Serif",
  "New Computer Modern",
  "DejaVu Sans Mono",
] as const;
const BrandColor = Schema.NullOr(Schema.String.check(Schema.isPattern(/^#[0-9A-Fa-f]{6}$/)));
/** How the company's documents look where a recipe asks: colours, a font and a footer line. */
export const AvalonCompanyBrand = Schema.Struct({
  primaryColor: BrandColor,
  secondaryColor: BrandColor,
  font: Schema.NullOr(Schema.Literals(AVALON_RECIPE_FONTS)),
  footer: Schema.NullOr(AvalonTrimmedText.check(Schema.isMaxLength(300))),
});
export type AvalonCompanyBrand = typeof AvalonCompanyBrand.Type;
const NO_BRAND: AvalonCompanyBrand = {
  primaryColor: null,
  secondaryColor: null,
  font: null,
  footer: null,
};
/**
 * A rate the owner set: `rate` units of the home currency for one unit of `currency`, as of a day.
 * Only for "about ₹x" beside a foreign amount; never in an exact figure, invoice or export.
 */
export const AvalonCurrencyRate = Schema.Struct({
  currency: AvalonCurrency,
  rate: Schema.String.check(Schema.isPattern(/^(?:0|[1-9]\d{0,6})(?:\.\d{1,6})?$/)),
  asOf: AvalonDay,
});
export type AvalonCurrencyRate = typeof AvalonCurrencyRate.Type;
const AvalonCurrencyRates = Schema.Array(AvalonCurrencyRate).check(
  Schema.isMaxLength(20),
  Schema.makeFilter(
    (rates: ReadonlyArray<AvalonCurrencyRate>) =>
      new Set(rates.map((one) => one.currency)).size === rates.length &&
      rates.every((one) => /[1-9]/.test(one.rate)),
    { expected: "one rate above zero per currency" },
  ),
);
/** A country as ISO 3166 alpha-2 writes it: `IN`, `GB`, `US`. */
export const AvalonCountryCode = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/));
/** The month a financial year starts in: 1 for January. */
export const AvalonMonthNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }));
/** The one tax the company charges on what it sells outside India, such as VAT at 20 percent. */
export const AvalonCompanyTax = Schema.Struct({
  name: AvalonTrimmedText.check(Schema.isMaxLength(40)),
  /** A percent, such as "20" or "7.5"; null charges none until it is set. */
  rate: Schema.NullOr(Schema.String.check(Schema.isPattern(/^(?:100|\d{1,2}(?:\.\d{1,3})?)$/))),
  /** Whether the prices it is charged on already include it. */
  pricesInclude: Schema.NullOr(Schema.Boolean),
});
export type AvalonCompanyTax = typeof AvalonCompanyTax.Type;
/** A tax number outside India, spaces out: "DE123456789", "GB123456789", "123456789RT0001". */
export const AvalonTaxNumber = Schema.String.check(Schema.isPattern(/^[0-9A-Z./-]{3,40}$/));
/** A second tax on the same price as the first, with a number of its own: Québec's QST beside GST. */
export const AvalonSecondTax = Schema.Struct({
  name: AvalonCompanyTax.fields.name,
  rate: AvalonCompanyTax.fields.rate,
  number: Schema.NullOr(AvalonTaxNumber),
});
export type AvalonSecondTax = typeof AvalonSecondTax.Type;
/** A SAC or HSN code as GST writes it: 4 to 8 digits. */
export const AvalonSacCode = Schema.String.check(Schema.isPattern(/^\d{4,8}$/));
/** The days of a week the company doesn't work; 0 is Sunday. At least one is left to work. */
export const AvalonDaysOff = Schema.Array(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })),
).check(Schema.isMaxLength(6), Schema.isUnique());
export const AvalonOpenHours = Schema.Struct({ from: TimeOfDay, to: TimeOfDay }).check(
  Schema.makeFilter(
    (hours: { readonly from: string; readonly to: string }) => hours.from < hours.to,
  ),
);
export type AvalonOpenHours = typeof AvalonOpenHours.Type;
export const AVALON_MOST_HOLIDAYS = 500;
export const AvalonHoliday = Schema.Struct({
  day: AvalonDay,
  name: AvalonTrimmedText.check(Schema.isMaxLength(80)),
});
export type AvalonHoliday = typeof AvalonHoliday.Type;
export const AvalonHolidays = Schema.Array(AvalonHoliday).check(
  Schema.isMaxLength(AVALON_MOST_HOLIDAYS),
  Schema.makeFilter(
    (all: ReadonlyArray<AvalonHoliday>) => new Set(all.map(({ day }) => day)).size === all.length,
    { expected: "each day once" },
  ),
);
const AvalonCompanyProfileFields = {
  legalName: ProfileText,
  tradeName: ProfileText,
  address: ProfileText,
  gstin: Schema.NullOr(AvalonGstin),
  pan: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z]{5}\d{4}[A-Z]$/))),
  /** The State the company supplies from, as a GST state code or name. */
  placeOfSupply: Schema.NullOr(AvalonTrimmedText.check(Schema.isMaxLength(60))),
  /** The services accounting code its invoices usually carry. */
  sac: Schema.NullOr(AvalonSacCode),
  bank: AvalonCompanyBank,
  /** The letter of undertaking exports go under without IGST: its ARN, and the day it was filed. */
  lutNumber: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z0-9]{8,20}$/))),
  ),
  lutDate: Schema.optional(Schema.NullOr(AvalonDay)),
  // Profiles stored before the logo and brand existed read as having neither.
  logo: Schema.NullOr(AvalonCompanyLogo).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  brand: AvalonCompanyBrand.pipe(Schema.withDecodingDefaultKey(Effect.succeed(NO_BRAND))),
  /** What the company keeps its books in; estimates beside foreign amounts are in it. */
  homeCurrency: AvalonCurrency.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(AVALON_DEFAULT_HOME_CURRENCY)),
  ),
  rates: AvalonCurrencyRates.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /**
   * Whether a currency with no rate typed is estimated at the daily reference rates. On unless an
   * owner turns it off; off, estimates use typed rates only. Absent reads as on, and on is sent
   * and stored as absent, so a profile that never turned it off reads byte for byte as before.
   */
  autoRates: Schema.optionalKey(Schema.Boolean).pipe(
    Schema.decodeTo(
      Schema.Boolean,
      SchemaTransformation.transformOptional<boolean, boolean>({
        decode: (raw) => Option.some(Option.getOrElse(raw, () => true)),
        encode: (on) => Option.filter(on, (value) => !value),
      }),
    ),
  ),
  /**
   * Where the company is. Stored before countries existed it is absent: a rupee company reads as
   * India, any other as unset. Unset has no tax line and a January year.
   */
  country: Schema.optional(Schema.NullOr(AvalonCountryCode)),
  financialYearStartMonth: Schema.optional(AvalonMonthNumber),
  /** Null charges no tax; India's GST is worked out by the invoice recipe instead. */
  tax: Schema.optional(Schema.NullOr(AvalonCompanyTax)),
  secondTax: Schema.optional(Schema.NullOr(AvalonSecondTax)),
  /** The company's number for its tax outside India; India's is `gstin`. */
  taxNumber: Schema.optional(Schema.NullOr(AvalonTaxNumber)),
  /**
   * False when an owner said the company is not registered for its country's tax: its documents
   * charge none and print no client's tax number. Absent or null when not said.
   */
  taxRegistered: Schema.optional(Schema.NullOr(Schema.Literal(false))),
  /** Stored once an owner says; read, it is otherwise what is usual in the company's country. */
  daysOff: Schema.optional(AvalonDaysOff),
  holidays: Schema.optional(AvalonHolidays),
  /** When it opens and shuts on the days it works. Nine to five until an owner says. */
  openHours: Schema.optional(AvalonOpenHours),
};
export const AvalonCompanyProfileData = Schema.Struct(AvalonCompanyProfileFields);
export type AvalonCompanyProfileData = typeof AvalonCompanyProfileData.Type;
/**
 * A published rate as an estimate uses it: `rate` units of the home currency for one unit of
 * `currency`, worked out from the euro rates the source published for `day`.
 */
export const AvalonReferenceRate = Schema.Struct({
  currency: AvalonCurrency,
  rate: AvalonCurrencyRate.fields.rate,
  day: AvalonDay,
  source: Schema.Literal("ECB"),
});
export type AvalonReferenceRate = typeof AvalonReferenceRate.Type;
/** How the host's daily fetch of reference rates went: the newest day it holds, and any failing. */
export const AvalonRateFetch = Schema.Struct({
  lastDay: Schema.NullOr(AvalonDay),
  lastSuccessAt: Schema.NullOr(IsoDateTime),
  failingSince: Schema.NullOr(IsoDateTime),
});
export type AvalonRateFetch = typeof AvalonRateFetch.Type;
/** The company's legal and bank details: sensitive, the owner's, read by agents only in his turns. */
export const AvalonCompanyProfile = Schema.Struct({
  ...AvalonCompanyProfileFields,
  /**
   * The newest reference rates into the home currency, one per other currency the source
   * publishes. Absent while `autoRates` is off or none is held for the home currency.
   */
  referenceRates: Schema.optional(Schema.Array(AvalonReferenceRate)),
  /** Absent while `autoRates` is off or before the host first tried to fetch rates. */
  rateFetch: Schema.optional(AvalonRateFetch),
  rev: NonNegativeInt,
  updatedAt: Schema.NullOr(IsoDateTime),
});
export type AvalonCompanyProfile = typeof AvalonCompanyProfile.Type;
export const AvalonCompanyProfileInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonCompanyProfileInput = typeof AvalonCompanyProfileInput.Type;

/** Where "Download everything" streams the company's zip from; the link's token is the credential. */
export const AVALON_EXPORT_TOO_LARGE =
  "This export is too large for one file; ask whoever runs the host for a backup.";
export const AVALON_EXPORT_ROUTE = "/api/avalon/export";
/** What that zip holds and leaves out: the zip's README and the user guide say it in these words. */
export const AVALON_EXPORT_HOLDS =
  "The ZIP includes the Spaces you can open: every list as a spreadsheet, how each Space is set up, notes on records with their files, and every change to a record. It includes current docs, earlier doc versions, and the files and folders you can open. You also get teammates, their roles and access, the chats and attachments you can open, and company memory with the standing rules. It also holds schedules and check-ins, agents and their characters, company settings, and which services are connected.";
export const AVALON_EXPORT_LEAVES =
  "It is not a full backup. Passwords, keys, sign-ins, devices, recovery codes and the company's full bank details stay out, and so do records in archived Spaces, archived chats, other people's private chats, private memory, personal mailboxes and the Trash.";
export const AvalonExportLinkInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonExportLinkInput = typeof AvalonExportLinkInput.Type;
/** A relative link, good for minutes and for the session that asked for it. */
export const AvalonExportLink = Schema.Struct({
  url: Schema.String,
  fileName: Schema.String,
  expiresAt: Schema.String,
});
export type AvalonExportLink = typeof AvalonExportLink.Type;
/** Only the fields given change; `null` clears one. A stale `rev` is a conflict. */
export const AvalonCompanyProfileSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  rev: NonNegativeInt,
  legalName: Schema.optional(AvalonCompanyProfileFields.legalName),
  tradeName: Schema.optional(AvalonCompanyProfileFields.tradeName),
  address: Schema.optional(AvalonCompanyProfileFields.address),
  gstin: Schema.optional(AvalonCompanyProfileFields.gstin),
  pan: Schema.optional(AvalonCompanyProfileFields.pan),
  placeOfSupply: Schema.optional(AvalonCompanyProfileFields.placeOfSupply),
  sac: Schema.optional(AvalonCompanyProfileFields.sac),
  lutNumber: AvalonCompanyProfileFields.lutNumber,
  lutDate: AvalonCompanyProfileFields.lutDate,
  bank: Schema.optional(
    Schema.Struct({
      accountName: Schema.optional(AvalonCompanyBank.fields.accountName),
      accountNumber: Schema.optional(AvalonCompanyBank.fields.accountNumber),
      ifsc: Schema.optional(AvalonCompanyBank.fields.ifsc),
      bankName: Schema.optional(AvalonCompanyBank.fields.bankName),
      branch: Schema.optional(AvalonCompanyBank.fields.branch),
      upi: Schema.optional(AvalonCompanyBank.fields.upi),
      code: AvalonCompanyBank.fields.code,
      swift: AvalonCompanyBank.fields.swift,
    }),
  ),
  /** A fresh upload of the caller's own, which the host checks and keeps as the logo; null clears it. */
  logo: Schema.optional(Schema.NullOr(AvalonAttachment)),
  brand: Schema.optional(
    Schema.Struct({
      primaryColor: Schema.optional(AvalonCompanyBrand.fields.primaryColor),
      secondaryColor: Schema.optional(AvalonCompanyBrand.fields.secondaryColor),
      font: Schema.optional(AvalonCompanyBrand.fields.font),
      footer: Schema.optional(AvalonCompanyBrand.fields.footer),
    }),
  ),
  homeCurrency: Schema.optional(AvalonCurrency),
  /** Replaces every rate; send the list without one to remove it. */
  rates: Schema.optional(AvalonCurrencyRates),
  autoRates: Schema.optional(Schema.Boolean),
  /** A new country also brings its currency, year and tax for any of those not sent with it. */
  country: Schema.optional(Schema.NullOr(AvalonCountryCode)),
  financialYearStartMonth: Schema.optional(AvalonMonthNumber),
  tax: Schema.optional(Schema.NullOr(AvalonCompanyTax)),
  secondTax: AvalonCompanyProfileFields.secondTax,
  taxNumber: AvalonCompanyProfileFields.taxNumber,
  /** False says the company is not registered for its tax, and clears its tax number; null unsays it. */
  taxRegistered: Schema.optional(Schema.NullOr(Schema.Literal(false))),
  /** A new country brings its own days off unless they are sent with it. */
  daysOff: AvalonCompanyProfileFields.daysOff,
  /** Replaces the whole list. */
  holidays: AvalonCompanyProfileFields.holidays,
  openHours: AvalonCompanyProfileFields.openHours,
});
export type AvalonCompanyProfileSetInput = typeof AvalonCompanyProfileSetInput.Type;

export const AvalonCountryCardState = Schema.Struct({
  company: Schema.String,
  round: Schema.Literals([1, 2]),
  /** Needs you reads a card's question from its state. */
  question: Schema.optional(Schema.String),
  /** The countries the company's own records allow (its tax number's, its currency's), when they say. */
  fits: Schema.optional(Schema.Array(Schema.String)),
  answered: Schema.optional(
    Schema.Union([
      Schema.TaggedStruct("chose", { by: Schema.String, country: Schema.String }),
      Schema.TaggedStruct("not_now", {
        by: Schema.String,
        round: Schema.Literals([1, 2]),
      }),
      Schema.TaggedStruct("set", { country: Schema.String }),
    ]),
  ),
});
export type AvalonCountryCardState = typeof AvalonCountryCardState.Type;

export const AvalonAnswerCountryCardInput = Schema.Struct({
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
  answer: Schema.Union([
    Schema.TaggedStruct("country", { country: AvalonCountryCode }),
    Schema.TaggedStruct("not_now", {}),
  ]),
});
export type AvalonAnswerCountryCardInput = typeof AvalonAnswerCountryCardInput.Type;

const AVALON_FINANCE_WS_METHODS = {
  companyProfile: "avalon.work.companyProfile",
  companyFile: "avalon.work.companyFile",
  setCompanyProfile: "avalon.work.setCompanyProfile",
  answerCountryCard: "avalon.work.answerCountryCard",
  exportLink: "avalon.work.exportLink",
} as const;

const error = Schema.Union([AvalonChatError, EnvironmentAuthorizationError]);
// Owner only, on the server; a chat-only session is refused before any handler runs.
export const AvalonFinanceRpcs = [
  Rpc.make(AVALON_FINANCE_WS_METHODS.exportLink, {
    payload: AvalonExportLinkInput,
    success: AvalonExportLink,
    error,
  }),
  Rpc.make(AVALON_FINANCE_WS_METHODS.companyProfile, {
    payload: AvalonCompanyProfileInput,
    success: AvalonCompanyProfile,
    error,
  }),
  Rpc.make(AVALON_FINANCE_WS_METHODS.companyFile, {
    payload: AvalonCompanyFileInput,
    success: AvalonCompanyFile,
    error,
  }),
  Rpc.make(AVALON_FINANCE_WS_METHODS.setCompanyProfile, {
    payload: AvalonCompanyProfileSetInput,
    success: AvalonCompanyProfile,
    error,
  }),
  Rpc.make(AVALON_FINANCE_WS_METHODS.answerCountryCard, {
    payload: AvalonAnswerCountryCardInput,
    success: AvalonCompanyProfile,
    error,
  }),
] as const;

export const AVALON_FINANCE_RPC_SCOPES = {
  // Bank details: read and written only where owner settings are.
  [AVALON_FINANCE_WS_METHODS.companyProfile]: AuthAvalonChatScope,
  [AVALON_FINANCE_WS_METHODS.companyFile]: AuthAvalonChatScope,
  [AVALON_FINANCE_WS_METHODS.setCompanyProfile]: AuthAvalonChatScope,
  [AVALON_FINANCE_WS_METHODS.answerCountryCard]: AuthAvalonChatScope,
  // Everything the company keeps, to the owner alone; the zip comes over HTTP, not the socket.
  [AVALON_FINANCE_WS_METHODS.exportLink]: AuthAvalonChatScope,
} as const;
