import { avalonBilledName } from "./avalonBillTo.ts";
import {
  AvalonSacCode,
  type AvalonCash,
  type AvalonDocumentLine,
  type AvalonListDefinition,
  type AvalonMoney,
  type AvalonMoneyBudget,
  type AvalonMoneyBudgetSetInput,
  type AvalonMoneyBudgets,
  type AvalonOrgId,
  type AvalonMatchPartnerInput,
  type AvalonOutlook,
  type AvalonOutlookItem,
  type AvalonRecord,
  type AvalonRecordKey,
  type AvalonRecordLink,
  type AvalonRunway,
  type AvalonSignedMoney,
  type AvalonShell,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { avalonEstimate, avalonRateDay, type AvalonRates } from "./avalonCurrency.ts";
import {
  afterLabel,
  AVALON_LIST_DEFAULT_FILTER,
  avalonBankKnownText,
  avalonCategoryLabel,
  avalonMoneyText,
  avalonParseMoney,
  avalonRecordName,
  avalonSuggestionText,
  avalonTotalsLines,
} from "./avalonLists.ts";
import type { AvalonListOpen } from "./avalonMoney.ts";
import { avalonQuoteLeft } from "./avalonMoneyLists.ts";
import { avalonSectionOn } from "./avalonShell.ts";
import { formatAvalonTime } from "./avalonScreenState.ts";
import { avalonWorkDueLabel, type AvalonWorkRef } from "./avalonWork.ts";

/**
 * Money's cash, next 30 days, budgets and quotes as the owner reads them. Every figure is the
 * host's own, one per currency; this only words them, and adds a foreign one's "about ₹x".
 */

const AVALON_CASH = {
  title: "Cash in the bank",
  loadFailed: "Couldn't load cash",
  none: "No confirmed bank statement yet. Send one in a chat and confirm it on its card.",
  owedOnCard: "Owed on card",
  stale: (days: number) => `${days} days old`,
  newer: (on: string, amount: string) =>
    `A newer statement (${on}, ${amount}) is not yet confirmed. Confirm it on its card in chat.`,
  newerOff: (on: string) =>
    `A newer statement (${on}) doesn't add up, so it isn't counted. Ask an agent to read it again.`,
  newerUndone: (on: string) => `A newer statement (${on}) was confirmed, then undone.`,
  alertNote: (on: string, amount: string) =>
    `This is the available balance in the newest bank alert mail, not a confirmed statement. The last confirmed statement closed at ${amount} (${on}).`,
  alertOnly:
    "This is the available balance in the newest bank alert mail. No confirmed statement covers this account yet.",
  apart: (label: string) =>
    `Avalon Flow can't tell this apart from another ${label}. Upload the missing month's statement so the two link up.`,
  withheld: "No total: two accounts look the same.",
  total: (accounts: number) => (accounts === 1 ? "Balance" : `Total of ${accounts} accounts`),
  recorded: (day: string) => `Recorded in Avalon Flow since ${day} (account not known)`,
  in: "In",
  out: "Out",
  estimate: "Estimate now",
  estimateNote:
    "An estimate, not a bank figure: it assumes everything recorded went through these accounts.",
  notCounted: "Not counted yet",
  why: "Why?",
  hideWhy: "Hide",
  details: "Details",
  /** One short line beside the account; the whole sentence sits behind Why. */
  flag: {
    alert: "From a bank alert",
    apart: "Looks like another account",
    newer: "Newer statement to confirm",
    newerOff: "Newer statement doesn't add up",
    newerUndone: "Newer statement undone",
  },
  standing: {
    "not yet confirmed": "not yet confirmed",
    "its totals don't check out": "doesn't add up",
    "its confirm was undone": "confirm undone",
  },
};

export const AVALON_OUTLOOK = {
  title: "Next 30 days",
  loadFailed: "Couldn't load the next 30 days",
  comingIn: "Coming in",
  goingOut: "Going out",
  net: "Net",
  nothing: "Nothing",
  empty: "Nothing is due in or out in the next 30 days.",
  repeats: "repeats",
  overdueIn: (count: number) =>
    count === 1
      ? "1 overdue invoice isn't counted as coming in."
      : `${count} overdue invoices aren't counted as coming in.`,
  overdueLink: (count: number) => (count === 1 ? "Open overdue invoice" : "See overdue invoices"),
  pastDue: "Past due, counted as going out",
  more: (count: number) => `${count} more`,
  short: "Some bills repeat more often than Avalon Flow looks ahead, so going out may be short.",
  runway: "Runway",
  runwayMonths: (tenths: number, currency: string) =>
    `About ${(tenths / 10).toFixed(1)} months of ${currency} cash at the last three months' pace.`,
  needsHistory: "Runway needs three full months of history.",
  needsStatement: (currency: string) => `Runway needs a confirmed ${currency} bank statement.`,
  apart: (currency: string) => `No ${currency} runway: two accounts look the same.`,
  notRunningDown: (currency: string) =>
    `${currency} cash isn't running down: the last three months brought in at least what went out.`,
  partners: "Partners to name",
  partnerNote: (count: number, oldest: string) =>
    `${count} expense${count === 1 ? "" : "s"} they paid, since ${oldest}`,
  partnerOwed: (name: string) => `Owed back to ${name}`,
  partnerReturns: (name: string) => `Refunds ${name} holds, coming back`,
  unmatched: "An imported address no teammate is matched to yet",
  nameless: "Marked owed with no partner named",
  whoIsThis: "Who is this?",
  nothingMatched: "Nothing was left to match: Money is up to date.",
  matchMoved: "New expenses arrived since you opened this. Nothing was changed; look again.",
  unsaid: "Paid personally, not counted as owed yet",
  unsaidNote: (count: number, since: string) =>
    `${count} imported expense${count === 1 ? "" : "s"} since ${since}, counted as the company's own until you say`,
  sayWho: "Say who paid",
  sayTitle: (address: string) => `Who is ${address}?`,
  sayDetail: (count: number, amount: string) =>
    `An import says this address paid ${amount} across ${count} expense${count === 1 ? "" : "s"} with personal money. Until you say, Money counts them as the company's own spending.`,
  paidBy: "Teammate",
  pickPerson: "Pick a teammate",
  settledQuestion: "Has the company paid them back?",
  stillOwed: "Still owed",
  stillOwedHint: "Counted as going out now, and as spending on the day you pay them back.",
  paidBack: "Already paid back",
  paidBackHint: "Nothing in Money changes; each expense says who paid it.",
  confirm: "Confirm",
  cancel: "Cancel",
  saving: "Saving…",
};

export const AVALON_BUDGETS = {
  title: "Budgets",
  loadFailed: "Couldn't load budgets",
  empty: "No budgets yet. Set a monthly limit on a category or a project.",
  add: "Set a budget",
  edit: "Change budget",
  remove: "Remove budget",
  removeTitle: "Remove this budget?",
  removeDetail: "Its expenses stay as they are; only the limit goes. You can set it again.",
  save: "Save budget",
  category: "Category",
  anyCategory: "Every category",
  /** No category and no project yet: a budget needs one, so "every category" isn't a choice made. */
  pickCategory: "Pick a category",
  project: "Project",
  anyProject: "Every project",
  limit: "Monthly limit",
  needsTarget: "Pick a category, a project, or both.",
  needsLimit: "Enter the monthly limit, like 50,000 or $200.",
  detail: "A monthly limit on paid expenses, in the currency you type.",
  near: "Near the limit",
  overBadge: "Over",
  over: (amount: string) => `${amount} over`,
  left: (amount: string) => `${amount} left`,
  of: (spent: string, limit: string) => `${spent} of ${limit}`,
  /** "+ €768 not counted in this USD budget". */
  notCounted: (amounts: ReadonlyArray<string>, currency: string) =>
    `+ ${amounts.join(" and ")} not counted in this ${currency} budget`,
  removedProject: "a removed project",
};

/** A total across currencies at rates the company was paid at; never an exact figure. */
const AVALON_MONEY_ABOUT = {
  /** "About ₹1,30,000 in all · approximate, at the rate of a payment on Nov 12, 2026". */
  inAll: (total: string, days: ReadonlyArray<string>) =>
    `About ${total} in all · approximate, at ${days.length === 1 ? "the rate of a payment" : "the rates of payments"} on ${days.map(avalonRateDay).join(" and ")}`,
};

export const avalonMoneyAboutText = (
  about:
    | { readonly total: AvalonSignedMoney; readonly rateDays: ReadonlyArray<string> }
    | undefined,
) =>
  about === undefined
    ? null
    : AVALON_MONEY_ABOUT.inAll(avalonMoneyText(about.total), about.rateDays);

export const AVALON_QUOTES = {
  title: "Quotes",
  loadFailed: "Couldn't load quotes",
  empty: "No quotes yet. Ask an agent to make one.",
  noneOpen: "No open quotes.",
  askMessage: "Make a quote for ",
  seeAll: "See all",
  noClient: "No client",
  validUntil: (day: string) => `Valid until ${day}`,
  expiredOn: (day: string) => `Expired ${day}`,
  states: {
    draft: "Draft",
    sent: "Sent",
    accepted: "Accepted",
    declined: "Declined",
    expired: "Expired",
  },
  makeInvoice: msg("Create draft invoice"),
  makingInvoice: msg("Creating draft…"),
  invoiceMade: (key: string) => `Invoice ${key} made from this quote, with the same lines.`,
  invoiceProblems: "The draft invoice stands, but Avalon Flow couldn't make its PDF:",
  openInvoice: "Open invoice",
  openDraft: msg("Open draft"),
  send: "Mark sent",
  sendTitle: "Mark this quote sent?",
  sendDetail: "It gets the next quote number, for good.",
  accept: "Mark accepted",
  decline: "Mark declined",
  unaccept: "Not accepted",
  undecline: "Undo declined",
};

export const AVALON_LINES = {
  title: "Lines",
  detail: "What is billed, one row each. Leave empty to bill the amount as one line.",
  description: "What",
  sac: "SAC/HSN",
  quantity: "Qty",
  unit: "Unit",
  rate: "Rate",
  tax: "Tax %",
  taxDetail: (rate?: string | null) =>
    rate === ""
      ? "Tax %: leave empty for the invoice's usual rate, 0 for no tax."
      : rate != null && rate.trim() !== ""
        ? `Tax %: leave empty for ${rate.trim()}%, 0 for no tax.`
        : "Tax %: leave empty for none, or give a line its own rate.",
  add: "Add line",
  remove: "Remove line",
  badSac: (row: number) => `Line ${row}: a SAC or HSN code is 4 to 8 digits.`,
  badQuantity: (row: number) => `Line ${row}: enter a quantity like 3 or 2.5.`,
  badRate: (row: number) => `Line ${row}: enter a rate like 25,000.`,
  badTax: (row: number) => `Line ${row}: enter the tax rate as a number, or 0 for no tax.`,
  noDescription: (row: number) => `Line ${row}: say what it is.`,
  mixed: "Every line is in the same currency as the invoice.",
  clientAccounts: "The client accounts for the tax themselves: these lines carry none.",
};

const isSac = Schema.is(AvalonSacCode);

/** A balance or net, signed; exact to the paisa as the bank states it. */
const avalonSignedText = (money: AvalonSignedMoney, paise = true) =>
  money.minor < 0
    ? `-${avalonMoneyText({ minor: -money.minor, currency: money.currency }, paise)}`
    : avalonMoneyText(money, paise);

const estimateOf = (money: AvalonSignedMoney, rates: AvalonRates | null) =>
  money.minor < 0
    ? (() => {
        const held = avalonEstimate({ minor: -money.minor, currency: money.currency }, rates);
        return held === null ? null : `about -${held.text.replace(/^about /, "")}`;
      })()
    : (avalonEstimate(money, rates)?.text ?? null);

// Cash

export interface AvalonCashAccountView {
  readonly id: string;
  readonly label: string;
  readonly card: boolean;
  readonly amount: string;
  readonly estimate: string | null;
  /** "On 30 Oct · 16 days old". */
  readonly when: string;
  readonly stale: boolean;
  /** The most pressing of `notes` in a few words, for the row itself. */
  readonly flag: string | null;
  /** What the owner should know or do about it, each a sentence. */
  readonly notes: ReadonlyArray<string>;
}

export interface AvalonCashCurrencyView {
  readonly currency: string;
  readonly totalLabel: string;
  readonly total: string | null;
  readonly totalEstimate: string | null;
  readonly recordedLabel: string;
  readonly received: string;
  readonly spent: string;
  /** Null when the balances aren't from one day, or have no total. */
  readonly estimate: string | null;
  readonly estimateAbout: string | null;
}

export interface AvalonCashView {
  readonly known: boolean;
  /** "Bank known to 31 Oct"; null from an older host, or where Money already says none is in. */
  readonly bank: string | null;
  readonly accounts: ReadonlyArray<AvalonCashAccountView>;
  readonly currencies: ReadonlyArray<AvalonCashCurrencyView>;
  /** Reads that aren't balances of record, apart from any account. */
  readonly notCounted: ReadonlyArray<{ readonly id: string; readonly text: string }>;
}

const onLabel = (day: string, now: Date) => avalonWorkDueLabel(day, now);
// The flag already says "From a bank alert"; the line beside it says only when it was sent.
// oxlint-disable-next-line effecttsgo/global-date -- the shared clock-and-day label takes a Date.
const alertAt = (at: string, now: Date) => formatAvalonTime(new Date(at), now);

export function avalonCashView(
  cash: AvalonCash,
  rates: AvalonRates | null,
  now: Date,
): AvalonCashView {
  const accounts = cash.accounts.map((one, index): AvalonCashAccountView => {
    const newer = one.newerRead;
    const notes = [
      ...(one.cannotTellApart ? [AVALON_CASH.apart(one.label)] : []),
      ...(newer === null
        ? []
        : [
            newer.standing === "not yet confirmed"
              ? AVALON_CASH.newer(onLabel(newer.on, now), avalonSignedText(newer.balance))
              : newer.standing === "its totals don't check out"
                ? AVALON_CASH.newerOff(onLabel(newer.on, now))
                : AVALON_CASH.newerUndone(onLabel(newer.on, now)),
          ]),
    ];
    const alert = one.alert;
    if (alert !== undefined)
      notes.push(AVALON_CASH.alertNote(onLabel(one.on, now), avalonSignedText(one.balance)));
    const flag = one.cannotTellApart
      ? AVALON_CASH.flag.apart
      : newer === null
        ? alert === undefined
          ? null
          : AVALON_CASH.flag.alert
        : newer.standing === "not yet confirmed"
          ? AVALON_CASH.flag.newer
          : newer.standing === "its totals don't check out"
            ? AVALON_CASH.flag.newerOff
            : AVALON_CASH.flag.newerUndone;
    return {
      id: `${one.label}:${one.on}:${index}`,
      flag,
      label:
        one.kind === "card" ? `${one.label} · ${AVALON_CASH.owedOnCard.toLowerCase()}` : one.label,
      card: one.kind === "card",
      amount: avalonSignedText(alert?.balance ?? one.balance),
      estimate: estimateOf(alert?.balance ?? one.balance, rates),
      when:
        alert !== undefined
          ? alertAt(alert.at, now)
          : [onLabel(one.on, now), one.stale ? AVALON_CASH.stale(one.ageDays) : null]
              .filter((part) => part !== null)
              .join(" · "),
      stale: alert === undefined && one.stale,
      notes,
    };
  });
  const alertOnly = (cash.alertAccounts ?? []).map((one, index): AvalonCashAccountView => ({
    id: `alert:${one.label}:${index}`,
    flag: AVALON_CASH.flag.alert,
    label: one.label,
    card: false,
    amount: avalonSignedText(one.alert.balance),
    estimate: estimateOf(one.alert.balance, rates),
    when: alertAt(one.alert.at, now),
    stale: false,
    notes: [AVALON_CASH.alertOnly],
  }));
  return {
    known: cash.known || alertOnly.length > 0,
    // With no balance at all, Money's own line already says no statement is confirmed.
    bank:
      !cash.known && cash.bankKnown?.through === null
        ? null
        : avalonBankKnownText(cash.bankKnown, now),
    accounts: [...accounts, ...alertOnly],
    currencies: cash.byCurrency.map((one) => ({
      currency: one.currency,
      totalLabel: AVALON_CASH.total(one.accounts),
      total: one.total === null ? null : avalonSignedText(one.total),
      totalEstimate: one.total === null ? null : estimateOf(one.total, rates),
      recordedLabel: AVALON_CASH.recorded(onLabel(one.since, now)),
      received: avalonSignedText(one.receivedSince),
      spent: avalonSignedText(one.spentSince),
      estimate: one.estimate === null ? null : avalonSignedText(one.estimate, false),
      estimateAbout: one.estimate === null ? null : estimateOf(one.estimate, rates),
    })),
    notCounted: cash.notOfRecord.map((one, index) => ({
      id: `${one.label}:${one.on}:${index}`,
      text: `${one.label}: ${avalonSignedText(one.balance)} on ${onLabel(one.on, now)}, ${AVALON_CASH.standing[one.standing]}.`,
    })),
  };
}

// Outlook

export interface AvalonOutlookRowView {
  readonly id: string;
  /** Null for a partner's balance: it sums their expenses and opens none. */
  readonly key: AvalonRecordKey | null;
  readonly title: string;
  /** "Invoices · 20 Nov · repeats". */
  readonly note: string;
  readonly amount: string;
  readonly estimate: string | null;
}

export type AvalonOutlookOverdueOpen =
  | { readonly _tag: "record"; readonly key: AvalonRecordKey }
  | { readonly _tag: "list"; readonly list: AvalonListOpen };

export interface AvalonOutlookOverdueView {
  readonly count: number;
  readonly note: string;
  readonly action: string;
  readonly open: AvalonOutlookOverdueOpen;
}

export interface AvalonOutlookView {
  readonly empty: boolean;
  readonly comingIn: ReadonlyArray<string>;
  readonly goingOut: ReadonlyArray<string>;
  readonly net: ReadonlyArray<string>;
  readonly estimates: ReadonlyMap<string, string>;
  readonly incoming: ReadonlyArray<AvalonOutlookRowView>;
  readonly outgoing: ReadonlyArray<AvalonOutlookRowView>;
  readonly more: { readonly incoming: number; readonly outgoing: number };
  readonly overdue: AvalonOutlookOverdueView | null;
  readonly notes: ReadonlyArray<string>;
  readonly runway: ReadonlyArray<{ readonly currency: string; readonly text: string }>;
  /**
   * Who the company owes back. One no teammate is matched to yet has `match`: the import's address
   * to name a person for, or null for expenses marked owed with no partner at all.
   */
  readonly partners: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly amount: string;
    readonly note: string;
    readonly match: { readonly address: string | null; readonly seen: AvalonPartnerSeen } | null;
  }>;
  /** Imported addresses that paid personally, waiting for an owner to say who and whether owed. */
  readonly unsaid: ReadonlyArray<{
    readonly address: string;
    readonly amount: string;
    readonly expenses: number;
    readonly note: string;
    readonly seen: AvalonPartnerSeen;
  }>;
}

