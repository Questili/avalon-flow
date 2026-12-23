import type { AvalonMoneyTotals } from "@t3tools/contracts";

import { AVALON_CREATE_CHIEF_LABEL } from "./avalonNavCopy.ts";
import { AVALON_SUGGESTION_NOTE, avalonTotalsText } from "./avalonLists.ts";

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

/** Which agent to ask about money: one whose name or domain says so, else the front door. */
export function avalonMoneyAgent<
  Lead extends { readonly name: string; readonly domain: string; readonly retired?: unknown },
>(leads: ReadonlyArray<Lead>): Lead | null {
  const live = leads.filter((lead) => lead.retired === undefined);
  const named = (pattern: RegExp) =>
    live.find((lead) => pattern.test(`${lead.name} ${lead.domain}`));
  return named(/financ|account|money|books/i) ?? named(/chief/i) ?? live[0] ?? null;
}
