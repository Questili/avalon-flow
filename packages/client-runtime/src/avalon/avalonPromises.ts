// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import { msg } from "gt-i18n";
import { isCalendarDay, avalonAgreementParts, avalonWhenFormat } from "@t3tools/contracts";

import { avalonCivilDay, AVALON_DAY_MS } from "./avalonDays.ts";
import { avalonWorkRow, type AvalonWorkNames, type AvalonWorkRowView } from "./avalonWork.ts";
import type {
  AvalonChatId,
  AvalonChatPromise,
  AvalonChatPromisesInput,
  AvalonDealPage,
  AvalonMessageId,
  AvalonPartyPage,
  AvalonPromiseFrom,
  AvalonRecord,
} from "@t3tools/contracts";

/**
 * Promises both ways (obligations): the "Promised" mark, where one was made, a deal's Promises,
 * and a client's Contract dates line. Web and phone draw these words; the host decides the facts.
 */

export function avalonChatPromiseFilters(
  from: AvalonChatPromise["state"],
  to: AvalonChatPromise["state"],
) {
  const filters = new Set<AvalonChatPromisesInput["result"]>([from, to]);
  if (filters.has("done") || filters.has("dropped")) filters.add("both");
  return filters;
}

export const AVALON_PROMISES = {
  mark: "Promised",
  title: "Promises",
  add: "Add",
  question: msg("What did you agree?"),
  example: msg("I’ll send the proof Friday. They’ll send the logos Monday."),
  clarify: msg("Say who will do what, one sentence per promise."),
  audience: msg("Recorded promises are visible to people with access to this deal."),
  saveDraft: msg("Keep draft"),
  oursShort: "We promised",
  theirsShort: "They owe",
  none: "No promises on this deal yet.",
  what: "What",
  by: "By",
  where: "Where it was promised",
  wherePlaceholder: "At the site visit",
  save: msg("Record promises"),
  failed: "Couldn't add that promise.",
  contract: "Contract dates",
  noticeDays: "Notice days",
  noticeDaysHint: "Days before it renews to end or change it",
  noticeDaysProblem: "Say a whole number of days, 1 to 730.",
} as const;

const dateFormat = () => avalonWhenFormat("date");

/** "From chat, 20 Nov", "From a meeting, 18 Nov", "From a mail, 19 Nov", or the typed words. */
export function avalonPromiseFromText(from: AvalonPromiseFrom): string {
  if (from.kind === "note") return from.note ?? "";
  const where =
    from.kind === "chat" ? "From chat" : from.kind === "meeting" ? "From a meeting" : "From a mail";
  return from.at === undefined ? where : `${where}, ${dateFormat().format(new Date(from.at))}`;
}

export interface AvalonPromiseView {
  /** "From chat, 20 Nov"; null when it doesn't say where. */
  readonly from: string | null;
  /** The message to open, where the reader may; else the words only. */
  readonly open: { readonly chatId: AvalonChatId; readonly messageId: AvalonMessageId } | null;
}

/** A row's promise: null for anything that isn't one. */
export function avalonPromiseOf(
  record: Pick<AvalonRecord, "category" | "from">,
): AvalonPromiseView | null {
  if (record.category !== "obligation") return null;
  const from = record.from;
  if (from === undefined) return { from: null, open: null };
  return {
    from: avalonPromiseFromText(from) || null,
    open:
      from.chatId === undefined || from.messageId === undefined
        ? null
        : { chatId: from.chatId, messageId: from.messageId },
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A calendar day as written, with no zone in it: "1 Mar". */
const calendarDay = (day: string) => {
  const [, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month! - 1]}`;
};

/** The Contract dates line: "Renews 1 Mar · notice by 31 Dec", amber within the heads-up. */
export function avalonContractLine(
  contract: AvalonPartyPage["contract"],
): { readonly text: string; readonly soon: boolean } | null {
  if (contract === undefined) return null;
  return {
    text: [
      `Renews ${calendarDay(contract.renewsOn)}`,
      contract.noticeBy === undefined ? null : `notice by ${calendarDay(contract.noticeBy)}`,
    ]
      .filter((part) => part !== null)
      .join(" · "),
    soon: contract.soon === true,
  };
}

/** "30" as the project form holds it: a whole number of days, 1 to 730, or empty for none. */
export function avalonNoticeDays(text: string): number | null | { readonly problem: string } {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const days = Number(trimmed);
  return /^\d+$/.test(trimmed) && days >= 1 && days <= 730
    ? days
    : { problem: AVALON_PROMISES.noticeDaysProblem };
}

export interface AvalonDealPromisesView {
  readonly ours: ReadonlyArray<AvalonWorkRowView & { readonly promise: AvalonPromiseView | null }>;
  readonly theirs: ReadonlyArray<
    AvalonWorkRowView & { readonly promise: AvalonPromiseView | null }
  >;
}

/** A deal's Promises: ours, then theirs, each as the host ordered them. Null from older hosts. */
export function avalonDealPromises(
  page: Pick<AvalonDealPage, "promises" | "deal">,
  names: AvalonWorkNames,
  now: Date,
): AvalonDealPromisesView | null {
  if (page.promises === undefined) return null;
  const party = { key: page.deal.party.key, title: page.deal.party.title };
  const row = (record: AvalonRecord) => ({
    ...avalonWorkRow(record, names, now, { party, project: null, sided: true }),
    promise: avalonPromiseOf(record),
  });
  return {
    ours: page.promises.filter((one) => one.side === "ours").map(row),
    theirs: page.promises.filter((one) => one.side === "theirs").map(row),
  };
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Preview exactly the per-promise source and day that will be saved. */
export function avalonDealAgreements(text: string, client: string, now: Date, zone: string | null) {
  const today = avalonCivilDay(now, zone);
  return avalonAgreementParts(text, client).map(({ side, words, title, when }) => {
    const index = when === null ? -1 : weekdays.indexOf(when);
    const days =
      when === "today"
        ? 0
        : when === "tomorrow"
          ? 1
          : index === -1
            ? null
            : (index - today.getUTCDay() + 7) % 7;
    const day =
      days !== null
        ? new Date(today.getTime() + days * AVALON_DAY_MS).toISOString().slice(0, 10)
        : when !== null && isCalendarDay(when)
          ? when
          : null;
    return {
      side,
      from: words,
      title: when !== null && day === null ? words : title,
      ...(day === null ? {} : { dueAt: day, dueAllDay: true }),
    };
  });
}
