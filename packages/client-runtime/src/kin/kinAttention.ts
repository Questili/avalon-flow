// oxlint-disable effecttsgo/global-date -- Pure view helpers format host times and local days for React render, outside an Effect runtime.
import {
  KIN_PROMISE_SENSES,
  KIN_PULSE_URGENT,
  type KinPulseAside,
  type KinPulseFact,
  type KinPulseScreenRead,
  type KinRecordKey,
  type KinWorkPrincipal,
  formatKinWhen,
  kinWhenParts,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { kinRecordName } from "./kinLists.ts";
import { kinAskName } from "./kinAskRecord.ts";
import { kinIsDealKey } from "./kinDeals.ts";
import { kinMidSentence, kinWorkName } from "./kinWork.ts";

/** Where a row opens: the entry itself, Money, or nowhere of its own (ask the agent instead). */
export type KinAttentionOpen =
  | { readonly type: "record"; readonly key: KinRecordKey }
  | { readonly type: "money" }
  | { readonly type: "none" };

export interface KinAttentionRow {
  readonly id: string;
  readonly factKey: string;
  readonly title: string;
  readonly detail: string;
  /** The project or client it is about, when the screen isn't already that one. */
  readonly about: string | null;
  /** A date is missed or money is owed now, not only soon. */
  readonly urgent: boolean;
  readonly open: KinAttentionOpen;
  /** The agent that should act, for "Ask"; null when it is a person's or the owner's. */
  readonly agentId: string | null;
  /** What "Ask" puts in the chat, so the agent knows what it is about. */
  readonly askDraft: string;
  /** In the Handled list: who has it, until when, or that it is not needed. */
  readonly handled: string | null;
  readonly undoHandled?: NonNullable<KinPulseFact["handled"]>;
  /** About money: Tasks counts these in one row that opens Money, which lists them. */
  readonly money: boolean;
  /** The record it is about, which Later holds in the set-aside store; null when it is not a record. */
  readonly record: KinRecordKey | null;
  /** A deal with no next step: "What's next?" opens it, "Not now" holds it for 14 days. */
  readonly whatsNext: KinRecordKey | null;
}

/** "N more … not listed": the quiet last line of a group, opening the full list where one exists. */
export interface KinAttentionMore {
  readonly id: string;
  readonly text: string;
  readonly open: KinAttentionOpen;
}

/** A record set aside, one row in Handled whatever it covers, with its Undo when it is yours. */
export interface KinAsideRow {
  readonly id: string;
  readonly record: KinRecordKey;
  readonly title: string;
  /** "Set aside until 17 Dec · by Finance, on your word". */
  readonly detail: string;
  readonly liftable: boolean;
  readonly canResumeTeam?: true;
}

/** Which facts a screen is about: the whole company, one project, one client, or Money. */
export type KinAttentionScope =
  | { readonly type: "all" }
  | { readonly type: "project"; readonly key: KinRecordKey }
  | { readonly type: "client"; readonly key: KinRecordKey }
  | { readonly type: "money" };

const URGENT = KIN_PULSE_URGENT;

import { KIN_DEAL_SENSES } from "./kinOpenCounts.ts";

/** A client's own matters, and its tasks that are late or due. */
const CLIENT_MATTERS = new Set<KinPulseFact["sense"]>([
  ...KIN_DEAL_SENSES,
  "task_late",
  "task_due_soon",
  "client_cold",
  "client_quiet",
  "client_waiting_on_us",
  "theirs_late",
  "quote_unanswered",
  "invoice_overdue",
  "retainer_due",
  "renewal_due",
  ...KIN_PROMISE_SENSES,
]);

const inScope = (fact: KinPulseFact, scope: KinAttentionScope) => {
  switch (scope.type) {
    case "all":
      return true;
    case "project":
      return fact.scope.projectKey === scope.key;
    case "client":
      return fact.scope.clientKey === scope.key && CLIENT_MATTERS.has(fact.sense);
    case "money":
      // Goals sit above it on Money with their own bars; Tasks keeps their answers.
      return fact.family === "money";
  }
};

const openOf = (fact: KinPulseFact): KinAttentionOpen =>
  fact.family === "goals" || fact.subject.kind === "budget" || fact.subject.kind === "bank"
    ? { type: "money" }
    : fact.subject.kind === "record"
      ? { type: "record", key: fact.subject.key }
      : { type: "none" };

const dayLabel = (at: DateTime.Utc, now: Date, zone?: string | null) =>
  shortDay(todayIn(new Date(DateTime.toEpochMillis(at)), zone ?? null), now);

const handledText = (
  fact: KinPulseFact,
  names: ReadonlyMap<string, string>,
  now: Date,
  zone?: string | null,
) => {
  const handled = fact.handled;
  if (handled === null) return null;
  const by = kinWorkName(handled.by, { people: names, agents: names });
  return handled.until === null
    ? `Reminder dismissed by ${by}`
    : `Reminder paused until ${dayLabel(handled.until, now, zone)} · ${by}`;
};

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

/** The host words its facts for agents, with ISO days; a person reads "Nov 12" and "November". */
export function kinPlainDates(text: string): string {
  return text
    .replace(/ \((\d{4}-\d{2}-\d{2})\)/g, "")
    .replace(
      /\b(\d{4})-(\d{2})-(\d{2})\b/g,
      (_, _year, month: string, day: string) =>
        `${MONTHS[Number(month) - 1]?.slice(0, 3) ?? month} ${Number(day)}`,
    )
    .replace(
      /\b(\d{4})-(\d{2})\b/g,
      (_, _year, month: string) => MONTHS[Number(month) - 1] ?? month,
    );
}

function kinAttentionRow(
  fact: KinPulseFact,
  input: {
    readonly scope: KinAttentionScope;
    readonly zone?: string | null;
    readonly names: ReadonlyMap<string, string>;
    readonly now: Date;
  },
): KinAttentionRow {
  const { subject, scope } = fact;
  const label =
    subject.kind === "record"
      ? `${kinAskName(subject.key, subject.number)} ${subject.title}`
      : subject.title;
  // A renewal already names the project. Money still needs the number on invoices and quotes.
  const namedProject =
    input.scope.type === "money" && subject.kind === "record" && subject.key === scope.projectKey;
  const where = [
    input.scope.type === "project" ? null : (scope.projectTitle ?? null),
    input.scope.type === "client" || input.scope.type === "project"
      ? null
      : (scope.clientTitle ?? scope.billTo ?? null),
  ].filter((part) => part !== null && part !== subject.title);
  return {
    id: fact.key,
    factKey: fact.key,
    title: subject.title,
    detail: kinPlainDates(fact.consequence),
    about:
      [
        subject.kind === "record" && !namedProject
          ? kinRecordName(subject.key, subject.number)
          : null,
        ...where,
      ]
        .filter((part) => part !== null)
        .join(" · ") || null,
    urgent: URGENT.has(fact.sense),
    open: openOf(fact),
    agentId: fact.actor._tag === "agent" ? fact.actor.agentId : null,
    askDraft: `About ${label}: ${fact.consequence} `,
    handled: handledText(fact, input.names, input.now, input.zone),
    ...(fact.handled === null ? {} : { undoHandled: fact.handled }),
    money: fact.family === "money",
    record: subject.kind === "record" ? subject.key : null,
    whatsNext:
      fact.sense === "deal_no_next_step" && subject.kind === "record" && kinIsDealKey(subject.key)
        ? subject.key
        : null,
  };
}

/** How a hold reads: until when, who set it and on whose word. */
function kinAsideText(
  aside: KinPulseAside,
  names: ReadonlyMap<string, string>,
  now: Date,
  zone?: string | null,
): string {
  if (aside.mine && aside.byYou)
    return aside.until === null
      ? "Snoozed for you until you undo"
      : `Snoozed for you until ${dayLabel(aside.until, now, zone)}`;
  const until =
    aside.until === null
      ? "Set aside until lifted"
      : `Set aside until ${dayLabel(aside.until, now, zone)}`;
  const name = (who: KinWorkPrincipal) =>
    kinMidSentence(kinWorkName(who, { people: names, agents: names }));
  const by = aside.byYou ? "by you" : `by ${name(aside.by)}`;
  const word = aside.yourWord
    ? ", on your word"
    : aside.onWordOf === null ||
        aside.onWordOf === (aside.by._tag === "person" ? aside.by.personId : null)
      ? ""
      : `, on ${name({ _tag: "person", personId: aside.onWordOf })}'s word`;
  return `${until} · ${by}${word}`;
}

const asideRow = (
  aside: KinPulseAside,
  names: ReadonlyMap<string, string>,
  now: Date,
  zone?: string | null,
): KinAsideRow => ({
  id: `aside:${aside.mine ? "mine" : "company"}:${aside.record.key}`,
  record: aside.record.key,
  title: aside.record.title,
  detail: kinAsideText(aside, names, now, zone),
  liftable: aside.liftable,
  ...(aside.canResumeTeam ? { canResumeTeam: true as const } : {}),
});

/**
 * What a screen shows: the open facts in its scope, most urgent first, and the ones someone
 * handled, for the Handled list and its Undo. Null while nothing has been read.
 */
export function kinAttention(
  read: KinPulseScreenRead | null,
  input: {
    readonly scope: KinAttentionScope;
    readonly zone?: string | null;
    readonly names: ReadonlyMap<string, string>;
    readonly now: Date;
  },
): {
  readonly open: ReadonlyArray<KinAttentionRow>;
  readonly handled: ReadonlyArray<KinAttentionRow>;
  /** What is set aside here, one row per record; a fact under one is not in `handled`. */
  readonly asides: ReadonlyArray<KinAsideRow>;
  /** The facts those cover: not drawn, but what they are about is answered. */
  readonly held: ReadonlyArray<KinAttentionRow>;
  /** What the host counted past its cap, drawn last and needing nothing. */
  readonly more: ReadonlyArray<KinAttentionMore>;
} {
  if (read === null) return { open: [], handled: [], asides: [], held: [], more: [] };
  const scoped = read.facts.filter((fact) => inScope(fact, input.scope));
  const facts = scoped.filter((fact) => fact.sense !== "sense_overflow");
  const covering = new Set(facts.flatMap((fact) => (fact.aside ? [fact.aside.record.key] : [])));
  const scopeKey =
    input.scope.type === "client" || input.scope.type === "project" ? input.scope.key : null;
  const asides = (read.setAside ?? [])
    .filter(
      (aside) =>
        input.scope.type === "all" ||
        aside.record.key === scopeKey ||
        covering.has(aside.record.key),
    )
    .map((aside) => asideRow(aside, input.names, input.now, input.zone));
  const rows = (list: ReadonlyArray<KinPulseFact>) =>
    [...list]
      .sort((a, b) => Number(URGENT.has(b.sense)) - Number(URGENT.has(a.sense)))
      .map((fact) => kinAttentionRow(fact, input));
  // An older host sends no list of holds: its held facts stay rows of their own.
  const listed = new Set((read.setAside ?? []).map((aside) => aside.record.key));
  return {
    open: rows(facts.filter((fact) => fact.handled === null)),
    handled: rows(
      facts.filter(
        (fact) =>
          fact.handled !== null && (fact.aside === undefined || !listed.has(fact.aside.record.key)),
      ),
    ),
    asides,
    held: rows(
      facts.filter((fact) => fact.aside !== undefined && listed.has(fact.aside.record.key)),
    ),
    more: scoped
      .filter((fact) => fact.sense === "sense_overflow")
      .map((fact) => ({
        id: fact.key,
        text: fact.subject.title,
        open: fact.family === "money" ? { type: "money" as const } : { type: "none" as const },
      })),
  };
}

/** The badge's text: nothing at zero, and "99+" past what fits. */
export const kinAttentionBadge = (count: number) =>
  count === 0 ? null : count > 99 ? "99+" : String(count);

const pad = (value: number) => String(value).padStart(2, "0");
const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Today on `zone`'s calendar, the company's, else on this device. */
const todayIn = (now: Date, zone: string | null) => {
  if (zone === null) return dayOf(now);
  try {
    return kinWhenParts(now, zone).isoDay;
  } catch {
    return dayOf(now);
  }
};
const shortDay = (day: string, now: Date) => {
  const [year, month, date] = day.split("-").map(Number);
  return formatKinWhen(
    new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1),
    year === now.getFullYear() ? "date" : "dateYear",
  );
};
