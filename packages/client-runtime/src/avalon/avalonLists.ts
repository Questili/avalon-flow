import type {
  AvalonListDefinition,
  AvalonListGroupBy,
  AvalonListId,
  AvalonMoney,
  AvalonMoneyTotals,
  AvalonOrgId,
  AvalonRecord,
  AvalonRecordState,
  AvalonWorkListInput,
} from "@t3tools/contracts";
import { formatAvalonMoney, avalonCurrency } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { AVALON_OFFLINE_NOT_SENT, avalonFailure } from "./avalonAnswers.ts";
import { isAvalonChatError, type AvalonWorkRef } from "./avalonWork.ts";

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

/** "November 2026" for `2026-11`. */
export function avalonMonthLabel(month: string, short = false): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
  return `${short ? name.slice(0, 3) : name} ${month.slice(0, 4)}`;
}

export interface AvalonPeriod {
  readonly from: string;
  readonly to: string;
}

export const AVALON_SUGGESTED = msg("Suggested");
/**
 * An entry nobody with the right has kept or dropped, whatever its state or amount: it waits on
 * Keep. The host counts it in no figure.
 */
export const avalonSuggestion = (record: Pick<AvalonRecord, "confirmed" | "state">) =>
  !record.confirmed && record.state !== "dropped";
export const AVALON_SUGGESTION_NOTE = "Not in any Money figure until you keep it.";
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

/** An amount as someone would type it back: "50000.50", with its code when it isn't the list's. */
export function avalonMoneyDraft(money: AvalonMoney, listCurrency: string): string {
  const number = formatAvalonMoney(money.minor, money.currency, { bare: true });
  return money.currency === listCurrency ? number : `${money.currency} ${number}`;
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
