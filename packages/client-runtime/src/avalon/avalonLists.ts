// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import type {
  AvalonFieldValue,
  AvalonFileRef,
  AvalonListCheck,
  AvalonListDefinition,
  AvalonListField,
  AvalonListGroupBy,
  AvalonListId,
  AvalonListTotals,
  AvalonListUpdateInput,
  AvalonMoney,
  AvalonBankKnown,
  AvalonMoneyTotals,
  AvalonOrgId,
  AvalonPayment,
  AvalonPaymentSource,
  AvalonRecord,
  AvalonRecordDetail,
  AvalonRecordKey,
  AvalonRecordState,
  AvalonShell,
  AvalonWorkListInput,
  AvalonWritableListFieldType,
  AvalonWorkPrincipal,
  AvalonPersonAccess,
} from "@t3tools/contracts";
import {
  AVALON_RECORD_STATE_WORDS,
  AVALON_TASK_STATE_WORDS,
  avalonOwnerLevel,
} from "@t3tools/contracts";
import {
  AVALON_BILL_TO_NAME,
  avalonBillToEditable,
  avalonBillToName,
  avalonIsBillToField,
} from "./avalonBillTo.ts";
import {
  AVALON_LIST_DAY,
  AVALON_LIST_DUE,
  avalonListDateText,
  avalonListDueText,
  avalonListFieldColumnText,
  avalonListStateText,
  avalonListTitleColumnText,
} from "./avalonListColumnCopy.ts";
import { avalonRecordOwes } from "./avalonOwes.ts";
import { avalonIsBankRegister, avalonSectionSwitchOn } from "./avalonShell.ts";
import {
  formatAvalonMoney,
  AVALON_DEFAULT_HOME_CURRENCY,
  AVALON_LISTS_NEVER_TEAM,
  avalonBuiltInFieldLabel,
  avalonBuiltInInternalField,
  avalonCurrency,
  avalonListTitleLabel,
  parseAvalonMoney,
  avalonWhenFormat,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { AVALON_OFFLINE_NOT_SENT, avalonFailure } from "./avalonAnswers.ts";
import {
  isAvalonChatError,
  avalonWorkAllDay,
  avalonWorkClosed,
  avalonWorkDueLabel,
  avalonWorkDueText,
  avalonWorkName,
  avalonRepeatText,
  type AvalonWorkNames,
  type AvalonWorkRef,
} from "./avalonWork.ts";

/**
 * Lists an agent set up in chat, as data: any fields, states and categories, with or without
 * amounts, dates, files and repeats. Nothing here knows what a list is for.
 */

/** How far Avalon sees the bank, and where a payment came from, as people read it. */
export const AVALON_BANK = {
  knownTo: (day: string) => `Bank known to ${day}`,
  unseen: "Avalon Flow can't see the bank yet: upload a statement",
  upload: "Upload a statement",
  /** The chat it opens starts with this; the statement is attached there, as always. */
  uploadMessage: "Here is the bank statement: ",
  notPaid: (day: string | null) =>
    day === null
      ? "Not recorded as paid. Avalon Flow can't see the bank yet."
      : `Not recorded as paid. Bank known to ${day}.`,
  restNotPaid: (day: string | null) =>
    day === null
      ? "The rest isn't recorded as paid. Avalon Flow can't see the bank yet."
      : `The rest isn't recorded as paid. Bank known to ${day}.`,
  fromStatement: "from the bank statement",
  recordedBy: (name: string) => `recorded by ${name}`,
  recordedOnWord: (agent: string, person: string) => `recorded by ${agent} on ${person}'s word`,
  recordedHere: "recorded in Avalon Flow",
};

const bankDayFormat = avalonWhenFormat("date", { zone: "UTC" });
const bankDayYearFormat = avalonWhenFormat("dateYear", { zone: "UTC" });
/** "31 Oct", with its year when it isn't this one. */
const avalonBankDay = (day: string, now: Date) => {
  const at = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return day;
  return day.slice(0, 4) === String(now.getFullYear())
    ? bankDayFormat.format(at)
    : bankDayYearFormat.format(at);
};

/** Money's quiet line: how far Avalon sees the bank; null from a host that doesn't say. */
export const avalonBankKnownText = (known: AvalonBankKnown | undefined, now: Date) =>
  known === undefined
    ? null
    : known.through === null
      ? AVALON_BANK.unseen
      : AVALON_BANK.knownTo(avalonBankDay(known.through, now));

/**
 * An Invoices draft nothing came in on shows no balance: it is owed once issued. Display only;
 * `balance` stays on the record, as Mark paid and older phones record a payment from it.
 */
export const avalonDraftShowsNoBalance = (
  item: Pick<AvalonRecord, "list" | "state" | "amount" | "balance">,
) =>
  item.list === "invoices" &&
  item.state === "open" &&
  item.balance !== undefined &&
  item.amount !== undefined &&
  item.balance.minor >= item.amount.minor;

/**
 * The balance a list prints as owed: none on a draft nothing came in on, nor on an invoice the card
 * and Money home count as owing nothing (`avalonRecordOwes`). Display only, like the draft rule.
 */
const avalonOwedBalance = (item: Pick<AvalonRecord, "list" | "state" | "amount" | "balance">) =>
  item.balance === undefined ||
  avalonDraftShowsNoBalance(item) ||
  (item.list === "invoices" && item.balance.minor > 0 && !avalonRecordOwes(item))
    ? null
    : item.balance;

/** An issued invoice's line while some of it is owed: never more certain than the bank. */
export const avalonInvoiceBankText = (
  item: Pick<AvalonRecordDetail, "state" | "bankKnown" | "balance" | "amount">,
  now: Date,
) => {
  const known = item.bankKnown;
  if (known === undefined || item.state !== "waiting" || item.balance === undefined) return null;
  if (item.balance.minor === 0) return null;
  const day = known.through === null ? null : avalonBankDay(known.through, now);
  return item.amount !== undefined && item.balance.minor < item.amount.minor
    ? AVALON_BANK.restNotPaid(day)
    : AVALON_BANK.notPaid(day);
};

/** Where a payment came from; null from a host that doesn't say. */
export const avalonPaymentSourceText = (
  source: AvalonPaymentSource | undefined,
  names: Pick<AvalonWorkNames, "people" | "agents">,
) => {
  if (source === undefined) return null;
  switch (source._tag) {
    case "statement":
      return AVALON_BANK.fromStatement;
    case "person": {
      const person = names.people.get(source.personId) ?? "someone";
      return source.agentId === undefined
        ? AVALON_BANK.recordedBy(person)
        : AVALON_BANK.recordedOnWord(names.agents.get(source.agentId) ?? "an agent", person);
    }
    case "agent":
      return AVALON_BANK.recordedBy(names.agents.get(source.agentId) ?? "an agent");
    case "recorded":
      return AVALON_BANK.recordedHere;
  }
};

/** The Lists page's own words, for the web and the phone. */
export const AVALON_LISTS_PAGE = {
  loading: msg("Loading lists"),
  cannotAdd: msg("You can’t add entries to this list."),
  refused: msg("Lists aren't open to you"),
  refusedDetail: msg("An owner decides who sees the company's lists."),
  search: msg("Search lists"),
  noMatch: msg("No list is called that."),
} as const;

export const AVALON_LISTS = {
  listGone: msg("You can't open this list"),
  goneDetail: msg("It's no longer shared with you, or it's in another company."),
  title: "Lists",
  search: msg("Search this list"),
  /** A list opened from a Money figure: only what the figure counted. */
  kept: "Counted in Money",
  loadFailed: "Couldn't load your lists",
  entriesFailed: "Couldn't load this list",
  none: {
    title: "No lists yet",
    detail:
      "Ask an agent to start tracking something: expenses, invoices, renewals, equipment, anything with a name and a few details.",
  },
  ask: "Ask an agent to start one",
  askMessage: "Start tracking ",
  archived: "Put away",
  showArchived: "Show lists you put away",
  all: msg("All"),
  late: msg("Overdue"),
  expired: "Expired",
  noCategory: "No category",
  noClient: "No client",
  anyCategory: "Any category",
  anyClient: "Any client",
  clientFilter: "Client",
  billed: "Billed",
  sentWaiting: "Sent, waiting",
  accepted: "Accepted",
  moneyIn: "Money in",
  moneyOut: "Money out",
  net: "Net",
  owed: "Still owed",
  received: "Received",
  paidOut: "Paid",
  groupBy: "Group by",
  group: {
    none: "Nothing",
    category: "Category",
    month: "Month",
    financialYear: "Financial year",
  } satisfies Record<AvalonListGroupBy, string>,
  view: "View",
  rows: "Rows",
  table: "Table",
  entry: {
    amount: msg("Amount"),
    category: msg("Category"),
    client: msg("Client"),
    project: msg("Project"),
    owner: msg({ context: "list field: who has an entry" })`With`,
    repeats: msg("Repeats"),
    notes: msg("Notes"),
    files: msg("Files"),
    history: msg("History"),
    noDate: msg("No date"),
    payments: msg("Payments"),
    noPayments: msg("No payments yet."),
    recordPayment: "Record a payment",
    markPaid: "Mark paid",
    markedPaid: (title: string) => `Marked paid: ${title}`,
    paymentUndone: (title: string) => `Payment taken back: ${title}`,
    payAmount: "Amount received",
    payDay: "Received on",
    payNote: "Note",
    payNotePlaceholder: "How it was paid, or its reference",
    payTds: "Tax withheld",
    paySave: "Record payment",
    payMoved: msg(
      "Someone just recorded a payment here, or changed the amount, so yours wasn't saved. Check what is still owed, then record it again if it's another payment.",
    ),
    takeBack: "Take back",
    takenBack: "Taken back",
    takeBackTitle: "Take this payment back?",
    takeBackDetail: "It stays in the history and stops counting. The entry is owed again.",
    left: msg("Still owed"),
    leftOnInvoice: "left on this invoice",
    received: "Received",
    paidInFull: "Paid in full",
    status: msg("Status"),
    stopRepeat: "Stop repeating",
    askChange: "Ask an agent to change this",
    title: "Title",
    edit: msg("Edit"),
    save: msg("Save"),
    none: msg("None"),
    addFile: "Add a file",
    removeFile: "Remove",
    filesTitle: "Files from your chats",
    filesSearch: "Search files by name",
    filesNone: "No files in your chats yet. Send one to an agent, then add it here.",
    filesNoMatch: "No file with that name.",
    filesFailed: "Couldn't load your files.",
    amountPlaceholder: "Amount, and its currency if it isn't yours",
    retiredField: "No longer used",
    private: "Private.",
    gone: {
      title: "This entry isn't here any more",
      detail: "Open its list to see what there is now.",
    },
  },
  edit: {
    title: "List settings",
    name: "Name",
    states: "What it calls each status",
    fields: "Details",
    retire: "Stop using",
    restore: "Use again",
    retired: "No longer used. Entries keep what they have.",
    categories: "What it calls each category",
    payments: "Entries are paid in parts",
    paymentsDetail: "Each entry keeps its payments and what is still owed, as invoices do.",
    team: "The team works on this list",
    teamDetail:
      "Everyone on the team sees the entries added after this is turned on, and can add and update them. Entries marked sensitive stay private, and amounts and private details stay hidden from anyone without Money. Turn it off to hide the list from the team again.",
    archive: "Put this list away",
    archiveDetail:
      "It stops taking new entries. Nothing is deleted, and you can bring it back here in its settings.",
    restoreList: "Bring this list back",
    builtIn: "This list is part of Avalon Flow and can't be changed here.",
    save: "Save",
    cancel: "Cancel",
  },
  onlyOwner: {
    title: "Lists aren't open to you",
    detail: "Owners keep lists and money. Ask one of them if you need something.",
  },
};

/**
 * Why an opened list isn't among someone's lists: put away or renamed, or, for someone without
 * Money (a lead's lists leave Money's out), one they may not open, said as a member hears it.
 * Until the host says who they are (`me` null), it reads as gone.
 */
export const avalonListMissing = (
  me: {
    readonly access?: AvalonPersonAccess | undefined;
    readonly places?: { readonly money: boolean } | undefined;
  } | null,
) =>
  me?.places === undefined || avalonOwnerLevel(me.access) || me.places.money
    ? { title: AVALON_LISTS.listGone, detail: AVALON_LISTS.goneDetail }
    : AVALON_LISTS.onlyOwner;

/** A list as people know it: its own name, else its id in words ("Credit notes"), never the id. */
export function avalonListName(
  list: string,
  defs: ReadonlyArray<Pick<AvalonListDefinition, "list" | "name">>,
): string {
  const named = defs.find((def) => def.list === list)?.name;
  if (named) return named;
  const words = list.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Money

/** How many digits follow the point in `currency`: 2 for rupees, 0 for yen. */
export const avalonMinorDigits = (currency: string) => avalonCurrency(currency).decimals;

/**
 * What a person calls an entry: its issued number (INV/26-27/004), else its key while it has none.
 * `number` is a ref's own, or an entry's `fields.number`.
 */
export const avalonRecordName = (key: string, number: unknown) =>
  typeof number === "string" && number.trim() !== "" ? number.trim() : key;

/** An exact amount: "₹4,20,000", with paise only when there are some unless `paise` keeps them. */
export const avalonMoneyText = (money: AvalonMoney, paise = false) =>
  formatAvalonMoney(money.minor, money.currency, { cents: paise ? "always" : "some", minus: "−" });

/** One line per currency. Currencies are never added together. */
export const avalonTotalsLines = (
  totals: AvalonMoneyTotals,
  paise = false,
): ReadonlyArray<string> => totals.map((money) => avalonMoneyText(money, paise));

export const AVALON_MONEY_NOTHING = "Nothing";

const readableCategory = (category: string) => {
  const [first] = category;
  return first === undefined ? "" : first.toUpperCase() + category.slice(first.length);
};

/** A category as its list labels it, else its key with an initial capital. */
export const avalonCategoryLabel = (
  category: string,
  def?: Pick<AvalonListDefinition, "categoryLabels"> | null,
) => def?.categoryLabels?.[category] ?? readableCategory(category);

/** "Today" reads as "today" after a label; a date keeps its capitals. */
export const afterLabel = (when: string) =>
  /^(Today|Tomorrow|Yesterday)/.test(when) ? when.charAt(0).toLowerCase() + when.slice(1) : when;

/** Totals in a sentence: "₹4,20,000 and $13", or "Nothing". */
export const avalonTotalsText = (totals: AvalonMoneyTotals, nothing = AVALON_MONEY_NOTHING) =>
  totals.length === 0 ? nothing : avalonTotalsLines(totals).join(" and ");

/**
 * An amount with the currency it names ("$120.50", "EUR 40", "₹4,200", "4.2 lakh"), else in
 * `fallback`. Null when it isn't an amount, is zero, or names two currencies.
 */
export function avalonParseMoney(text: string, fallback: string): AvalonMoney | null {
  const read = parseAvalonMoney(text, fallback);
  return "money" in read && read.money.minor > 0 ? read.money : null;
}

/** An amount typed in `currency`, in minor units; null when it isn't one, is zero or names another. */
const avalonParseAmount = (text: string, currency: string): AvalonMoney | null => {
  const money = avalonParseMoney(text, currency);
  return money === null || money.currency !== currency ? null : money;
};

// Periods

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
const pad = (value: number) => String(value).padStart(2, "0");

/** "November 2026" for `2026-11`. */
export function avalonMonthLabel(month: string, short = false): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return `${short ? name.slice(0, 3) : name} ${month.slice(0, 4)}`;
}

/** "FY 2026–27" for `FY2026-27`, "FY 2026" for `FY2026`. */
export const avalonFinancialYearLabel = (year: string) =>
  year.length > 6 ? `FY ${year.slice(2, 6)}–${year.slice(7)}` : `FY ${year.slice(2, 6)}`;
/** "April to March": the months a financial year starting in `startMonth` runs. */
export const avalonFinancialYearMonths = (startMonth: number) =>
  `${MONTHS[startMonth - 1]} to ${MONTHS[(startMonth + 10) % 12]}`;

export interface AvalonPeriod {
  readonly from: string;
  readonly to: string;
}

/** A month's first and last day. */
export function avalonMonthPeriod(month: string): AvalonPeriod {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}

/**
 * A financial year's days. `FY2026` is the calendar year; one across two years starts in
 * `startMonth`, April where the host didn't say, as hosts before company years were set.
 */
export function avalonFinancialYearPeriod(year: string, startMonth?: number): AvalonPeriod {
  const start = Number(year.slice(2, 6));
  const first = year.length > 6 ? (startMonth ?? 4) : 1;
  if (first === 1) return { from: `${start}-01-01`, to: `${start}-12-31` };
  const end = avalonMonthPeriod(`${start + 1}-${pad(first - 1)}`);
  return { from: `${start}-${pad(first)}-01`, to: end.to };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const dayMonthFormat = avalonWhenFormat("date");
const dayMonthYearFormat = avalonWhenFormat("dateYear");
const localDay = (day: string) => {
  const found = DAY.exec(day);
  return found === null ? null : new Date(Number(found[1]), Number(found[2]) - 1, Number(found[3]));
};

/** A period in words: a whole month or financial year by name, anything else by its days. */
export function avalonPeriodLabel(period: AvalonPeriod): string {
  const month = period.from.slice(0, 7);
  const whole = avalonMonthPeriod(month);
  if (whole.from === period.from && whole.to === period.to) return avalonMonthLabel(month);
  const start = Number(period.from.slice(0, 4));
  const first = Number(period.from.slice(5, 7));
  const year = `FY${start}-${String(start + 1).slice(2)}`;
  if (first > 1 && period.from.endsWith("-01")) {
    const fy = avalonFinancialYearPeriod(year, first);
    if (fy.from === period.from && fy.to === period.to) return avalonFinancialYearLabel(year);
  }
  const from = localDay(period.from);
  const to = localDay(period.to);
  return from === null || to === null
    ? `${period.from} to ${period.to}`
    : `${dayMonthFormat.format(from)} to ${dayMonthYearFormat.format(to)}`;
}

// Definitions

/** What a list calls a state, or the plain word when it never renamed it. */
export const avalonListStateLabel = (
  def: (Pick<AvalonListDefinition, "stateLabels"> & { readonly list?: string }) | null,
  state: AvalonRecordState,
) =>
  def?.stateLabels[state] ??
  (def?.list === "work" ? AVALON_TASK_STATE_WORDS : AVALON_RECORD_STATE_WORDS)[state];

export const AVALON_SUGGESTED = msg("Suggested");
/**
 * An entry nobody with the right has kept or dropped, whatever its state or amount: it waits on
 * Keep. The host counts it in no figure.
 */
export const avalonSuggestion = (record: Pick<AvalonRecord, "confirmed" | "state">) =>
  !record.confirmed && record.state !== "dropped";
/** Lists whose every entry is money: a suggestion there is owed, due or overdue nowhere. */
const AVALON_MONEY_LISTS: ReadonlySet<string> = new Set([
  "quotes",
  "invoices",
  "expenses",
  "receipts",
  "subscriptions",
]);
export const AVALON_SUGGESTION_NOTE = "Not in any Money figure until you keep it.";
/** A draft invoice kept is still a draft: owed nowhere until it is issued. */
const AVALON_SUGGESTED_DRAFT_NOTE =
  "Not in any Money figure until you keep it, and not owed until it's issued.";
/**
 * On a suggestion's own page: the note when Money would count it once kept, and whether Not
 * needed works there, which drops it: a list with no Dropped state offers only Keep.
 */
export const avalonSuggestionKeep = (
  record: Pick<AvalonRecord, "list" | "amount"> & Partial<Pick<AvalonRecord, "state">>,
  def: Pick<AvalonListDefinition, "states"> | null,
) => ({
  note:
    record.list === "invoices" && record.state === "open"
      ? AVALON_SUGGESTED_DRAFT_NOTE
      : AVALON_MONEY_LISTS.has(record.list ?? "work") || record.amount !== undefined
        ? AVALON_SUGGESTION_NOTE
        : null,
  declines: def === null ? (record.list ?? "work") === "work" : def.states.includes("dropped"),
});
/** Lists whose Waiting is issued or sent, which nobody made a suggestion. */
const AVALON_ISSUED_LISTS: ReadonlySet<string> = new Set(["quotes", "invoices"]);
/**
 * A state's words for a person, a suggestion's first saying so: "Suggested · Paid", and only
 * "Suggested" where its state would read issued or sent.
 */
export const avalonSuggestionText = (
  record: Pick<AvalonRecord, "confirmed" | "state" | "list">,
  label: string,
  resolve: M = mSource,
) =>
  !avalonSuggestion(record)
    ? label
    : record.state === "waiting" && AVALON_ISSUED_LISTS.has(record.list ?? "work")
      ? resolve(AVALON_SUGGESTED)
      : `${resolve(AVALON_SUGGESTED)} · ${label}`;
const AVALON_DAY = AVALON_LIST_DAY;
/** The day's label, or the plain one on a suggestion or draft where it names a state, as Issued does. */
const avalonDayLabel = (
  def: Pick<AvalonListDefinition, "dateLabel" | "states" | "stateLabels">,
  notIssued: boolean,
) =>
  notIssued && def.states.some((state) => avalonListStateLabel(def, state) === def.dateLabel)
    ? mSource(AVALON_DAY)
    : def.dateLabel;
const avalonDayLabelText = (
  def: Pick<AvalonListDefinition, "list" | "dateLabel" | "states" | "stateLabels">,
  notIssued: boolean,
  resolve: M,
) => {
  const said = avalonDayLabel(def, notIssued);
  return said === undefined ? undefined : avalonListDateText(def, said, resolve);
};
/** Not gone out yet: a suggestion or a draft, whose day is no issue day. */
const avalonNotIssued = (item: Pick<AvalonRecord, "confirmed" | "state">) =>
  avalonSuggestion(item) || item.state === "open";
/** Late as a figure would read it: never for a suggestion in a money list. */
const avalonLateShown = (record: Pick<AvalonRecord, "late" | "confirmed" | "list">) =>
  record.late && (record.confirmed || !AVALON_MONEY_LISTS.has(record.list ?? "work"));
const avalonSuggestionStateLabel = (
  def: (Pick<AvalonListDefinition, "stateLabels"> & { readonly list?: string }) | null,
  record: Pick<AvalonRecord, "confirmed" | "state" | "list">,
  resolve: M = mSource,
) =>
  avalonSuggestionText(
    record,
    avalonListStateText(def, record.state, avalonListStateLabel(def, record.state), resolve),
    resolve,
  );

/**
 * What Avalon watches on a list shown as a section, read only: its check and the day it reminds on.
 * They are set by asking Avalon (an agent's `list_define`), so the owner level reads where to change them.
 */
export function avalonListWatches(
  def: Pick<AvalonListDefinition, "fields" | "check" | "remindOn" | "dateLabel">,
): ReadonlyArray<string> {
  const label = (key: string) => def.fields.find((field) => field.key === key)?.label ?? key;
  const rule = avalonListCheckWords(def);
  const warns = rule === null ? [] : [`Avalon Flow warns when ${rule}`];
  const remind = def.remindOn;
  const day =
    remind === undefined
      ? null
      : def.fields.some((field) => field.key === remind)
        ? label(remind)
        : remind === "date"
          ? (def.dateLabel ?? "its date")
          : remind;
  return [...warns, ...(day === null ? [] : [`Avalon Flow reminds on ${day}`])];
}

export const AVALON_LIST_WATCHES_CHANGE = "Ask Avalon Flow to change this.";

/** What the owner level reads beside a section list's own reminder day and check. */
export const AVALON_LIST_WATCH = {
  remindOn: "Remind on",
  notSet: "Not set",
  due: "Due date",
  ownDate: "Its date",
  warnWhen: "Warn when",
  change: "Change",
  stop: "Stop warning",
  field: "Number",
  side: "Is",
  below: "below",
  above: "above",
  compare: "Compared with",
  aNumber: "A number",
  number: "The number",
  needsNumber: "Type the number to compare with, such as 10.",
  save: "Save",
  cancel: "Cancel",
};

/** "On hand is below Reorder point": a list's check in words, or null when it has none. */
export function avalonListCheckWords(
  def: Pick<AvalonListDefinition, "fields" | "check">,
): string | null {
  const check = def.check;
  const other = check === undefined ? undefined : (check.below ?? check.above);
  if (check === undefined || other === undefined) return null;
  const label = (key: string) => def.fields.find((field) => field.key === key)?.label ?? key;
  return `${label(check.field)} is ${check.below === undefined ? AVALON_LIST_WATCH.above : AVALON_LIST_WATCH.below} ${
    typeof other === "number" ? String(other) : label(other)
  }`;
}

const liveFields = (def: Pick<AvalonListDefinition, "fields">, type: AvalonListField["type"]) =>
  def.fields.filter((field) => field.type === type && field.retired !== true);

/**
 * The days a section list can remind on, as the owner level picks them, and which one it is now.
 * The due day sends null: the host always watches it, so it is what nothing stored means.
 */
export function avalonListRemindChoices(
  def: Pick<AvalonListDefinition, "fields" | "remindOn" | "dueLabel" | "dateLabel">,
) {
  const choices: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly remindOn: string | null;
  }> = [
    { id: "due", label: def.dueLabel ?? AVALON_LIST_WATCH.due, remindOn: null },
    { id: "own", label: def.dateLabel ?? AVALON_LIST_WATCH.ownDate, remindOn: "date" },
    ...liveFields(def, "date").map((field) => ({
      id: `field:${field.key}`,
      label: field.label,
      remindOn: field.key,
    })),
  ];
  const current =
    def.remindOn === undefined
      ? "due"
      : (choices.find((one) => one.id !== "own" && one.remindOn === def.remindOn)?.id ??
        (def.remindOn === "date" ? "own" : "due"));
  return { choices, current };
}

/** A check being changed: which number, below or above, and another number field ("") or a number. */
export interface AvalonListCheckDraft {
  readonly field: string;
  readonly side: "below" | "above";
  readonly other: string;
  readonly number: string;
}

/** The number fields a check can compare. */
export const avalonListCheckFields = (def: Pick<AvalonListDefinition, "fields">) =>
  liveFields(def, "number").map((field) => ({ key: field.key, label: field.label }));

/** The check as it is, to change, or the first number field below a number when there is none. */
export function avalonListCheckDraftOf(
  def: Pick<AvalonListDefinition, "fields" | "check">,
): AvalonListCheckDraft {
  const check = def.check;
  const other = check === undefined ? undefined : (check.below ?? check.above);
  if (check === undefined || other === undefined)
    return {
      field: avalonListCheckFields(def)[0]?.key ?? "",
      side: "below",
      other: "",
      number: "",
    };
  return {
    field: check.field,
    side: check.below === undefined ? "above" : "below",
    other: typeof other === "number" ? "" : other,
    number: typeof other === "number" ? String(other) : "",
  };
}

/** What a draft sends as the list's check; the host refuses a field that isn't a number. */
export function avalonListCheckInput(
  draft: AvalonListCheckDraft,
):
  | { readonly ok: true; readonly check: AvalonListCheck }
  | { readonly ok: false; readonly problem: string } {
  const text = draft.number.trim();
  const value = text === "" ? Number.NaN : Number(text.replaceAll(",", ""));
  const other = draft.other !== "" ? draft.other : Number.isFinite(value) ? value : null;
  if (other === null) return { ok: false, problem: AVALON_LIST_WATCH.needsNumber };
  return {
    ok: true,
    check:
      draft.side === "below"
        ? { field: draft.field, below: other }
        : { field: draft.field, above: other },
  };
}

/**
 * Whether the owner level sets this list's reminder day and check on its page: a list of the
 * company's own that is a section, as the host requires. Elsewhere they read the lines only.
 */
export const avalonListWatchesEditable = (
  def: Pick<AvalonListDefinition, "list" | "builtIn">,
  shell: AvalonShell | null | undefined,
  canEdit: boolean,
) =>
  canEdit &&
  !def.builtIn &&
  (shell?.sections.some((one) => one.id === `list:${def.list}`) ?? false);

export interface AvalonListIndexRow {
  readonly list: AvalonListId;
  readonly name: string;
  /** "12 open", "Nothing open", or what it is when put away. */
  readonly line: string;
  readonly archived: boolean;
  readonly amount: boolean;
}

/**
 * The lists people defined, by name; Work and the clients directory have screens of their own.
 * `first`: lists shown as sections, which lead in that order (the phone's way in to those it
 * has no dock place for).
 */
export function avalonListsIndex(
  lists: ReadonlyArray<AvalonListDefinition>,
  first: ReadonlyArray<string> = [],
): {
  readonly active: ReadonlyArray<AvalonListIndexRow>;
  readonly archived: ReadonlyArray<AvalonListIndexRow>;
} {
  const rank = (list: string) => {
    const at = first.indexOf(list);
    return at < 0 ? first.length : at;
  };
  const rows = lists
    .filter((def) => !def.builtIn)
    .sort((a, b) => rank(a.list) - rank(b.list) || a.name.localeCompare(b.name))
    .map((def) => ({
      list: def.list,
      name: def.name,
      line:
        def.archivedAt !== null
          ? AVALON_LISTS.archived
          : def.open === 0
            ? "Nothing open"
            : `${def.open} open`,
      archived: def.archivedAt !== null,
      amount: def.amount,
    }));
  return {
    active: rows.filter((row) => !row.archived),
    archived: rows.filter((row) => row.archived),
  };
}

// Filters

/** `notClosed`: every entry not yet closed; a state alone, `open` included, is just that state. */
export type AvalonListShow = "all" | "notClosed" | AvalonRecordState;

export interface AvalonListFilter {
  readonly text: string;
  readonly show: AvalonListShow;
  /** Past due and not closed. */
  readonly late: boolean;
  readonly category: string | null;
  /** Only entries with no category; `category` is null with it. */
  readonly noCategory: boolean;
  /** Only entries with no client; `party` is null with it. */
  readonly noParty: boolean;
  /** The entry's own date, first and last day. */
  readonly period: AvalonPeriod | null;
  /** A payment came in between these days. */
  readonly paid: AvalonPeriod | null;
  /** Money left the company's accounts between these days, as Money's spent counts it. */
  readonly spent: AvalonPeriod | null;
  readonly party: AvalonWorkRef | null;
  readonly project: AvalonWorkRef | null;
  /** `true`: only what Money's figures count, as a figure opens it; `false`: only suggestions. */
  readonly kept: boolean | null;
  readonly groupBy: AvalonListGroupBy;
}

export const AVALON_LIST_DEFAULT_FILTER: AvalonListFilter = {
  text: "",
  show: "all",
  late: false,
  category: null,
  noCategory: false,
  noParty: false,
  period: null,
  paid: null,
  spent: null,
  party: null,
  project: null,
  kept: null,
  groupBy: "none",
};

const samePeriod = (a: AvalonPeriod | null, b: AvalonPeriod | null) =>
  a?.from === b?.from && a?.to === b?.to;

/** Whether two filters ask the host for the same rows. */
export const avalonListSameFilter = (a: AvalonListFilter, b: AvalonListFilter) =>
  a.text.trim() === b.text.trim() &&
  a.show === b.show &&
  a.late === b.late &&
  a.category === b.category &&
  a.noCategory === b.noCategory &&
  a.noParty === b.noParty &&
  samePeriod(a.period, b.period) &&
  samePeriod(a.paid, b.paid) &&
  samePeriod(a.spent, b.spent) &&
  a.party?.key === b.party?.key &&
  a.project?.key === b.project?.key &&
  a.kept === b.kept &&
  a.groupBy === b.groupBy;

export function avalonListQuery(
  orgId: AvalonOrgId,
  list: AvalonListId,
  filter: AvalonListFilter,
): AvalonWorkListInput {
  const text = filter.text.trim();
  return {
    orgId,
    list,
    ...(filter.show === "all"
      ? {}
      : filter.show === "notClosed"
        ? { open: true }
        : { states: [filter.show] }),
    ...(filter.late ? { late: true } : {}),
    ...(filter.noCategory
      ? { listCategory: null }
      : filter.category === null
        ? {}
        : { listCategory: filter.category as NonNullable<AvalonWorkListInput["listCategory"]> }),
    ...(filter.period === null ? {} : { dateFrom: filter.period.from, dateTo: filter.period.to }),
    ...(filter.paid === null ? {} : { paidFrom: filter.paid.from, paidTo: filter.paid.to }),
    ...(filter.spent === null ? {} : { spentFrom: filter.spent.from, spentTo: filter.spent.to }),
    ...(filter.noParty
      ? { party: null }
      : filter.party === null
        ? {}
        : { party: filter.party.key }),
    ...(filter.project === null ? {} : { project: filter.project.key }),
    ...(filter.kept === null ? {} : { kept: filter.kept }),
    ...(text === "" ? {} : { text }),
    totalsBy: filter.groupBy,
  };
}

export interface AvalonListChip {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly filter: AvalonListFilter;
}

/** Every status the list uses, and what is overdue when its entries fall due. */
export function avalonListChips(
  def: AvalonListDefinition,
  filter: AvalonListFilter,
  resolve: M = mSource,
): ReadonlyArray<AvalonListChip> {
  const plain = !filter.late;
  return [
    {
      id: "all",
      label: resolve(AVALON_LISTS.all),
      selected: plain && (filter.show === "all" || filter.show === "notClosed"),
      filter: { ...filter, show: "all", late: false },
    },
    ...def.states.map((state) => ({
      id: state,
      label: avalonListStateText(def, state, avalonListStateLabel(def, state), resolve),
      selected: plain && filter.show === state,
      filter: { ...filter, show: state, late: false },
    })),
    ...(def.dueLabel === undefined
      ? []
      : [
          {
            id: "late",
            label: resolve(AVALON_LISTS.late),
            selected: filter.late,
            filter: { ...filter, show: "all" as const, late: true },
          },
        ]),
  ];
}

export interface AvalonListNarrowing {
  readonly id: string;
  readonly label: string;
  /** The filter without it. */
  readonly cleared: AvalonListFilter;
}

/** What the list is narrowed to beyond its status, each with its way back. */
export function avalonListNarrowings(
  filter: AvalonListFilter,
  def?: AvalonListDefinition | null,
): ReadonlyArray<AvalonListNarrowing> {
  return [
    ...(filter.noCategory
      ? [
          {
            id: "category",
            label: AVALON_LISTS.noCategory,
            cleared: { ...filter, noCategory: false },
          },
        ]
      : filter.category === null
        ? []
        : [
            {
              id: "category",
              label: avalonCategoryLabel(filter.category, def),
              cleared: { ...filter, category: null },
            },
          ]),
    ...(filter.period === null
      ? []
      : [
          {
            id: "period",
            label: avalonPeriodLabel(filter.period),
            cleared: { ...filter, period: null },
          },
        ]),
    ...(filter.paid === null
      ? []
      : [
          {
            id: "paid",
            label: `Paid in ${avalonPeriodLabel(filter.paid)}`,
            cleared: { ...filter, paid: null },
          },
        ]),
    ...(filter.spent === null
      ? []
      : [
          {
            id: "spent",
            label: `Spent in ${avalonPeriodLabel(filter.spent)}`,
            cleared: { ...filter, spent: null },
          },
        ]),
    ...(filter.noParty
      ? [{ id: "party", label: AVALON_LISTS.noClient, cleared: { ...filter, noParty: false } }]
      : filter.party === null
        ? []
        : [{ id: "party", label: filter.party.title, cleared: { ...filter, party: null } }]),
    ...(filter.project === null
      ? []
      : [{ id: "project", label: filter.project.title, cleared: { ...filter, project: null } }]),
    ...(filter.kept === null
      ? []
      : [
          {
            id: "kept",
            label: filter.kept ? AVALON_LISTS.kept : AVALON_SUGGESTED,
            cleared: { ...filter, kept: null },
          },
        ]),
  ];
}

/** Everything a list is narrowed to, as the one chip its Filter shows; null on the whole list. */
export function avalonListFilterLabel(
  def: AvalonListDefinition,
  filter: AvalonListFilter,
): string | null {
  const state = avalonListChips(def, filter).find((chip) => chip.selected && chip.id !== "all");
  const parts = [
    ...(state === undefined ? [] : [state.label]),
    ...avalonListNarrowings(filter, def).map((narrowing) => narrowing.label),
  ];
  return parts.length === 0 ? null : parts.join(" · ");
}

/** The whole list again, keeping what is typed in search and how the totals split. */
export const avalonListFilterCleared = (filter: AvalonListFilter): AvalonListFilter => ({
  ...AVALON_LIST_DEFAULT_FILTER,
  text: filter.text,
  groupBy: filter.groupBy,
});

/** Which ways this list's totals can split: only by what it has. */
export const avalonListGroupings = (
  def: AvalonListDefinition,
): ReadonlyArray<AvalonListGroupBy> => [
  "none",
  ...(def.categories.length > 0 ? (["category"] as const) : []),
  ...(def.dateLabel !== undefined || def.dueLabel !== undefined
    ? (["month", "financialYear"] as const)
    : []),
];

/** Active grouping chip label, or null when ungrouped. */
export const avalonListGroupedChip = (groupBy: AvalonListGroupBy): string | null =>
  groupBy === "none" ? null : `Grouped by ${AVALON_LISTS.group[groupBy].toLowerCase()}`;

/** One figure over a list: "Still owed" with a line per currency. */
export interface AvalonListFigure {
  readonly id: "total" | "owed" | "received" | "sent" | "accepted" | "moneyIn" | "moneyOut" | "net";
  /** Null for the only figure of a list that isn't paid over time: it needs no name. */
  readonly label: string | null;
  readonly lines: ReadonlyArray<string>;
}

type Sums = Pick<
  AvalonListTotals,
  "total" | "owed" | "received" | "sent" | "accepted" | "moneyIn" | "moneyOut" | "net"
>;

/**
 * The figures a filter's sums make, the one the filter is about first: what was received in a
 * paid window, else what is still owed where entries are paid over time, then what was billed.
 */
function figuresOf(def: AvalonListDefinition, sums: Sums): ReadonlyArray<AvalonListFigure> {
  if (!def.amount) return [];
  const some = (totals: AvalonMoneyTotals) =>
    totals.length === 0 ? [AVALON_MONEY_NOTHING] : avalonTotalsLines(totals);
  const billed = { id: "total" as const, label: AVALON_LISTS.billed, lines: some(sums.total) };
  // Bank rows: money in and out apart, then the net, never one sum across both.
  if (sums.net !== undefined)
    return [
      { id: "moneyIn", label: AVALON_LISTS.moneyIn, lines: some(sums.moneyIn ?? []) },
      { id: "moneyOut", label: AVALON_LISTS.moneyOut, lines: some(sums.moneyOut ?? []) },
      { id: "net", label: AVALON_LISTS.net, lines: some(sums.net) },
    ];
  // Quotes add up only what is out and what was won; a draft is not money yet.
  if (sums.sent !== undefined || sums.accepted !== undefined)
    return [
      { id: "sent", label: AVALON_LISTS.sentWaiting, lines: some(sums.sent ?? []) },
      { id: "accepted", label: AVALON_LISTS.accepted, lines: some(sums.accepted ?? []) },
    ];
  if (sums.received !== undefined)
    return [
      {
        id: "received",
        label: def.list === "invoices" ? AVALON_LISTS.received : AVALON_LISTS.paidOut,
        lines: some(sums.received),
      },
      billed,
    ];
  if (sums.owed !== undefined)
    return [{ id: "owed", label: AVALON_LISTS.owed, lines: some(sums.owed) }, billed];
  return [{ id: "total", label: null, lines: avalonTotalsLines(sums.total) }];
}

export interface AvalonListGroupView {
  readonly key: string;
  readonly label: string;
  /** "14 entries". */
  readonly count: string;
  /** The group's leading figure, one line per currency; empty in a list without amounts. */
  readonly totals: ReadonlyArray<string>;
  /** "₹1,00,000 billed", under a leading figure that is something else. */
  readonly billed: string | null;
  /** The list narrowed to this group; null for a group that can't be asked for on its own. */
  readonly narrowed: AvalonListFilter | null;
  readonly selected: boolean;
}

const countText = (count: number) => (count === 1 ? "1 entry" : `${count} entries`);

export interface AvalonListHeaderView {
  /** What the filter's entries add up to, the leading figure first; empty without amounts. */
  readonly figures: ReadonlyArray<AvalonListFigure>;
  /** The full amounts, one line per currency; empty without amounts, and for quotes. */
  readonly totals: ReadonlyArray<string>;
  /** One line under a few entries shown elsewhere: "₹40,000 in all", or a quotes' two sums. */
  readonly summary: string | null;
  readonly count: string | null;
  readonly groups: ReadonlyArray<AvalonListGroupView>;
}

/** The figures over a list: exact sums of every match, and the same split by group. */
export function avalonListHeader(
  def: AvalonListDefinition,
  filter: AvalonListFilter,
  totals: AvalonListTotals | null,
  total: number | null,
  /** The month the company's year starts in, which a financial-year group runs from. */
  yearStartMonth?: number,
): AvalonListHeaderView {
  const groups = (totals?.groups ?? []).map((group): AvalonListGroupView => {
    const figures = figuresOf(def, group);
    const flows = figures[0]?.id === "moneyIn";
    const ways = [
      ...((group.moneyIn ?? []).length > 0 ? [`${avalonTotalsText(group.moneyIn ?? [])} in`] : []),
      ...((group.moneyOut ?? []).length > 0
        ? [`${avalonTotalsText(group.moneyOut ?? [])} out`]
        : []),
    ];
    const base = {
      count: countText(group.count),
      totals: (flows ? figures[2] : figures[0])?.lines ?? [],
      billed: flows
        ? ways.length === 0
          ? null
          : ways.join(" · ")
        : figures.length > 1 && group.total.length > 0
          ? `${avalonTotalsText(group.total)} ${AVALON_LISTS.billed.toLowerCase()}`
          : null,
    };
    if (filter.groupBy === "category") {
      const selected =
        group.group === null
          ? filter.noCategory
          : !filter.noCategory && filter.category === group.group;
      return {
        ...base,
        key: group.group ?? "",
        label:
          group.group === null ? AVALON_LISTS.noCategory : avalonCategoryLabel(group.group, def),
        narrowed:
          group.group === null
            ? { ...filter, category: null, noCategory: !selected }
            : { ...filter, noCategory: false, category: selected ? null : group.group },
        selected,
      };
    }
    const period =
      group.group === null
        ? null
        : filter.groupBy === "month"
          ? avalonMonthPeriod(group.group)
          : avalonFinancialYearPeriod(group.group, yearStartMonth);
    const selected = period !== null && samePeriod(filter.period, period);
    return {
      ...base,
      key: group.group ?? "",
      label:
        group.group === null
          ? AVALON_LISTS.entry.noDate
          : filter.groupBy === "month"
            ? avalonMonthLabel(group.group)
            : avalonFinancialYearLabel(group.group),
      narrowed: period === null ? null : { ...filter, period: selected ? null : period },
      selected,
    };
  });
  const figures = totals === null ? [] : figuresOf(def, totals);
  const apart = figures[0]?.id === "sent" || figures[0]?.id === "moneyIn";
  const full = def.amount && totals !== null && !apart ? avalonTotalsLines(totals.total) : [];
  return {
    figures,
    totals: full,
    summary: apart
      ? figures.map((figure) => `${figure.label}: ${figure.lines.join(" and ")}`).join(" · ")
      : full.length === 0 || (total ?? 0) < 2
        ? null
        : `${full.join(" and ")} in all`,
    count: total === null ? null : countText(total),
    // Periods read newest first; the host sends them oldest first.
    groups: filter.groupBy === "category" ? groups : [...groups].reverse(),
  };
}

/** "Showing 50 of 132", once there is more than one page. */
export const avalonListFooter = (shown: number, total: number | null, more: boolean) =>
  !more ? null : total === null ? `Showing the first ${shown}` : `Showing ${shown} of ${total}`;

export function avalonListNothing(
  def: AvalonListDefinition,
  filter: AvalonListFilter,
  emptyDetail?: string,
): { readonly title: string; readonly detail: string } {
  const narrowed =
    filter.text.trim() !== "" ||
    filter.show !== "all" ||
    filter.late ||
    avalonListNarrowings(filter).length > 0;
  return narrowed
    ? { title: "Nothing matches", detail: "Try another status, or clear what it is narrowed to." }
    : {
        title: `Nothing in ${def.name} yet`,
        detail: emptyDetail ?? "Tell an agent what to add, in a message or with a photo or file.",
      };
}

// Values

export interface AvalonListContext {
  readonly names: AvalonWorkNames;
  /** Clients and projects by record id, which is how a link field stores one. */
  readonly refs: ReadonlyMap<string, AvalonWorkRef>;
  readonly now: Date;
  /** The month the company's year starts in; absent from an older host, whose years start in April. */
  readonly yearStartMonth?: number;
}

const isMoney = (value: AvalonFieldValue): value is AvalonMoney =>
  typeof value === "object" && !Array.isArray(value) && "currency" in value;
const isList = (value: AvalonFieldValue): value is ReadonlyArray<string> => Array.isArray(value);

const principalOf = (value: string): AvalonWorkPrincipal | null => {
  const at = value.indexOf(":");
  const id = value.slice(at + 1);
  if (at < 0 || id === "") return null;
  // The host stores a person field as `person:<id>` or `agent:<id>`.
  return value.startsWith("agent:")
    ? ({ _tag: "agent", agentId: id } as AvalonWorkPrincipal)
    : value.startsWith("person:")
      ? ({ _tag: "person", personId: id } as AvalonWorkPrincipal)
      : null;
};

const dayText = (day: string, now: Date, zone: string | null) =>
  DAY.test(day) ? avalonWorkDueLabel(day, now, zone) : day;

// A link to another list is read as its text; number and yes or no arrive typed (`AVALON_LIST_ACCEPT`).
const shownFieldType = ({ type, link }: Pick<AvalonListField, "type" | "link">) =>
  type === "link" && link === "list" ? "text" : type;

/** What `avalon.work.lists` sends this build beyond the first clients' shape. */
export { AVALON_LIST_ACCEPT } from "./avalonListAccept.ts";

/** A yes or no field's two answers, as stored and as read. */
export const AVALON_YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
] as const;

