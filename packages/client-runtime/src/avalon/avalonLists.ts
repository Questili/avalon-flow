import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type { AvalonListDefinition } from "@t3tools/contracts/avalonFinance";
import type { AvalonMoney } from "@t3tools/contracts/avalonMoney";
import type { AvalonListGroupBy } from "@t3tools/contracts/avalonWork";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";

import { squashAtomCommandFailure, type AtomCommandResult } from "../state/runtime.ts";
import { AVALON_OFFLINE_NOT_SENT, avalonFailure } from "./avalonAnswers.ts";
import { isAvalonChatError } from "./avalonWork.ts";

export const AVALON_LISTS = {
  goneDetail: msg("It's no longer shared with you, or it's in another company."),
  title: "Lists",
  search: msg("Search this list"),
  /** A list opened from a Money figure: only what the figure counted. */
  kept: "Counted in Money",
  loadFailed: "Couldn't load your lists",
  none: {
    title: "No lists yet",
    detail:
      "Ask an agent to start tracking something: expenses, invoices, renewals, equipment, anything with a name and a few details.",
  },
  ask: "Ask an agent to start one",
  askMessage: "Start tracking ",
  archived: "Put away",
  all: msg("All"),
  late: msg("Overdue"),
  expired: "Expired",
  noClient: "No client",
  billed: "Billed",
  accepted: "Accepted",
  moneyIn: "Money in",
  net: "Net",
  owed: "Still owed",
  received: "Received",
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
    takeBack: "Take back",
    takenBack: "Taken back",
    left: msg("Still owed"),
    received: "Received",
    status: msg("Status"),
    askChange: "Ask an agent to change this",
    title: "Title",
    edit: msg("Edit"),
    save: msg("Save"),
    none: msg("None"),
    addFile: "Add a file",
    removeFile: "Remove",
    amountPlaceholder: "Amount, and its currency if it isn't yours",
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
    team: "The team works on this list",
    archive: "Put this list away",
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

/** An exact amount: "₹4,20,000", with paise only when there are some unless `paise` keeps them. */
export const avalonMoneyText = (money: AvalonMoney, paise = false) =>
  formatAvalonMoney(money.minor, money.currency, { cents: paise ? "always" : "some", minus: "−" });

const readableCategory = (category: string) => {
  const [first] = category;
  return first === undefined ? "" : first.toUpperCase() + category.slice(first.length);
};

/** A category as its list labels it, else its key with an initial capital. */
export const avalonCategoryLabel = (
  category: string,
  def?: Pick<AvalonListDefinition, "categoryLabels"> | null,
) => def?.categoryLabels?.[category] ?? readableCategory(category);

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

const AVALON_AMOUNT_SLIP = {
  far: (list: string, largest: string) =>
    `That is far above anything in ${list} so far (the largest is ${largest}). Save it anyway?`,
  empty: (list: string) => `That is far above what ${list} holds so far. Save it anyway?`,
  save: "Save anyway",
};

/** The line a form asks when the host found its amount far above its list; null for other errors. */
function avalonAmountSlipLine(error: unknown): string | null {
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
