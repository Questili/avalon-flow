import type {
  AvalonChartSpec,
  AvalonListDefinition,
  AvalonListId,
  AvalonMoneySummary,
  AvalonMoneyTotals,
  AvalonRecordKey,
  AvalonShell,
} from "@t3tools/contracts";

import { mSource, msg, type M, type Msg } from "gt-i18n";
import { avalonBilledName } from "./avalonBillTo.ts";
import { AVALON_CREATE_CHIEF_LABEL } from "./avalonNavCopy.ts";
import {
  AVALON_LIST_DEFAULT_FILTER,
  AVALON_MONEY_NOTHING,
  AVALON_SUGGESTED,
  AVALON_SUGGESTION_NOTE,
  avalonCategoryLabel,
  avalonFinancialYearLabel,
  avalonFinancialYearMonths,
  avalonFinancialYearPeriod,
  avalonMonthLabel,
  avalonMonthPeriod,
  avalonMoneyText,
  avalonTotalsLines,
  avalonTotalsText,
  avalonListChips,
  type AvalonListChip,
  type AvalonListFilter,
} from "./avalonLists.ts";
import { avalonCount } from "./avalonCount.ts";
import { avalonSectionNamed } from "./avalonShell.ts";

/**
 * The Money part of Work: what is owed to us, what came in and went out, and the year so far.
 * Every figure is the host's own, per currency, and says which entries are behind it.
 */

export const AVALON_MONEY = {
  title: "Money",
  loadFailed: "Couldn't load Money",
  owed: "Owed to us",
  overdue: "Overdue",
  toPay: "To pay",
  dueSoon: "Due within 7 days",
  late: (count: number) => `${count} late`,
  byClient: "Who owes us",
  noClient: "No client",
  nothingOwed: "Nobody owes you anything right now.",
  received: "Received",
  tdsDeducted: "Tax withheld",
  spent: "Spent",
  byCategory: "Spent by category",
  uncategorised: "No category",
  year: "This financial year",
  months: "The last 12 months",
  upcoming: "Coming-up dates",
  upcomingCount: (count: number) =>
    count === 0 ? null : count === 1 ? "1 in the next 30 days" : `${count} in the next 30 days`,
  /** "₹2,50,000 in · ₹1,63,485 out". */
  monthSummary: (received: ReadonlyArray<string>, spent: ReadonlyArray<string>) =>
    `${received.join(" and ")} in · ${spent.join(" and ")} out`,
  add: "Add",
  newQuote: "Ask for a quote",
  rates: "Exchange rates",
  nothingUpcoming: "Nothing is due in the next 30 days.",
  allDates: "All dates",
  suggested: "Suggested by your agents",
  suggestedNote: AVALON_SUGGESTION_NOTE,
  /** Past the newest shown, the rest of one list's suggestions: "12 more in Invoices". */
  suggestedMore: (count: number, listName: string) => `${count} more in ${listName}`,
  /** Past the clients a screen is sent, the rest, loaded on a tap. */
  clientsMore: (count: number) => (count === 1 ? "1 more client" : `${count} more clients`),
  clientsFewer: "Show fewer",
  lists: "Lists",
  clients: "Clients",
  none: {
    title: "Nothing is tracked here yet",
    detail:
      "Once an agent keeps your expenses and invoices, this shows who owes you, what came in and what went out.",
  },
  ask: "Ask an agent to start tracking expenses",
  /** Before the first agent exists, the way in is making one. */
  createChief: AVALON_CREATE_CHIEF_LABEL,
  askMessage: "Start tracking our expenses and invoices.",
  /** Every way Money is refused a teammate says this, whichever read is refused first. */
  onlyOwner: {
    title: "Money isn't on for you",
    detail:
      "Owners keep Money and decide who sees it. Ask one of them if you need something from it.",
  },
  /** A company made new records no money until its country is chosen (`countryNeeded`). */
  countryFirst: {
    title: "Choose your country",
    detail: "Choose your company's country first, so amounts, tax and dates read right.",
  },
  countryFirstMember: {
    title: "Not set up yet",
    detail: "An owner chooses the company's country first, so amounts, tax and dates read right.",
  },
  chooseCountry: "Open Company details",
  /** Cash in the bank, as one line, before Avalon has any statement or recorded money to show. */
  noBank: "No bank statement yet",
  /** The Expenses row's quiet line: "₹32,590 spent this month". */
  spentThisMonth: (totals: AvalonMoneyTotals) =>
    totals.length === 0
      ? "Nothing spent this month"
      : `${avalonTotalsText(totals)} spent this month`,
};