const yesNoText = (value: string) =>
  AVALON_YES_NO.find((one) => one.value === value.trim().toLowerCase())?.label ?? value;

/** A field's value as its type reads: a name, a day, an amount, how many files. */
export function avalonFieldText(
  field: Pick<AvalonListField, "type" | "link">,
  value: AvalonFieldValue | undefined,
  context: AvalonListContext,
): string | null {
  if (value === undefined) return null;
  if (isMoney(value)) return avalonMoneyText(value, true);
  if (isList(value)) {
    if (value.length === 0) return null;
    return field.type === "file"
      ? value.length === 1
        ? "1 file"
        : `${value.length} files`
      : value.join(", ");
  }
  if (value.trim() === "") return null;
  switch (shownFieldType(field)) {
    case "yesno":
      return yesNoText(value);
    case "date":
      return dayText(value, context.now, context.names.zone);
    case "person": {
      const who = principalOf(value);
      return who === null ? value : avalonWorkName(who, context.names);
    }
    case "link":
      return context.refs.get(value)?.title ?? null;
    default:
      return value;
  }
}

const whenText = (
  at: string | null | undefined,
  allDay: boolean,
  names: AvalonWorkNames,
  now: Date,
): string | null => {
  if (at === null || at === undefined) return null;
  const text = avalonWorkDueText({ dueAt: at, dueAllDay: allDay }, names, now);
  return text === null ? null : text.charAt(0).toUpperCase() + text.slice(1);
};