/** The expenses and totals a partner row showed; the host changes exactly those or nothing. */
export type AvalonPartnerSeen = NonNullable<AvalonMatchPartnerInput["seen"]>;

/**
 * Where the outlook's "N more" leads: owed invoices, or unpaid expenses, as Money counts them.
 * Going out can also hold another list's entries; Expenses is where most of them live.
 */
export const AVALON_OUTLOOK_MORE: Record<"incoming" | "outgoing" | "overdue", AvalonListOpen> = {
  incoming: {
    list: "invoices",
    filter: { ...AVALON_LIST_DEFAULT_FILTER, kept: true, show: "waiting" },
  },
  outgoing: {
    list: "expenses",
    filter: { ...AVALON_LIST_DEFAULT_FILTER, kept: true, show: "notClosed" },
  },
  overdue: {
    list: "invoices",
    filter: { ...AVALON_LIST_DEFAULT_FILTER, kept: true, show: "waiting", late: true },
  },
};

/** Runway in a line: the host's months when it has them, else plainly why not. */
export function avalonRunwayText(one: AvalonRunway): string {
  if (one.runwayTenths !== null) return AVALON_OUTLOOK.runwayMonths(one.runwayTenths, one.currency);
  if (!one.enoughHistory) return AVALON_OUTLOOK.needsHistory;
  if (one.balance === null)
    return one.withheld
      ? AVALON_OUTLOOK.apart(one.currency)
      : AVALON_OUTLOOK.needsStatement(one.currency);
  return AVALON_OUTLOOK.notRunningDown(one.currency);
}