/** Bank balance leads Money Overview, followed by Owed and To look at. */
export const AVALON_MONEY_BLOCKS = [
  "ledgers",
  "bank",
  "owed",
  "look",
  "recent",
  "partners",
  "folds",
] as const;
export type AvalonMoneyBlock = (typeof AVALON_MONEY_BLOCKS)[number];

/** The lists the host's summary is built from. Everything else about a list is its definition. */
const INVOICES = "invoices";
const EXPENSES = "expenses";

/** The lists Money already opens from its own figures, which Work's Lists leaves out. */
export const avalonInMoney = (def: Pick<AvalonListDefinition, "list">): boolean =>
  def.list === INVOICES || def.list === EXPENSES || def.list === "quotes";

/** Avalon's own money lists keep their settings for the computer: the books are set up there. */
export const avalonListSettingsOnPhone = (def: Pick<AvalonListDefinition, "list" | "builtIn">) =>
  !def.builtIn && ![INVOICES, EXPENSES, "receipts", "quotes"].includes(def.list);

/** A list to open, already narrowed to the entries behind a figure. */
export interface AvalonListOpen {
  readonly list: AvalonListId;
  readonly filter: AvalonListFilter;
}

/** The unpaid invoices behind a balance, whether opened in Clients or Money. */
export function avalonOwedInvoicesFor(party: AvalonListFilter["party"]): AvalonListOpen {
  return {
    list: INVOICES,
    filter: {
      ...AVALON_LIST_DEFAULT_FILTER,
      kept: true,
      show: "waiting",
      party,
      noParty: party === null,
    },
  };
}

export interface AvalonMoneyFigure {
  readonly id: string;
  readonly label: string;
  /** One line per currency; a single "Nothing" with none. */
  readonly lines: ReadonlyArray<string>;
  /** "₹1,20,000 last month", "3 invoices". */
  readonly note: string | null;
  readonly late: boolean;
  /** Null when the list behind it isn't there to open. */
  readonly open: AvalonListOpen | null;
}

export interface AvalonMoneyClientView {
  readonly key: string;
  readonly name: string;
  readonly owed: ReadonlyArray<string>;
  /** "₹60,000 overdue by 45 days"; null with nothing overdue. */
  readonly overdue: string | null;
  readonly invoices: string;
  readonly open: AvalonListOpen | null;
}

export interface AvalonMoneyMonthView {
  readonly empty: boolean;
  readonly month: string;
  readonly label: string;
  readonly received: string;
  readonly spent: string;
  readonly openReceived: AvalonListOpen | null;
  readonly openSpent: AvalonListOpen | null;
}

export function avalonReportMonths(
  months: ReadonlyArray<AvalonMoneyMonthView>,
  expanded: boolean,
  resolve: M = mSource,
) {
  const active = months.filter((month) => !month.empty);
  const count = months.length - active.length;
  return {
    rows: expanded ? months : active,
    toggle:
      count === 0
        ? null
        : expanded
          ? resolve(msg("Hide empty months"))
          : count === 1
            ? resolve(msg("Show 1 month with no receipts or spending"))
            : resolve(msg`Show ${{ count }} months with no receipts or spending`),
  };
}

/** An entry an agent suggested, for the owner to keep or decline where Money shows it. */
export interface AvalonMoneySuggestionView {
  readonly key: AvalonRecordKey;
  readonly rev: number;
  readonly title: string;
  readonly amount: string | null;
  /** "INV-2 · Invoices · Suggested · Orbit Dental Care". */
  readonly line: string;
}