// Rows

export interface AvalonListColumn {
  readonly id: string;
  readonly label: string;
  /** Amounts line up on the right. */
  readonly numeric: boolean;
}

export interface AvalonListRowView {
  readonly key: AvalonRecordKey;
  readonly title: string;
  readonly state: AvalonRecordState;
  readonly stateLabel: string;
  readonly closed: boolean;
  readonly late: boolean;
  /** An agent picked it up on its own and nobody has kept it. */
  readonly suggested: boolean;
  /** "₹1,00,000.00"; null without one. */
  readonly amount: string | null;
  /** "₹60,000.00 still owed" on a part-paid entry. */
  readonly owed: string | null;
  /** How an open payable entry can be marked paid in one tap, or null when not 1-tap payable. */
  readonly payable: AvalonRowPayable | null;
  /** "EXP-3 · Travel · 4 Nov · Acme". */
  readonly line: string;
  readonly accessibilityLabel: string;
  /** What each column of the table shows, by column id; absent is empty. */
  readonly cells: Readonly<Record<string, string>>;
}

/** The table's columns: what the definition has, in the order a person reads an entry. */
/** A list's Client filter, as its Client column: where an entry has a client, or one is picked. */
export const avalonListOffersClients = (
  records: ReadonlyArray<Pick<AvalonRecord, "party">>,
  filter: Pick<AvalonListFilter, "party" | "noParty">,
) =>
  filter.party !== null || filter.noParty || records.some((record) => record.party !== undefined);