export function avalonOutlookView(
  outlook: AvalonOutlook,
  rates: AvalonRates | null,
  now: Date,
): AvalonOutlookView {
  const row =
    (side: string) =>
    (one: AvalonOutlookItem, index: number): AvalonOutlookRowView => ({
      id: `${side}:${one.key}:${one.on}:${index}`,
      key: one.key,
      title: one.title,
      note: [one.list, onLabel(one.on, now), one.repeats ? AVALON_OUTLOOK.repeats : null]
        .filter((part) => part !== null)
        .join(" · "),
      amount: avalonMoneyText(one.money),
      estimate: avalonEstimate(one.money, rates)?.text ?? null,
    });
  const estimates = new Map<string, string>();
  for (const money of [...outlook.expectedIn, ...outlook.expectedOut]) {
    const about = avalonEstimate(money, rates)?.text;
    if (about !== undefined) estimates.set(avalonMoneyText(money), about);
  }
  for (const money of outlook.net) {
    const about = estimateOf(money, rates);
    if (about !== null) estimates.set(avalonSignedText(money, false), about);
  }
  // A partner's balance in each currency is its own row, under the figure it counts in.
  const balances = (outlook.owedToPartners ?? []).flatMap((one) =>
    one.owed.map((money) => ({ one, money })),
  );
  const partnerRow = ({ one, money }: (typeof balances)[number]): AvalonOutlookRowView => {
    const shownMoney = money.minor < 0 ? { ...money, minor: -money.minor } : money;
    return {
      id: `partner:${one.personId ?? one.address ?? one.name}:${money.currency}`,
      key: null,
      title:
        money.minor < 0
          ? AVALON_OUTLOOK.partnerReturns(one.name)
          : AVALON_OUTLOOK.partnerOwed(one.name),
      note:
        one.personId !== null
          ? AVALON_OUTLOOK.partnerNote(one.expenses, afterLabel(onLabel(one.oldest, now)))
          : one.address === null
            ? AVALON_OUTLOOK.nameless
            : AVALON_OUTLOOK.unmatched,
      amount: avalonMoneyText(shownMoney),
      estimate: avalonEstimate(shownMoney, rates)?.text ?? null,
    };
  };
  const outgoing = [
    ...outlook.pastDueOut.map(row("out")),
    ...outlook.goingOut.map((one, index) => row("out")(one, outlook.pastDueOut.length + index)),
    ...balances.filter(({ money }) => money.minor > 0).map(partnerRow),
  ];
  const overdueCount = outlook.overdueIn.length + (outlook.moreOverdueIn ?? 0);
  const overdue: AvalonOutlookOverdueView | null =
    overdueCount === 0
      ? null
      : {
          count: overdueCount,
          note: AVALON_OUTLOOK.overdueIn(overdueCount),
          action: AVALON_OUTLOOK.overdueLink(overdueCount),
          open:
            overdueCount === 1 && outlook.overdueIn.length === 1
              ? { _tag: "record", key: outlook.overdueIn[0]!.key }
              : { _tag: "list", list: AVALON_OUTLOOK_MORE.overdue },
        };
  return {
    empty:
      outlook.expectedIn.length === 0 && outlook.expectedOut.length === 0 && overdueCount === 0,
    comingIn: avalonTotalsLines(outlook.expectedIn),
    goingOut: avalonTotalsLines(outlook.expectedOut),
    net: outlook.net.map((one) => avalonSignedText(one, false)),
    estimates,
    incoming: [
      ...outlook.comingIn.map(row("in")),
      ...balances.filter(({ money }) => money.minor < 0).map(partnerRow),
    ],
    outgoing,
    more: { incoming: outlook.moreComingIn, outgoing: outlook.moreGoingOut },
    overdue,
    notes: outlook.incomplete.length === 0 ? [] : [AVALON_OUTLOOK.short],
    runway: outlook.runway.map((one) => ({ currency: one.currency, text: avalonRunwayText(one) })),
    // Only who still needs a person named: every balance is already a row above.
    partners: (outlook.owedToPartners ?? [])
      .filter((one) => one.personId === null)
      .map((one) => ({
        id: one.personId ?? `address:${one.address ?? one.name}`,
        name: one.name,
        amount: avalonTotalsLines(one.owed).join(" + "),
        note:
          one.personId !== null
            ? AVALON_OUTLOOK.partnerNote(one.expenses, afterLabel(onLabel(one.oldest, now)))
            : one.address === null
              ? AVALON_OUTLOOK.nameless
              : AVALON_OUTLOOK.unmatched,
        match:
          one.personId === null
            ? { address: one.address, seen: { entries: one.entries ?? [], totals: one.owed } }
            : null,
      })),
    unsaid: (outlook.partnersUnsaid ?? []).map((one) => ({
      address: one.address,
      amount: avalonTotalsLines(one.total).join(" + "),
      expenses: one.expenses,
      note: AVALON_OUTLOOK.unsaidNote(one.expenses, afterLabel(onLabel(one.oldest, now))),
      seen: { entries: one.entries ?? [], totals: one.total },
    })),
  };
}