export interface AvalonMoneyView {
  readonly empty: boolean;
  /** Empty for a teammate, and from an older host. */
  readonly suggested: ReadonlyArray<AvalonMoneySuggestionView>;
  /** Each list holding more suggestions than are shown, opened on its suggestions. */
  readonly suggestedMore: ReadonlyArray<{ readonly label: string; readonly open: AvalonListOpen }>;
  readonly owed: AvalonMoneyFigure;
  readonly overdue: AvalonMoneyFigure;
  /** Kept To-pay expenses; null when there are none or from an older host. */
  readonly toPay: AvalonMoneyFigure | null;
  readonly dueSoon: AvalonMoneyFigure | null;
  readonly clients: ReadonlyArray<AvalonMoneyClientView>;
  /** The owing clients past those sent, as one row; null with none, and from an older host. */
  readonly clientsMore: string | null;
  /** "November 2026". */
  readonly monthLabel: string;
  readonly received: AvalonMoneyFigure;
  /** TDS clients deducted this month: it settled invoices, but no money came in. Null with none. */
  readonly tdsDeducted: AvalonMoneyFigure | null;
  readonly spent: AvalonMoneyFigure;
  readonly categories: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly amount: string;
    readonly open: AvalonListOpen | null;
  }>;
  /** "FY 2026–27, April to March", or "FY 2026, January to December". */
  readonly yearLabel: string;
  readonly yearReceived: AvalonMoneyFigure;
  readonly yearTdsDeducted: AvalonMoneyFigure | null;
  readonly yearSpent: AvalonMoneyFigure;
  /** One chart per currency that moved: amounts in different currencies never share an axis. */
  readonly charts: ReadonlyArray<AvalonChartSpec>;
  /** Newest first. */
  readonly months: ReadonlyArray<AvalonMoneyMonthView>;
  /** One row opening every expense, paid or not; null without an Expenses list. */
  readonly expenses: {
    readonly label: string;
    readonly summary: string;
    readonly open: AvalonListOpen;
  } | null;
}

const lines = (totals: AvalonMoneyTotals) =>
  totals.length === 0 ? [AVALON_MONEY_NOTHING] : avalonTotalsLines(totals);

/**
 * The Money summary as the screen shows it. `lists` says which figures have entries to open;
 * `shell` says Avalon's words about clients in the company's own name for them.
 */