/** Internal receipt ties written by Avalon (`invoice` key and `payment` id); never shown to people. */
const AVALON_RECEIPT_INTERNAL_FIELDS: ReadonlySet<string> = new Set(["invoice", "payment"]);
const avalonInternalField = (list: string | undefined, key: string) =>
  (list === "receipts" && AVALON_RECEIPT_INTERNAL_FIELDS.has(key)) ||
  avalonBuiltInInternalField(list, key);
const avalonFieldLabel = (
  list: string | undefined,
  field: Pick<AvalonListField, "key" | "label">,
) =>
  list === "receipts" && field.key === "reference" && field.label === "Reference"
    ? "Payment reference"
    : avalonBuiltInFieldLabel(list, field);

export function avalonListColumns(
  def: AvalonListDefinition,
  records: ReadonlyArray<AvalonRecord>,
  resolve: M = mSource,
): ReadonlyArray<AvalonListColumn> {
  const text = (id: string, label: string): AvalonListColumn => ({ id, label, numeric: false });
  return [
    text("title", avalonListTitleColumnText(avalonListTitleLabel(def), def.list, resolve)),
    text("state", resolve(AVALON_LISTS.entry.status)),
    ...(def.categories.length > 0 ? [text("category", resolve(AVALON_LISTS.entry.category))] : []),
    ...(def.dateLabel === undefined
      ? []
      : [
          text(
            "date",
            avalonListDateText(
              def,
              avalonDayLabel(def, records.some(avalonNotIssued)) ?? def.dateLabel,
              resolve,
            ),
          ),
        ]),
    ...(def.dueLabel === undefined
      ? []
      : [text("due", avalonListDueText(def, def.dueLabel, resolve))]),
    ...(records.some((record) => record.party !== undefined)
      ? [text("party", resolve(AVALON_LISTS.entry.client))]
      : []),
    ...def.fields
      .filter((field) => field.retired !== true && !avalonInternalField(def.list, field.key))
      .map((field) => ({
        id: `field:${field.key}`,
        label: avalonListFieldColumnText(
          avalonFieldLabel(def.list, field),
          def.list,
          field.key,
          resolve,
        ),
        numeric: field.type === "money" || field.type === "number",
      })),
    ...(def.amount
      ? [{ id: "amount", label: resolve(AVALON_LISTS.entry.amount), numeric: true }]
      : []),
    ...(records.some((record) => avalonOwedBalance(record) !== null)
      ? [{ id: "owed", label: resolve(AVALON_LISTS.entry.left), numeric: true }]
      : []),
  ];
}