// Budgets

export interface AvalonBudgetView {
  readonly id: string;
  readonly label: string;
  /** "₹12,000 of ₹10,000". */
  readonly spent: string;
  /** "₹2,000 over", "₹0 left". */
  readonly standing: string;
  readonly status: AvalonMoneyBudget["status"];
  /** Spent as a share of the limit, 0 to 1, for a bar. */
  readonly share: number;
  readonly estimate: string | null;
  /** Spending on it in other currencies, which `spent` leaves out. */
  readonly notCounted: string | null;
  /** All of it in the home currency, at rates the company was paid at. */
  readonly about: string | null;
  readonly budget: AvalonMoneyBudget;
}

function avalonBudgetLabel(
  budget: Pick<AvalonMoneyBudget, "category" | "project">,
  expenses: Pick<AvalonListDefinition, "categoryLabels"> | null,
) {
  const project =
    budget.project === null
      ? null
      : // The host names a project only while it is there, as the Projects list does.
        ((budget.project.key === null ? null : budget.project.title) ??
        AVALON_BUDGETS.removedProject);
  const category = budget.category === null ? null : avalonCategoryLabel(budget.category, expenses);
  return [category, project].filter((part) => part !== null).join(" in ");
}

export function avalonBudgetsView(
  view: AvalonMoneyBudgets,
  expenses: Pick<AvalonListDefinition, "categoryLabels"> | null,
  rates: AvalonRates | null,
): ReadonlyArray<AvalonBudgetView> {
  const order = { over: 0, near: 1, ok: 2 } as const;
  return [...view.budgets]
    .map((budget) => {
      const left = budget.limit.minor - budget.spent.minor;
      const text = (minor: number) => avalonMoneyText({ minor, currency: budget.limit.currency });
      return {
        id: budget.budgetId,
        label: avalonBudgetLabel(budget, expenses),
        spent: AVALON_BUDGETS.of(avalonMoneyText(budget.spent), avalonMoneyText(budget.limit)),
        standing: left < 0 ? AVALON_BUDGETS.over(text(-left)) : AVALON_BUDGETS.left(text(left)),
        status: budget.status,
        share:
          budget.limit.minor <= 0
            ? 1
            : Math.max(0, Math.min(budget.spent.minor / budget.limit.minor, 1)),
        estimate: avalonEstimate(budget.limit, rates)?.text ?? null,
        notCounted:
          budget.notCounted === undefined || budget.notCounted.length === 0
            ? null
            : AVALON_BUDGETS.notCounted(
                budget.notCounted.map((one) => avalonMoneyText(one.spent)),
                budget.limit.currency,
              ),
        about: avalonMoneyAboutText(budget.about),
        budget,
      };
    })
    .sort((a, b) => order[a.status] - order[b.status]);
}