export function avalonMoneyView(
  summary: AvalonMoneySummary,
  lists: ReadonlyArray<AvalonListDefinition>,
  shell?: AvalonShell | null,
): AvalonMoneyView {
  // An archived list's entries still count, so its figures still open it, marked archived.
  const has = (id: string) => lists.find((def) => def.list === id);
  const invoices = has(INVOICES);
  const expenses = has(EXPENSES);
  const open = (
    def: AvalonListDefinition | undefined,
    filter: Partial<AvalonListFilter>,
  ): AvalonListOpen | null =>
    def === undefined
      ? null
      : // Opened from a figure, the list holds exactly what the figure counted.
        { list: def.list, filter: { ...AVALON_LIST_DEFAULT_FILTER, kept: true, ...filter } };
  // Issued and not yet paid in full: the state the host counts as owed.
  const owing = { show: "waiting" as const };
  // Money out by the day it left the accounts: exactly what the host counts as spent.
  const spentIn = (spent: AvalonListFilter["spent"], category?: string | null) =>
    open(expenses, {
      show: "done",
      spent,
      ...(category === undefined ? {} : category === null ? { noCategory: true } : { category }),
    });
  const receivedIn = (paid: AvalonListFilter["paid"]) => open(invoices, { paid });
  const thisMonth = avalonMonthPeriod(summary.thisMonth);
  const yearStart = summary.financialYearStartMonth ?? 4;
  const year = avalonFinancialYearPeriod(summary.financialYear, yearStart);
  const currencies = [
    ...new Set(
      summary.series.flatMap((point) =>
        [...point.received, ...point.spent].map((money) => money.currency),
      ),
    ),
  ];
  const minorOf = (totals: AvalonMoneyTotals, currency: string) =>
    totals.find((money) => money.currency === currency)?.minor ?? 0;
  const nothing =
    summary.owed.invoices === 0 &&
    summary.toPay === undefined &&
    summary.upcomingTotal === 0 &&
    currencies.length === 0 &&
    summary.receivedThisFinancialYear.length === 0 &&
    summary.spentThisFinancialYear.length === 0 &&
    (summary.suggested ?? []).length === 0;
  const bills = summary.toPay;
  const openBills = open(expenses, { show: "open" });
  return {
    empty: nothing && !lists.some((def) => !def.builtIn),
    suggested: (summary.suggested ?? []).map(({ record, listName }) => ({
      key: record.key,
      rev: record.rev,
      title: record.title,
      amount: record.amount === undefined ? null : avalonMoneyText(record.amount),
      line: [record.key, listName, AVALON_SUGGESTED, avalonBilledName(record)]
        .filter((part) => part !== null)
        .join(" · "),
    })),
    suggestedMore: (summary.suggestedLists ?? []).flatMap(({ list, listName, count }) => {
      const shown = (summary.suggested ?? []).filter(({ record }) => record.list === list).length;
      return count > shown
        ? [
            {
              label: AVALON_MONEY.suggestedMore(count - shown, listName),
              open: { list, filter: { ...AVALON_LIST_DEFAULT_FILTER, kept: false } },
            },
          ]
        : [];
    }),
    owed: {
      id: "owed",
      label: AVALON_MONEY.owed,
      lines: lines(summary.owed.total),
      note: summary.owed.invoices === 0 ? null : avalonCount(summary.owed.invoices, "invoice"),
      late: false,
      open: open(invoices, owing),
    },
    overdue: {
      id: "overdue",
      label: AVALON_MONEY.overdue,
      lines: lines(summary.owed.overdue),
      note:
        summary.owed.overdueInvoices === 0
          ? null
          : avalonCount(summary.owed.overdueInvoices, "invoice"),
      late: summary.owed.overdueInvoices > 0,
      open: open(invoices, { ...owing, late: true }),
    },
    toPay:
      bills === undefined
        ? null
        : {
            id: "to-pay",
            label: AVALON_MONEY.toPay,
            lines: lines(bills.total),
            note: bills.bills === 0 ? null : avalonCount(bills.bills, "bill"),
            late: false,
            open: openBills,
          },
    dueSoon:
      bills === undefined
        ? null
        : {
            id: "due-soon",
            label: AVALON_MONEY.dueSoon,
            lines: lines(bills.dueSoon),
            note:
              bills.lateBills > 0
                ? AVALON_MONEY.late(bills.lateBills)
                : bills.dueSoonBills === 0
                  ? null
                  : avalonCount(bills.dueSoonBills, "bill"),
            late: bills.lateBills > 0,
            open: openBills,
          },
    clients: summary.owed.byClient.map((client) => ({
      key: client.party?.key ?? "none",
      // The no-client group names the typed names it holds, when the host sends them.
      name:
        client.party?.title ?? client.billTo ?? avalonSectionNamed(shell, AVALON_MONEY.noClient),
      owed: lines(client.owed),
      overdue:
        client.oldestOverdueDays === null
          ? null
          : `${avalonTotalsText(client.overdue)} overdue by ${avalonCount(client.oldestOverdueDays, "day")}`,
      invoices: avalonCount(client.invoices, "invoice"),
      open:
        invoices === undefined
          ? null
          : avalonOwedInvoicesFor(
              client.party === null ? null : { key: client.party.key, title: client.party.title },
            ),
    })),
    clientsMore:
      (summary.owed.byClientMore ?? 0) === 0
        ? null
        : avalonSectionNamed(shell, AVALON_MONEY.clientsMore(summary.owed.byClientMore ?? 0)),
    monthLabel: avalonMonthLabel(summary.thisMonth),
    received: {
      id: "received",
      label: AVALON_MONEY.received,
      lines: lines(summary.received.thisMonth),
      note: `${avalonTotalsText(summary.received.lastMonth)} last month`,
      late: false,
      open: receivedIn(thisMonth),
    },
    tdsDeducted:
      summary.tdsDeducted === undefined ||
      summary.tdsDeducted.thisMonth.length + summary.tdsDeducted.lastMonth.length === 0
        ? null
        : {
            id: "tds",
            label: AVALON_MONEY.tdsDeducted,
            lines: lines(summary.tdsDeducted.thisMonth),
            note: `${avalonTotalsText(summary.tdsDeducted.lastMonth)} last month`,
            late: false,
            open: null,
          },
    spent: {
      id: "spent",
      label: AVALON_MONEY.spent,
      lines: lines(summary.spent.thisMonth.total),
      note: `${avalonTotalsText(summary.spent.lastMonth.total)} last month`,
      late: false,
      open: spentIn(thisMonth),
    },
    categories: summary.spent.thisMonth.byCategory.map((row) => ({
      key: row.category ?? "",
      label:
        row.category === null
          ? AVALON_MONEY.uncategorised
          : avalonCategoryLabel(row.category, expenses),
      amount: avalonTotalsText(row.total),
      open: spentIn(thisMonth, row.category),
    })),
    yearLabel: `${avalonFinancialYearLabel(summary.financialYear)}, ${avalonFinancialYearMonths(yearStart)}`,
    yearReceived: {
      id: "year-received",
      label: AVALON_MONEY.received,
      lines: lines(summary.receivedThisFinancialYear),
      note: null,
      late: false,
      open: receivedIn(year),
    },
    yearTdsDeducted:
      summary.tdsDeductedThisFinancialYear === undefined ||
      summary.tdsDeductedThisFinancialYear.length === 0
        ? null
        : {
            id: "year-tds",
            label: AVALON_MONEY.tdsDeducted,
            lines: lines(summary.tdsDeductedThisFinancialYear),
            note: null,
            late: false,
            open: null,
          },
    yearSpent: {
      id: "year-spent",
      label: AVALON_MONEY.spent,
      lines: lines(summary.spentThisFinancialYear),
      note: null,
      late: false,
      open: spentIn(year),
    },
    charts: currencies.map((currency) => ({
      chart: "bar" as const,
      title: "Money in and out" as AvalonChartSpec["title"],
      caption: (currencies.length > 1
        ? `The last 12 months, ${currency} only`
        : "The last 12 months") as AvalonChartSpec["title"],
      unit: { kind: "money" as const, currency },
      labelType: "month" as const,
      labels: summary.series.map((point) => point.month),
      series: [
        {
          name: AVALON_MONEY.received,
          values: summary.series.map((point) => minorOf(point.received, currency)),
        },
        {
          name: AVALON_MONEY.spent,
          values: summary.series.map((point) => minorOf(point.spent, currency)),
        },
      ],
      comparison: null,
    })),
    months: [...summary.series].reverse().map((point) => {
      const period = avalonMonthPeriod(point.month);
      return {
        month: point.month,
        empty: point.received.length === 0 && point.spent.length === 0,
        label: avalonMonthLabel(point.month, true),
        received: avalonTotalsText(point.received, "–"),
        spent: avalonTotalsText(point.spent, "–"),
        openReceived: point.received.length === 0 ? null : receivedIn(period),
        openSpent: point.spent.length === 0 ? null : spentIn(period),
      };
    }),
    expenses:
      expenses === undefined
        ? null
        : {
            label: expenses.name,
            summary: AVALON_MONEY.spentThisMonth(summary.spent.thisMonth.total),
            // Unnarrowed, so a reload of its `?list=` link opens the same list.
            open: { list: expenses.list, filter: AVALON_LIST_DEFAULT_FILTER },
          },
  };
}