export interface AvalonRowPayable {
  readonly kind: "state";
  readonly rev: number;
  readonly from: AvalonRecordState;
}

/** Only a revision-checked state change is safe inline. A stale balance could record a
 * partial payment while reporting full settlement, so use Record payment for those rows. */
export function avalonRowPayable(
  record: Pick<AvalonRecord, "state" | "confirmed" | "list" | "balance" | "rev" | "can">,
  def: Pick<AvalonListDefinition, "list" | "states"> | null,
): AvalonRowPayable | null {
  if (record.list !== "expenses" || record.balance !== undefined) return null;
  if (avalonWorkClosed(record.state) || avalonSuggestion(record)) return null;
  if (def !== null && (!def.states.includes("done") || avalonIsBankRegister(def))) return null;
  if (record.can !== undefined && !record.can.states.includes("done")) return null;
  return { kind: "state", rev: record.rev, from: record.state };
}

/** A day phrase, "Due Sun, Nov 8", that wraps as one piece on a narrow row. */
const keepTogether = (text: string) => text.replaceAll(" ", "\u00a0");

export function avalonListRow(
  record: AvalonRecord,
  def: AvalonListDefinition | null,
  context: AvalonListContext,
  /** What the list around the row already says. */
  within?: { readonly party?: AvalonRecordKey | null; readonly list?: boolean },
): AvalonListRowView {
  const { names, now } = context;
  const closed = avalonWorkClosed(record.state);
  const stateLabel = avalonSuggestionStateLabel(def, record);
  const late = avalonLateShown(record);
  const date = whenText(record.dateAt, record.dateAllDay ?? true, names, now);
  const due = whenText(record.dueAt, record.dueAllDay, names, now);
  const amount = record.amount === undefined ? null : avalonMoneyText(record.amount);
  const owedBalance = avalonOwedBalance(record);
  const owed =
    owedBalance !== null &&
    record.amount !== undefined &&
    owedBalance.minor > 0 &&
    owedBalance.minor < record.amount.minor
      ? `${avalonMoneyText(owedBalance)} still owed`
      : null;
  // An invoice or quote with no client bills its typed name, said in the client's place.
  const billed = record.party === undefined ? avalonBillToName(record.fields) : null;
  const party =
    record.party === undefined
      ? billed
      : record.party.key === within?.party
        ? null
        : record.party.title;
  const dueLine = due === null || closed ? null : `${def?.dueLabel ?? "Due"} ${afterLabel(due)}`;
  const parts = [
    avalonRecordName(record.key, record.fields?.number),
    within?.list === false && def !== null ? def.name : null,
    record.listCategory === undefined ? null : avalonCategoryLabel(record.listCategory, def),
    stateLabel,
    date,
    dueLine,
    party,
    record.repeat === undefined ? null : avalonRepeatText(record.repeat).toLowerCase(),
  ].filter((part) => part !== null);
  const cells: Record<string, string> = {
    title: record.title,
    state: stateLabel,
    ...(record.listCategory === undefined
      ? {}
      : { category: avalonCategoryLabel(record.listCategory, def) }),
    ...(date === null ? {} : { date }),
    ...(due === null ? {} : { due }),
    ...(record.party === undefined
      ? billed === null
        ? {}
        : { party: billed }
      : { party: record.party.title }),
    ...(record.amount === undefined ? {} : { amount: avalonMoneyText(record.amount, true) }),
    ...(owedBalance === null ? {} : { owed: avalonMoneyText(owedBalance, true) }),
  };
  for (const field of def?.fields ?? []) {
    if (avalonInternalField(def?.list, field.key)) continue;
    const shown = avalonFieldText(field, record.fields?.[field.key], context);
    if (shown !== null) cells[`field:${field.key}`] = shown;
  }
  return {
    key: record.key,
    title: record.title,
    state: record.state,
    stateLabel,
    closed,
    late,
    suggested: avalonSuggestion(record),
    amount,
    owed,
    payable: avalonRowPayable(record, def),
    line: parts
      .map((part) => (part === date || part === dueLine ? keepTogether(part) : part))
      .join(" · "),
    accessibilityLabel: [
      record.title,
      amount,
      owed,
      ...parts.slice(1),
      late ? (def?.list === "quotes" ? AVALON_LISTS.expired : AVALON_LISTS.late) : null,
    ]
      .filter((part) => part !== null)
      .join(". "),
    cells,
  };
}