/** Budgets in a line: what is over or near first, else that all are within their limits. */
export function avalonBudgetsSummary(
  views: ReadonlyArray<Pick<AvalonBudgetView, "status">>,
): string {
  const over = views.filter((one) => one.status === "over").length;
  const near = views.filter((one) => one.status === "near").length;
  if (over + near === 0)
    return views.length === 1 ? "1 within its limit" : `${views.length} within their limits`;
  return [over === 0 ? null : `${over} over`, near === 0 ? null : `${near} near the limit`]
    .filter((part) => part !== null)
    .join(", ");
}

export interface AvalonBudgetDraft {
  readonly category: string | null;
  /** The project with its name, which a project past the first page can only bring itself. */
  readonly project: AvalonWorkRef | null;
  readonly limit: string;
}

/** The category row's value: "Every category" only beside a project, which makes it a budget. */
export const avalonBudgetCategoryShown = (
  draft: AvalonBudgetDraft,
  label: (category: string) => string,
) =>
  draft.category !== null
    ? label(draft.category)
    : draft.project === null
      ? AVALON_BUDGETS.pickCategory
      : AVALON_BUDGETS.anyCategory;

export const avalonBudgetDraftOf = (budget: AvalonMoneyBudget | null): AvalonBudgetDraft => ({
  category: budget?.category ?? null,
  project:
    !budget?.project?.key || budget.project.title === null
      ? null
      : { key: budget.project.key, title: budget.project.title },
  limit: budget === null ? "" : avalonMoneyText(budget.limit),
});