/** Work's one-line money headline: "₹2,10,000 owed to us · ₹60,000 overdue". Null with none. */
export function avalonMoneyHeadline(summary: AvalonMoneySummary): ReadonlyArray<string> {
  return [
    ...(summary.owed.total.length === 0
      ? []
      : [`${avalonTotalsText(summary.owed.total)} owed to us`]),
    ...(summary.owed.overdue.length === 0
      ? []
      : [`${avalonTotalsText(summary.owed.overdue)} overdue`]),
    ...(summary.received.thisMonth.length === 0
      ? []
      : [`${avalonTotalsText(summary.received.thisMonth)} received this month`]),
    ...(summary.spent.thisMonth.total.length === 0
      ? []
      : [`${avalonTotalsText(summary.spent.thisMonth.total)} spent this month`]),
  ];
}

/** Which agent to ask about money: one whose name or domain says so, else the front door. */
export function avalonMoneyAgent<
  Lead extends { readonly name: string; readonly domain: string; readonly retired?: unknown },
>(leads: ReadonlyArray<Lead>): Lead | null {
  const live = leads.filter((lead) => lead.retired === undefined);
  const named = (pattern: RegExp) =>
    live.find((lead) => pattern.test(`${lead.name} ${lead.domain}`));
  return named(/financ|account|money|books/i) ?? named(/chief/i) ?? live[0] ?? null;
}