// One entry

/** What only a kept entry in a money list may move to: issued or sent, and paid or accepted. */
const MONEY_MOVES: ReadonlySet<AvalonRecordState> = new Set(["waiting", "done"]);

export interface AvalonListFactView {
  readonly id: "category" | "party" | "project" | "owner";
  readonly label: string;
  /** Null when the entry has none. */
  readonly value: string | null;
  /** The client or project it opens. */
  readonly opens: AvalonRecordKey | null;
  /** A category's choices as stored, with how each reads; empty for anything else. */
  readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  /** What it holds now, as the choice it is: a category as stored, a client's or project's key. */
  readonly current: string | null;
}

export interface AvalonListFieldView {
  readonly key: string;
  readonly label: string;
  readonly type: typeof AvalonWritableListFieldType.Type | "number" | "yesno";
  /** Null when the entry has nothing in it. */
  readonly text: string | null;
  /** As stored; null with nothing in it. */
  readonly value: AvalonFieldValue | null;
  /** What a text or amount field starts an edit with. */
  readonly draft: string;
  readonly choices: ReadonlyArray<string>;
  readonly link: "clients" | "projects" | null;
  readonly private: boolean;
  readonly retired: boolean;
  /** A file field's files, to open. */
  readonly files: ReadonlyArray<AvalonFileRef>;
  /** A link field's client or project, to open. */
  readonly opens: { readonly list: "clients" | "projects"; readonly key: AvalonRecordKey } | null;
}

export interface AvalonPaymentView {
  readonly paymentId: string;
  readonly amount: string;
  /** "Thu 5 Nov". */
  readonly when: string;
  readonly note: string | null;
  readonly voided: boolean;
  /** "from the bank statement", "recorded by Rhea"; null from an older host. */
  readonly source: string | null;
}

export interface AvalonListEntryView {
  /** "EXP-31 · Expenses". */
  readonly heading: string;
  readonly state: AvalonRecordState;
  readonly stateLabel: string;
  /** Nobody kept or dropped it yet: it offers Keep and Not needed, whatever its state. */
  readonly suggested: boolean;
  readonly closed: boolean;
  readonly late: boolean;
  readonly amount: string | null;
  /** Null in a list without amounts. `received` is what payments already cover. */
  readonly amountEdit: {
    readonly draft: string;
    readonly currency: string;
    readonly received: AvalonMoney | null;
    /** An expense's amount goes below zero as a refund or credit, as when it was added. */
    readonly belowZero: boolean;
  } | null;
  /** Entries that take payments: what is still owed and what came in. */
  readonly balance: {
    readonly left: AvalonMoney;
    readonly leftText: string;
    /** Whether what is left is owed; an invoice that owes nothing (a Draft) still takes payments. */
    readonly owed: boolean;
    /** "₹60,000.00 still owed", or "… left on this invoice" where it isn't owed. */
    readonly leftCaption: string;
    readonly receivedText: string;
    /** "Received" on money owed to us, "Paid" on money we owe. */
    readonly receivedLabel: string;
    readonly settled: boolean;
  } | null;
  readonly facts: ReadonlyArray<AvalonListFactView>;
  readonly fields: ReadonlyArray<AvalonListFieldView>;
  /**
   * An invoice's or quote's typed bill-to, kept out of `fields`: its name and the details this
   * reader was sent. Null on any other list, and from a host older than it.
   */
  readonly billTo: {
    readonly name: AvalonListFieldView;
    readonly details: ReadonlyArray<AvalonListFieldView>;
    /** It bills that name: there is one and no client. */
    readonly typed: boolean;
    /** Still a draft, so who it bills can change. */
    readonly editable: boolean;
  } | null;
  /** Files no field of the list holds any more. */
  readonly otherFiles: ReadonlyArray<AvalonFileRef>;
  readonly payments: ReadonlyArray<AvalonPaymentView>;
  /** An invoice's payment form also takes the TDS the client deducted. */
  readonly takesTds: boolean;
  /** Every status the list uses, to move the entry to. */
  readonly states: ReadonlyArray<{
    readonly state: AvalonRecordState;
    readonly label: string;
    readonly current: boolean;
  }>;
  /** The one tap that finishes it: "Mark paid". Null once closed, or in a list that never is. */
  readonly finish: {
    readonly label: string;
    /** Finishing is receiving what is left, so the figures stay exact. */
    readonly pays: AvalonMoney | null;
  } | null;
  readonly dueLabel: string | null;
  readonly dateLabel: string | null;
  /** All-day dates as `YYYY-MM-DD`, for a picker; null with none or a timed one. */
  readonly dueDay: string | null;
  readonly dateDay: string | null;
  readonly due: string | null;
  readonly date: string | null;
  readonly repeat: string | null;
}

/** An entry of any list, with every field read by its type. `def` is null until lists are read. */
export function avalonListEntryView(
  item: AvalonRecordDetail,
  def: AvalonListDefinition | null,
  context: AvalonListContext,
  resolve: M = mSource,
): AvalonListEntryView {
  const { names, now } = context;
  const closed = avalonWorkClosed(item.state);
  const filesById = new Map((item.files ?? []).map((file) => [file.attachmentId, file]));
  const held = new Set<string>();
  const allFields = (def?.fields ?? []).flatMap((field): ReadonlyArray<AvalonListFieldView> => {
    if (avalonInternalField(item.list, field.key)) return [];
    const type = shownFieldType(field);
    const value = item.fields?.[field.key];
    const ids = type === "file" && value !== undefined && isList(value) ? value : [];
    const files = ids.flatMap((id) => {
      const file = filesById.get(id);
      if (file !== undefined) held.add(id);
      return file === undefined ? [] : [file];
    });
    const text = avalonFieldText(field, value, context);
    // A field nobody uses any more only shows where an entry still has something in it.
    if (field.retired === true && text === null) return [];
    const target = type === "link" && field.link !== "list" ? (field.link ?? "clients") : null;
    const link = target !== null && typeof value === "string" ? context.refs.get(value) : undefined;
    return [
      {
        key: field.key,
        label: avalonListFieldColumnText(
          avalonFieldLabel(item.list, field),
          item.list ?? "work",
          field.key,
          resolve,
        ),
        type,
        text,
        value: value === undefined || text === null ? null : value,
        draft:
          value === undefined
            ? ""
            : isMoney(value)
              ? avalonMoneyDraft(value, def?.currency ?? value.currency)
              : typeof value === "string"
                ? value
                : "",
        choices: field.choices ?? [],
        link: target,
        private: field.sensitive,
        retired: field.retired === true,
        files,
        opens: link === undefined || target === null ? null : { list: target, key: link.key },
      },
    ];
  });
  const billsByName = item.list === "invoices" || item.list === "quotes";
  const fields = billsByName
    ? allFields.filter((field) => !avalonIsBillToField(field.key))
    : allFields;
  const billToName = billsByName
    ? allFields.find((field) => field.key === AVALON_BILL_TO_NAME)
    : undefined;
  // A bill to pay has no paid day yet: its day is when it is due, as Money's To pay counts it.
  const toPay = item.list === "expenses" && item.state === "open";
  const dueAt = toPay ? (item.dueAt ?? item.dateAt ?? null) : item.dueAt;
  const dueAllDay = toPay && item.dueAt === null ? (item.dateAllDay ?? true) : item.dueAllDay;
  const date = whenText(item.dateAt, item.dateAllDay ?? true, names, now);
  const due = whenText(dueAt, dueAllDay, names, now);
  const categories = [
    ...(def?.categories ?? []),
    ...(item.listCategory === undefined || def?.categories.includes(item.listCategory) === true
      ? []
      : [item.listCategory]),
  ];
  // Every list entry can have a category, a client and a project, so each has its row to set.
  const facts: Array<AvalonListFactView> = [
    ...(categories.length === 0
      ? []
      : [
          {
            id: "category" as const,
            label: resolve(AVALON_LISTS.entry.category),
            value:
              item.listCategory === undefined ? null : avalonCategoryLabel(item.listCategory, def),
            opens: null,
            choices: categories.map((value) => ({ value, label: avalonCategoryLabel(value, def) })),
            current: item.listCategory ?? null,
          },
        ]),
    {
      id: "party",
      label: resolve(AVALON_LISTS.entry.client),
      value: item.party?.title ?? null,
      opens: item.party?.key ?? null,
      choices: [],
      current: item.party?.key ?? null,
    },
    {
      id: "project",
      label: resolve(AVALON_LISTS.entry.project),
      value: item.project?.title ?? null,
      opens: item.project?.key ?? null,
      choices: [],
      current: item.project?.key ?? null,
    },
    {
      id: "owner",
      label: resolve(AVALON_LISTS.entry.owner),
      value: avalonWorkName(item.owner, names),
      opens: null,
      choices: [],
      current: null,
    },
  ];
  const received =
    item.balance === undefined || item.amount === undefined
      ? null
      : { minor: item.amount.minor - item.balance.minor, currency: item.amount.currency };
  const leftOwed = item.list !== "invoices" || avalonRecordOwes(item);
  const doneLabel = avalonListStateLabel(def, "done");
  const suggested = avalonSuggestion(item);
  // A suggestion is paid, issued or sent by nobody until it is kept (the host refuses each).
  const canFinish = !closed && !suggested && (def === null || def.states.includes("done"));
  const moves = suggested && AVALON_MONEY_LISTS.has(item.list ?? "work") ? MONEY_MOVES : null;
  return {
    heading:
      def === null
        ? avalonRecordName(item.key, item.fields?.number)
        : `${avalonRecordName(item.key, item.fields?.number)} · ${def.name}`,
    state: item.state,
    stateLabel: avalonSuggestionStateLabel(def, item, resolve),
    suggested,
    closed,
    late: avalonLateShown(item),
    amount: item.amount === undefined ? null : avalonMoneyText(item.amount, true),
    amountEdit:
      def?.amount === true || item.amount !== undefined
        ? {
            draft:
              item.amount === undefined
                ? ""
                : avalonMoneyDraft(item.amount, def?.currency ?? item.amount.currency),
            currency: item.amount?.currency ?? def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY,
            received: received !== null && received.minor > 0 ? received : null,
            belowZero: item.list === "expenses",
          }
        : null,
    balance:
      item.balance === undefined || received === null
        ? null
        : {
            left: item.balance,
            leftText: avalonMoneyText(item.balance, true),
            owed: leftOwed,
            leftCaption: `${avalonMoneyText(item.balance, true)} ${leftWords(leftOwed)}`,
            receivedText: avalonMoneyText(received, true),
            receivedLabel: item.list === "invoices" ? AVALON_LISTS.received : AVALON_LISTS.paidOut,
            settled: item.balance.minor === 0,
          },
    facts,
    fields,
    billTo:
      billToName === undefined
        ? null
        : {
            name: billToName,
            details: allFields.filter(
              (field) => avalonIsBillToField(field.key) && field.key !== AVALON_BILL_TO_NAME,
            ),
            typed: item.party === undefined && billToName.text !== null,
            editable: avalonBillToEditable(item),
          },
    otherFiles: (item.files ?? []).filter((file) => !held.has(file.attachmentId)),
    takesTds: item.list === "invoices",
    payments: (item.payments ?? []).map((payment: AvalonPayment) => ({
      paymentId: payment.paymentId,
      amount: avalonMoneyText(payment.amount, true),
      when: dayText(payment.paidOn, now, names.zone),
      note:
        [payment.withheld === true ? AVALON_LISTS.entry.payTds : null, payment.note.trim()]
          .filter((part) => part !== null && part !== "")
          .join(" · ") || null,
      voided: payment.voidedAt !== null,
      source: avalonPaymentSourceText(payment.source, names),
    })),
    states: (def?.states ?? [item.state])
      .filter((state) => state === item.state || moves === null || !moves.has(state))
      .map((state) => ({
        state,
        label: avalonListStateText(def, state, avalonListStateLabel(def, state), resolve),
        current: state === item.state,
      })),
    finish: canFinish
      ? {
          label: `Mark ${doneLabel.toLowerCase()}`,
          pays: item.balance !== undefined && item.balance.minor > 0 ? item.balance : null,
        }
      : null,
    dueLabel:
      def === null
        ? item.dueAt === null
          ? null
          : resolve(AVALON_LIST_DUE)
        : def.dueLabel === undefined
          ? null
          : avalonListDueText(def, def.dueLabel, resolve),
    dateLabel:
      def === null
        ? item.dateAt === undefined
          ? null
          : resolve(AVALON_DAY)
        : toPay
          ? null
          : (avalonDayLabelText(def, avalonNotIssued(item), resolve) ?? null),
    dueDay: avalonWorkAllDay(dueAt, dueAllDay, names),
    dateDay: avalonWorkAllDay(item.dateAt ?? null, item.dateAllDay ?? true, names),
    due,
    date,
    repeat: item.repeat === undefined ? null : avalonRepeatText(item.repeat),
  };
}