/** A budget as the host takes it, or why it can't be set yet. */
export function avalonBudgetInput(
  orgId: AvalonOrgId,
  draft: AvalonBudgetDraft,
  homeCurrency: string,
  clientRequestId: string,
):
  | { readonly ok: true; readonly input: AvalonMoneyBudgetSetInput }
  | { readonly ok: false; readonly problem: string } {
  if (draft.category === null && draft.project === null)
    return { ok: false, problem: AVALON_BUDGETS.needsTarget };
  const limit = avalonParseMoney(draft.limit, homeCurrency);
  if (limit === null || limit.minor <= 0) return { ok: false, problem: AVALON_BUDGETS.needsLimit };
  return {
    ok: true,
    input: {
      orgId,
      category: draft.category,
      project: draft.project?.key ?? null,
      currency: limit.currency,
      limitMinor: limit.minor,
      clientRequestId,
    },
  };
}

/** Removing one: the same target and currency with no limit. */
export const avalonBudgetRemoval = (
  orgId: AvalonOrgId,
  budget: AvalonMoneyBudget,
  clientRequestId: string,
): AvalonMoneyBudgetSetInput | null =>
  budget.project !== null && budget.project.key === null
    ? null
    : {
        orgId,
        category: budget.category,
        project: budget.project?.key ?? null,
        currency: budget.limit.currency,
        limitMinor: null,
        clientRequestId,
      };