/** The tabs Money's own lists open on, named for what a person looks for in each. */
const AVALON_MONEY_TABS = {
  owing: msg({ context: "money list tab: invoices still owed" })`Owing`,
  drafts: msg({ context: "money list tab: draft invoices" })`Drafts`,
  paid: msg({ context: "money list tab: paid entries" })`Paid`,
  waiting: msg("Awaiting acceptance"),
  accepted: msg({ context: "money list tab: accepted quotes" })`Accepted`,
  closed: msg({ context: "money list tab: quotes declined or void" })`Closed`,
  toPay: msg({ context: "money list tab: bills still to pay" })`To pay`,
  all: msg("All"),
} as const;

type MoneyTab = { readonly id: string; readonly label: string | Msg } & (
  | { readonly show: AvalonListFilter["show"] }
  | { readonly month: true }
);

const MONEY_TABS: Readonly<Record<string, ReadonlyArray<MoneyTab>>> = {
  invoices: [
    { id: "waiting", label: AVALON_MONEY_TABS.owing, show: "waiting" },
    { id: "open", label: AVALON_MONEY_TABS.drafts, show: "open" },
    { id: "done", label: AVALON_MONEY_TABS.paid, show: "done" },
    { id: "all", label: AVALON_MONEY_TABS.all, show: "all" },
  ],
  quotes: [
    { id: "waiting", label: AVALON_MONEY_TABS.waiting, show: "waiting" },
    { id: "done", label: AVALON_MONEY_TABS.accepted, show: "done" },
    { id: "dropped", label: AVALON_MONEY_TABS.closed, show: "dropped" },
    { id: "all", label: AVALON_MONEY_TABS.all, show: "all" },
  ],
  expenses: [
    { id: "open", label: AVALON_MONEY_TABS.toPay, show: "open" },
    { id: "month", label: "", month: true },
    { id: "all", label: AVALON_MONEY_TABS.all, show: "all" },
  ],
};

/**
 * Invoices, Quotes and Expenses open on Money's own few tabs (Owing / Drafts / Paid / All; To pay /
 * this month / All), each the same list request as today's status chips; null for any other list.
 * A narrowing no tab names, such as Overdue from Money's figure, keeps its own chip while it's on.
 * `month` is this month, `YYYY-MM`: its tab is what Money counts as spent in it.
 */
export function avalonMoneyListChips(
  def: AvalonListDefinition,
  filter: AvalonListFilter,
  month: string,
  resolve: M = mSource,
): ReadonlyArray<AvalonListChip> | null {
  const tabs = MONEY_TABS[def.list];
  if (tabs === undefined) return null;
  const period = avalonMonthPeriod(month);
  const unspent = def.list === "expenses" ? { spent: null } : {};
  const chips = tabs
    .filter(
      (tab) =>
        !("show" in tab) || tab.show === "all" || def.states.some((state) => state === tab.show),
    )
    .map((tab): AvalonListChip =>
      "month" in tab
        ? {
            id: tab.id,
            label: avalonMonthLabel(month).split(" ")[0]!,
            selected:
              !filter.late && filter.spent?.from === period.from && filter.spent.to === period.to,
            filter: { ...filter, show: "done", late: false, spent: period },
          }
        : {
            id: tab.id,
            label: resolve(tab.label),
            selected:
              !filter.late &&
              (def.list !== "expenses" || filter.spent === null) &&
              (tab.show === "all"
                ? filter.show === "all" || filter.show === "notClosed"
                : filter.show === tab.show),
            filter: { ...filter, show: tab.show, late: false, ...unspent },
          },
    );
  if (chips.some((chip) => chip.selected)) return chips;
  const other = avalonListChips(def, filter, resolve).find((chip) => chip.selected);
  return other === undefined ? chips : [...chips, other];
}