// Changes

/** An amount as someone would type it back: "50000.50", with its code when it isn't the list's. */
export function avalonMoneyDraft(money: AvalonMoney, listCurrency: string): string {
  const number = formatAvalonMoney(money.minor, money.currency, { bare: true });
  return money.currency === listCurrency ? number : `${money.currency} ${number}`;
}

/** How a person or agent is stored in a person field. */
export const avalonPrincipalValue = (who: AvalonWorkPrincipal) =>
  who._tag === "agent" ? `agent:${who.agentId}` : `person:${who.personId}`;

/**
 * A private entry's line for an owner-level reader: every owner-level person sees it, so it never
 * says "only you"; a reader it isn't theirs is told whose it is.
 */
export function avalonEntryPrivateLine(
  owner: AvalonWorkPrincipal,
  names: { readonly people: ReadonlyMap<string, string>; readonly me: string | null },
) {
  if (names.me === null || (owner._tag === "person" && owner.personId === names.me))
    return AVALON_LISTS.entry.private;
  const name = owner._tag === "person" ? names.people.get(owner.personId) : undefined;
  // Who reads it is Share with team's line beside it: a project's lead does too.
  return name === undefined ? AVALON_LISTS.entry.private : `Private to ${name}.`;
}

type Checked<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly problem: string };

const AMOUNT_PROBLEM = "Enter an amount, like 40,000 or $120.50.";

/** An edited amount as the host takes it (null clears it), or why it can't be saved. */
export function avalonAmountCheck(
  text: string,
  currency: string,
  received: AvalonMoney | null,
  belowZero = false,
): Checked<AvalonMoney | null> {
  if (text.trim() === "")
    return received === null
      ? { ok: true, value: null }
      : { ok: false, problem: "This entry has payments, so it needs an amount." };
  const read = parseAvalonMoney(text, currency);
  const amount =
    "money" in read && (read.money.minor > 0 || (belowZero && read.money.minor < 0))
      ? read.money
      : null;
  if (amount === null) return { ok: false, problem: AMOUNT_PROBLEM };
  if (received === null) return { ok: true, value: amount };
  if (amount.currency !== received.currency)
    return {
      ok: false,
      problem: `Its payments are in ${received.currency}. Take them back before changing the currency.`,
    };
  if (amount.minor < received.minor)
    return {
      ok: false,
      problem: `${avalonMoneyText(received, true)} has already been received, so the amount can't be less. Take a payment back first.`,
    };
  return { ok: true, value: amount };
}

const FIELD_TEXT_MAX = 500;
const NUMBER = /^-?\d{1,15}(\.\d{1,6})?$/;
export const AVALON_FIELD_FILES_MAX = 10;

/**
 * One edited field as the host stores it (null clears it), or why it can't be saved. Text and
 * amounts come as typed; a choice, a day, a person (`avalonPrincipalValue`), a client's or project's
 * record id and file ids come from their pickers.
 */
export function avalonFieldCheck(
  field: Pick<AvalonListFieldView, "type" | "label">,
  draft: string | ReadonlyArray<string> | null,
  currency: string,
): Checked<AvalonFieldValue | null> {
  if (draft === null) return { ok: true, value: null };
  if (typeof draft !== "string") {
    if (draft.length > AVALON_FIELD_FILES_MAX)
      return {
        ok: false,
        problem: `${field.label} keeps at most ${AVALON_FIELD_FILES_MAX} files.`,
      };
    return { ok: true, value: draft.length === 0 ? null : [...draft] };
  }
  const text = draft.trim();
  if (text === "") return { ok: true, value: null };
  if (field.type === "money") {
    const amount = avalonParseMoney(text, currency);
    return amount === null ? { ok: false, problem: AMOUNT_PROBLEM } : { ok: true, value: amount };
  }
  if (field.type === "date" && !DAY.test(text)) return { ok: false, problem: "Pick a day." };
  if (field.type === "number") {
    // Stored as plain digits, as the host takes them: "1,200" is 1200.
    const digits = text.replace(/[\s,]/g, "");
    return NUMBER.test(digits)
      ? { ok: true, value: digits }
      : { ok: false, problem: `${field.label} takes a number, such as 12 or 3.5.` };
  }
  if (field.type === "yesno") {
    const answer = AVALON_YES_NO.find((one) => one.value === text.toLowerCase());
    return answer === undefined
      ? { ok: false, problem: `${field.label} takes yes or no.` }
      : { ok: true, value: answer.value };
  }
  if (text.length > FIELD_TEXT_MAX)
    return { ok: false, problem: `${field.label} can be ${FIELD_TEXT_MAX} characters at most.` };
  return { ok: true, value: text };
}

export interface AvalonPaymentDraft {
  readonly amount: string;
  /** `YYYY-MM-DD`. */
  readonly paidOn: string;
  readonly note: string;
  /** TDS the client deducted, on an invoice; blank for none. */
  readonly tds?: string;
}

/** What is left to record on an entry: owed, or only left on an invoice that owes nothing. */
const leftWords = (owed: boolean) =>
  owed ? AVALON_LISTS.entry.left.toLowerCase() : AVALON_LISTS.entry.leftOnInvoice;

/** What was typed as a payment, or why it can't be recorded. */
export function avalonPaymentCheck(
  draft: AvalonPaymentDraft,
  left: AvalonMoney,
  owed = true,
):
  | { readonly ok: true; readonly amount: AvalonMoney; readonly tds?: AvalonMoney }
  | { readonly ok: false; readonly problem: string } {
  const tdsText = draft.tds?.trim() ?? "";
  const tds = tdsText === "" ? null : avalonParseAmount(tdsText, left.currency);
  if (tdsText !== "" && (tds === null || tds.minor === 0))
    return { ok: false, problem: "Enter the tax withheld, like 4,000, or leave it blank." };
  // With TDS, the cash received may be left blank: the client kept it all as tax.
  const amount =
    tds !== null && draft.amount.trim() === ""
      ? { minor: 0, currency: left.currency }
      : avalonParseAmount(draft.amount, left.currency);
  if (amount === null || (amount.minor === 0 && tds === null))
    return { ok: false, problem: "Enter the amount received, like 40,000 or 40000.50." };
  if (amount.minor + (tds?.minor ?? 0) > left.minor)
    return {
      ok: false,
      problem: `That's more than the ${avalonMoneyText(left, true)} ${leftWords(owed)}.`,
    };
  if (!DAY.test(draft.paidOn)) return { ok: false, problem: "Pick the day it was received." };
  return tds === null ? { ok: true, amount } : { ok: true, amount, tds };
}

export type AvalonListOutcome<A> =
  | { readonly ok: true; readonly value: A }
  | {
      readonly ok: false;
      readonly problem: string;
      /** Preserve the failure classification for paged reads. Refusals must not offer a retry. */
      readonly retry?: boolean;
      /** It moved on since it was read: the latest is on screen now. */
      readonly changed: boolean;
      /** The amount reads like a slip: the one line the form asks, `problem` too. */
      readonly slip?: string;
    };

export const AVALON_AMOUNT_SLIP = {
  far: (list: string, largest: string) =>
    `That is far above anything in ${list} so far (the largest is ${largest}). Save it anyway?`,
  empty: (list: string) => `That is far above what ${list} holds so far. Save it anyway?`,
  save: "Save anyway",
};

/** The line a form asks when the host found its amount far above its list; null for other errors. */
export function avalonAmountSlipLine(error: unknown): string | null {
  if (!isAvalonChatError(error) || error.farAbove === undefined) return null;
  const { list, largest } = error.farAbove;
  return largest === null
    ? AVALON_AMOUNT_SLIP.empty(list)
    : AVALON_AMOUNT_SLIP.far(list, avalonMoneyText(largest));
}