// Quotes

export const AVALON_QUOTES_LIST = "quotes";
export type AvalonQuoteState = keyof typeof AVALON_QUOTES.states;

/** A quote's standing: a sent one past its valid-until day has expired; a void one was declined. */
export function avalonQuoteState(
  record: Pick<AvalonRecord, "state" | "dueAt">,
  now: Date,
): AvalonQuoteState {
  switch (record.state) {
    case "done":
      return "accepted";
    case "dropped":
      return "declined";
    case "waiting":
      return record.dueAt !== null && Date.parse(record.dueAt) < now.getTime() ? "expired" : "sent";
    default:
      return "draft";
  }
}

export interface AvalonQuoteRowView {
  readonly key: AvalonRecordKey;
  readonly number: string;
  readonly party: string;
  readonly title: string;
  readonly amount: string | null;
  readonly estimate: string | null;
  readonly state: AvalonQuoteState;
  readonly stateLabel: string;
  readonly when: string | null;
}

export function avalonQuoteRow(
  record: AvalonRecord,
  rates: AvalonRates | null,
  now: Date,
): AvalonQuoteRowView {
  const state = avalonQuoteState(record, now);
  const until = record.dueAt === null ? null : avalonWorkDueLabel(record.dueAt.slice(0, 10), now);
  return {
    key: record.key,
    number: avalonRecordName(record.key, record.fields?.number),
    party: avalonBilledName(record) ?? AVALON_QUOTES.noClient,
    title: record.title,
    amount: record.amount === undefined ? null : avalonMoneyText(record.amount),
    estimate:
      record.amount === undefined ? null : (avalonEstimate(record.amount, rates)?.text ?? null),
    state,
    stateLabel: avalonSuggestionText(record, AVALON_QUOTES.states[state]),
    when:
      until === null
        ? null
        : state === "expired"
          ? AVALON_QUOTES.expiredOn(until)
          : state === "sent"
            ? avalonQuoteLeft(record.dueAt!, now, null)
            : state === "draft"
              ? AVALON_QUOTES.validUntil(until)
              : null,
  };
}

/** What the owner may do on a quote now: each way in with its way back. */
/** Open quotes in a line: how many, and how many of them have expired. */
export function avalonQuotesSummary(
  rows: ReadonlyArray<Pick<AvalonQuoteRowView, "state">>,
  total: number | null,
): string {
  const open = Math.max(total ?? 0, rows.length);
  if (open === 0) return AVALON_QUOTES.noneOpen.replace(/\.$/, "");
  const expired = rows.filter((one) => one.state === "expired").length;
  return `${open} open${expired === 0 ? "" : `, ${expired} expired`}`;
}

const INVOICE_KEY = /^INV-\d+$/;

/** The invoice made from this quote, which the host links back to it; null until there is one. */
export function avalonQuoteInvoice(
  links: ReadonlyArray<AvalonRecordLink>,
  created: AvalonRecordKey | null = null,
) {
  for (const link of links)
    if (link.kind === "record" && link.record !== undefined && INVOICE_KEY.test(link.record.key))
      return { key: link.record.key, number: link.number ?? null };
  return created === null ? null : { key: created, number: null };
}

/** A quote invoiced once offers its invoice, not another one. */
export function avalonQuoteActions(
  state: AvalonQuoteState,
  numbered: boolean,
  invoiced = false,
  /** The company's sections: a quote opened by its link while they're off makes no invoice. */
  shell?: AvalonShell | null,
) {
  return {
    send: state === "draft" && numbered,
    makeInvoice: state !== "declined" && !invoiced && avalonSectionOn(shell, "invoices"),
    accept: state === "draft" || state === "sent" || state === "expired",
    decline: state !== "declined" && state !== "accepted",
    unaccept: state === "accepted",
    undecline: state === "declined",
  };
}

// Invoice and quote lines

export interface AvalonLineDraft {
  readonly description: string;
  readonly sac: string;
  readonly quantity: string;
  readonly unit: string;
  readonly rate: string;
  readonly taxRate: string;
}

export const AVALON_EMPTY_LINE: AvalonLineDraft = {
  description: "",
  sac: "",
  quantity: "1",
  unit: "",
  rate: "",
  taxRate: "",
};

export const avalonLineDrafts = (
  lines: ReadonlyArray<AvalonDocumentLine> | null,
): AvalonLineDraft[] =>
  (lines ?? []).map((line) => ({
    description: line.description,
    sac: line.sac ?? "",
    quantity: line.quantity,
    unit: line.unit ?? "",
    rate: line.rate,
    taxRate: line.taxRate ?? "",
  }));

const QUANTITY = /^\d{1,9}(\.\d{1,3})?$/;
export const AVALON_TAX_RATE = /^(?:100|\d{1,2}(?:\.\d{1,3})?)$/;

/**
 * Lines as the template takes them, or the first problem. Rows left wholly empty are dropped; none
 * at all bills the entry's own amount as one line.
 */
export function avalonLinesInput(
  drafts: ReadonlyArray<AvalonLineDraft>,
  currency: string,
  options?: { readonly tax?: boolean; readonly keepStoredTax?: boolean },
):
  | { readonly ok: true; readonly lines: ReadonlyArray<AvalonDocumentLine> | null }
  | { readonly ok: false; readonly problem: string } {
  const tax = options?.tax !== false;
  const filled = drafts.filter(
    (one) =>
      one.description.trim() !== "" ||
      one.sac.trim() !== "" ||
      one.rate.trim() !== "" ||
      (tax && one.taxRate.trim() !== ""),
  );
  const lines: AvalonDocumentLine[] = [];
  for (const [index, draft] of filled.entries()) {
    const row = index + 1;
    const description = draft.description.trim().replace(/\s+/g, " ");
    if (description === "") return { ok: false, problem: AVALON_LINES.noDescription(row) };
    const sac = draft.sac.replace(/\s+/g, "");
    if (sac !== "" && !isSac(sac)) return { ok: false, problem: AVALON_LINES.badSac(row) };
    const quantity = draft.quantity.trim();
    if (!QUANTITY.test(quantity) || !/[1-9]/.test(quantity))
      return { ok: false, problem: AVALON_LINES.badQuantity(row) };
    const rate: AvalonMoney | null = avalonParseMoney(draft.rate, currency);
    if (rate === null) return { ok: false, problem: AVALON_LINES.badRate(row) };
    if (rate.currency !== currency) return { ok: false, problem: AVALON_LINES.mixed };
    const taxRate = tax ? draft.taxRate.trim() : options?.keepStoredTax ? draft.taxRate : "";
    if (taxRate !== "" && !AVALON_TAX_RATE.test(taxRate))
      return { ok: false, problem: AVALON_LINES.badTax(row) };
    const unit = draft.unit.trim().slice(0, 20);
    lines.push({
      description: description.slice(0, 300),
      sac: sac === "" ? null : sac,
      quantity,
      ...(unit === "" ? {} : { unit }),
      rate: avalonMoneyText(rate, true),
      ...(taxRate === "" ? {} : { taxRate }),
    });
  }
  return { ok: true, lines: lines.length === 0 ? null : lines };
}