/** A form's question about one amount, `about` being that amount as the form holds it. */
export interface AvalonAmountAsk {
  readonly line: string;
  readonly about: string;
}

/** The question while the amount is still the one asked about; changing it clears the question. */
export const avalonAmountAsking = (ask: AvalonAmountAsk | null, about: string) =>
  ask !== null && ask.about === about ? ask : null;

/**
 * What a form that asks sends with its amount: false asks the host to check it, true, once the
 * person was asked about this very amount and saves again, keeps it.
 */
export const avalonAmountConfirmed = (ask: AvalonAmountAsk | null, about: string) => ({
  amountConfirmed: avalonAmountAsking(ask, about) !== null,
});

/** One change to an entry or a list, answered with the new value or a reason in words. */
export async function avalonListSend<A>(input: {
  readonly online: () => boolean;
  readonly send: () => Promise<AtomCommandResult<A, unknown>>;
}): Promise<AvalonListOutcome<A>> {
  if (!input.online())
    return { ok: false, problem: AVALON_OFFLINE_NOT_SENT, changed: false, retry: true };
  const result = await input.send();
  if (AsyncResult.isSuccess(result)) return { ok: true, value: result.value };
  const error = squashAtomCommandFailure(result);
  const slip = avalonAmountSlipLine(error);
  if (slip !== null) return { ok: false, problem: slip, changed: false, slip };
  // A retry key reused for something else: the form's id is stale, not the person's rights.
  if (
    isAvalonChatError(error) &&
    error.reason === "not_allowed" &&
    /retry key/i.test(error.message)
  )
    return {
      ok: false,
      problem: "This was already sent once with different details. Close it and start again.",
      changed: false,
    };
  const failure = avalonFailure(error, "That didn't go through.", {
    device: "This device isn't allowed to change this.",
  });
  return {
    ok: false,
    problem: failure.text,
    changed: failure.kind === "changed",
    retry: failure.retry,
  };
}

export interface AvalonListEditDraft {
  readonly name: string;
  readonly stateLabels: Readonly<Partial<Record<AvalonRecordState, string>>>;
  /** By category as stored. */
  readonly categoryLabels: Readonly<Record<string, string>>;
  readonly payments: boolean;
  readonly team: boolean;
}

export const avalonListEditDraftOf = (def: AvalonListDefinition): AvalonListEditDraft => ({
  name: def.name,
  stateLabels: Object.fromEntries(
    def.states.map((state) => [state, avalonListStateLabel(def, state)]),
  ),
  categoryLabels: Object.fromEntries(
    def.categories.map((category) => [category, avalonCategoryLabel(category, def)]),
  ),
  payments: def.payments === true,
  team: def.team === true,
});

/** Older hosts only sent the open count. Restore does not require an empty list. */
export const avalonListOffersArchiveOrRestore = (def: AvalonListDefinition, ownerLevel: boolean) =>
  ownerLevel || def.archivedAt !== null || (def.canArchive ?? def.open === 0);

/** Whether the list's settings offer "paid in parts": a list with amounts that isn't Invoices. */
export const avalonListCanTogglePayments = (def: AvalonListDefinition) =>
  def.amount && !def.builtIn && def.list !== "invoices";

/** Whether the list's settings offer opening it to the team: a company-made list that isn't sensitive. */
/** Sharing a sensitive list lifts its label (the host's `teamListChange`), so it may be shared too. */
export const avalonListCanOpenToTeam = (
  def: Pick<AvalonListDefinition, "list" | "builtIn" | "team" | "bankRegister">,
) => def.team === true || shareable(def);

const shareable = (def: Pick<AvalonListDefinition, "list" | "builtIn" | "bankRegister">) =>
  !def.builtIn &&
  !(AVALON_LISTS_NEVER_TEAM as ReadonlyArray<string>).includes(def.list) &&
  !avalonIsBankRegister(def);

const teamable = (
  def: Pick<AvalonListDefinition, "list" | "builtIn" | "sensitive" | "bankRegister">,
) => shareable(def) && !def.sensitive;

/** A team list the host accepts on Work create, apart from the archive check. */
export const avalonListOpenToTeam = (
  def: AvalonListDefinition,
  shell: AvalonShell | null | undefined,
): def is AvalonListDefinition & { readonly teamSince: number } =>
  def.team === true &&
  teamable(def) &&
  typeof def.teamSince === "number" &&
  !(
    def.payments === true &&
    def.list !== "dates" &&
    def.list !== "subscriptions" &&
    !avalonSectionSwitchOn(shell, "money")
  );

/** The host masks values, not the definition. Don't offer those fields as blank inputs. */
export function avalonListFieldsForViewer(
  def: AvalonListDefinition,
  money: boolean,
): AvalonListDefinition {
  if (money) return def;
  const { check, remindOn, ...rest } = def;
  const fields = def.fields.filter(
    (field) => !field.sensitive && field.type !== "money" && field.type !== "file",
  );
  const hidden = (key: string | number | undefined) =>
    def.fields.some((field) => field.key === key && !fields.includes(field));
  return {
    ...rest,
    fields,
    amount: false,
    ...(check && !hidden(check.field) && !hidden(check.below ?? check.above) ? { check } : {}),
    ...(remindOn && !hidden(remindOn) ? { remindOn } : {}),
  };
}

/** A team list shows unlabelled entries made since it opened. */
const avalonEntryOnTeamList = (
  item: Pick<AvalonRecord, "sensitive" | "sensitiveInherited" | "createdAt">,
  def: AvalonListDefinition | null,
  shell: AvalonShell | null | undefined,
) =>
  def !== null &&
  avalonListOpenToTeam(def, shell) &&
  !item.sensitive &&
  item.sensitiveInherited !== true &&
  Date.parse(item.createdAt) >= def.teamSince;

const AVALON_TEAM_LIST_ENTRY = {
  owners:
    "Everyone on the team sees this. Amounts and private details stay hidden from anyone without Money.",
  teammate: "Everyone on the team sees this.",
} as const;

/**
 * Who sees an entry its team list shows the whole team, in place of the share switch, which
 * changes nothing there (`personSees`); null keeps the switch, as on any other list.
 */
export const avalonEntryWhoSees = (
  item: Pick<AvalonRecord, "sensitive" | "sensitiveInherited" | "createdAt">,
  def: AvalonListDefinition | null,
  shell: AvalonShell | null | undefined,
  ownerLevel: boolean,
): { readonly line: string } | null =>
  avalonEntryOnTeamList(item, def, shell)
    ? { line: ownerLevel ? AVALON_TEAM_LIST_ENTRY.owners : AVALON_TEAM_LIST_ENTRY.teammate }
    : null;

const LABEL_MAX = 60;
export const AVALON_LIST_LABEL_MAX = LABEL_MAX;

/** The rename as the host takes it, null with nothing changed, or why it can't be saved. */
export function avalonListEditInput(
  orgId: AvalonOrgId,
  def: AvalonListDefinition,
  draft: AvalonListEditDraft,
):
  | { readonly ok: true; readonly input: AvalonListUpdateInput | null }
  | { readonly ok: false; readonly problem: string } {
  const name = draft.name.trim();
  if (name === "") return { ok: false, problem: "Give the list a name." };
  const labels: Partial<Record<AvalonRecordState, string>> = {};
  for (const state of def.states) {
    const label = (draft.stateLabels[state] ?? "").trim();
    if (label === "") return { ok: false, problem: "Every status needs a name." };
    if (label !== avalonListStateLabel(def, state)) labels[state] = label;
  }
  const categories: Record<string, string | null> = {};
  for (const category of def.categories) {
    const label = (draft.categoryLabels[category] ?? "").trim();
    if (label === avalonCategoryLabel(category, def)) continue;
    // Cleared, or typed back as its default name: clear any stored custom label.
    categories[category] =
      label === "" || label === category || label === avalonCategoryLabel(category, null)
        ? null
        : label;
  }
  const renamed = name !== def.name;
  const payments = draft.payments !== (def.payments === true);
  const team = draft.team !== (def.team === true);
  if (
    !renamed &&
    !payments &&
    !team &&
    Object.keys(labels).length === 0 &&
    Object.keys(categories).length === 0
  )
    return { ok: true, input: null };
  return {
    ok: true,
    input: {
      orgId,
      list: def.list,
      rev: def.rev,
      ...(renamed ? { name: name as AvalonListDefinition["name"] } : {}),
      ...(Object.keys(labels).length === 0
        ? {}
        : { stateLabels: labels as AvalonListUpdateInput["stateLabels"] }),
      ...(Object.keys(categories).length === 0
        ? {}
        : { categoryLabels: categories as AvalonListUpdateInput["categoryLabels"] }),
      ...(payments ? { payments: draft.payments } : {}),
      ...(team ? { team: draft.team } : {}),
    },
  };
}

const SHOWS: ReadonlyArray<string> = [
  "all",
  "notClosed",
  "open",
  "doing",
  "waiting",
  "done",
  "dropped",
];
const GROUPS: ReadonlyArray<string> = ["none", "category", "month", "financialYear"];
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/;

/** A filter carried in a link, such as the one a Money figure opens. Anything odd is left out. */
export function avalonListFilterParam(text: string | undefined): AvalonListFilter {
  if (text === undefined) return AVALON_LIST_DEFAULT_FILTER;
  let held: unknown;
  try {
    held = JSON.parse(text);
  } catch {
    return AVALON_LIST_DEFAULT_FILTER;
  }
  if (typeof held !== "object" || held === null) return AVALON_LIST_DEFAULT_FILTER;
  const from = held as Record<string, unknown>;
  const period = (value: unknown): AvalonPeriod | null => {
    if (typeof value !== "object" || value === null) return null;
    const { from: first, to: last } = value as Record<string, unknown>;
    return typeof first === "string" &&
      typeof last === "string" &&
      DAY_TEXT.test(first) &&
      DAY_TEXT.test(last)
      ? { from: first, to: last }
      : null;
  };
  const ref = (value: unknown): AvalonWorkRef | null => {
    if (typeof value !== "object" || value === null) return null;
    const { key, title } = value as Record<string, unknown>;
    return typeof key === "string" && typeof title === "string"
      ? { key: key as AvalonRecordKey, title }
      : null;
  };
  return {
    ...AVALON_LIST_DEFAULT_FILTER,
    ...(typeof from.show === "string" && SHOWS.includes(from.show)
      ? { show: from.show as AvalonListShow }
      : {}),
    late: from.late === true,
    category: typeof from.category === "string" && from.noCategory !== true ? from.category : null,
    noCategory: from.noCategory === true,
    noParty: from.noParty === true,
    period: period(from.period),
    paid: period(from.paid),
    spent: period(from.spent),
    party: from.noParty === true ? null : ref(from.party),
    ...(typeof from.kept === "boolean" ? { kept: from.kept } : {}),
    project: ref(from.project),
    ...(typeof from.groupBy === "string" && GROUPS.includes(from.groupBy)
      ? { groupBy: from.groupBy as AvalonListGroupBy }
      : {}),
  };
}
