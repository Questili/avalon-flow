// oxlint-disable effecttsgo/global-date -- Pure view helpers format host times and local days for React render, outside an Effect runtime.
import {
  avalonCurrency,
  AVALON_PROMISE_SENSES,
  AVALON_PULSE_URGENT,
  type AvalonDay,
  type AvalonGoal,
  type AvalonPulseAside,
  type AvalonPulseFact,
  type AvalonPulseScope,
  type AvalonPulseScreenRead,
  type AvalonRecordKey,
  type AvalonWorkPrincipal,
  formatAvalonWhen,
  avalonWhenParts,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";
import * as DateTime from "effect/DateTime";

import { avalonMoneyDraft, avalonMoneyText, avalonRecordName } from "./avalonLists.ts";
import { avalonAskName } from "./avalonAskRecord.ts";
import { AVALON_NEEDS_YOU_SHOWN, type AvalonNeedsYouRow } from "./avalonWorkHome.ts";
import { avalonFailure } from "./avalonAnswers.ts";
import { avalonIsDealKey } from "./avalonDeals.ts";
import { avalonMoneyAboutText } from "./avalonMoneyAnswers.ts";
import { avalonMidSentence, avalonWorkName, type AvalonWorkNames } from "./avalonWork.ts";

/**
 * "Needs attention": what Avalon worked out needs someone, on the screens it is about. One model for
 * web and mobile: which facts a screen shows, how a row reads, and the three answers to it.
 */

export const AVALON_ATTENTION = {
  title: "Needs attention",
  gotIt: "I've got it",
  later: "Later",
  laterTomorrow: "Tomorrow",
  laterMonday: "Monday",
  laterWeek: "A week",
  pickDay: msg("Pick a day"),
  laterTitle: msg("Remind me on"),
  notNeeded: msg("Dismiss reminder"),
  handled: msg("Snoozed and handled"),
  undo: "Undo",
  resumeTeam: msg("Resume for everyone"),
  /** A screen reader's name for one row's Undo among several. */
  undoFor: (title: string) => `Undo ${title}`,
  ask: (name: string) => `Ask ${name}`,
  setAsideTitle: msg("Snooze for me until"),
  setAsideDay: "Until this day",
  untilLifted: msg("Until I lift it"),
  setAsideSave: msg("Set aside"),
  cancel: "Cancel",
  failed: "Couldn't save that.",
  whatsNext: "What's next?",
  notNow: "Not now",
  menu: (title: string) => `Snooze or dismiss reminder for ${title}`,
} as const;

/** "Not now" on a deal with no next step: its own hold, this many days. */
const AVALON_NOT_NOW_DAYS = 14;

/** Where a row opens: the entry itself, Money, or nowhere of its own (ask the agent instead). */
export type AvalonAttentionOpen =
  | { readonly type: "record"; readonly key: AvalonRecordKey }
  | { readonly type: "money" }
  | { readonly type: "none" };

export interface AvalonAttentionRow {
  readonly id: string;
  readonly factKey: string;
  readonly title: string;
  readonly detail: string;
  /** The project or client it is about, when the screen isn't already that one. */
  readonly about: string | null;
  /** A date is missed or money is owed now, not only soon. */
  readonly urgent: boolean;
  readonly open: AvalonAttentionOpen;
  /** The agent that should act, for "Ask"; null when it is a person's or the owner's. */
  readonly agentId: string | null;
  /** What "Ask" puts in the chat, so the agent knows what it is about. */
  readonly askDraft: string;
  /** In the Handled list: who has it, until when, or that it is not needed. */
  readonly handled: string | null;
  readonly undoHandled?: NonNullable<AvalonPulseFact["handled"]>;
  /** About money: Tasks counts these in one row that opens Money, which lists them. */
  readonly money: boolean;
  /** The record it is about, which Later holds in the set-aside store; null when it is not a record. */
  readonly record: AvalonRecordKey | null;
  /** A deal with no next step: "What's next?" opens it, "Not now" holds it for 14 days. */
  readonly whatsNext: AvalonRecordKey | null;
}

/** "N more … not listed": the quiet last line of a group, opening the full list where one exists. */
export interface AvalonAttentionMore {
  readonly id: string;
  readonly text: string;
  readonly open: AvalonAttentionOpen;
}

/** A record set aside, one row in Handled whatever it covers, with its Undo when it is yours. */
export interface AvalonAsideRow {
  readonly id: string;
  readonly record: AvalonRecordKey;
  readonly title: string;
  /** "Set aside until 17 Dec · by Finance, on your word". */
  readonly detail: string;
  readonly liftable: boolean;
  readonly canResumeTeam?: true;
}

/** Which facts a screen is about: the whole company, one project, one client, or Money. */
export type AvalonAttentionScope =
  | { readonly type: "all" }
  | { readonly type: "project"; readonly key: AvalonRecordKey }
  | { readonly type: "client"; readonly key: AvalonRecordKey }
  | { readonly type: "money" };

const URGENT = AVALON_PULSE_URGENT;

/** Open facts Needs you asks for: the rows it shows before "See all", and some to spare. */
export const AVALON_NEEDS_YOU_PAGE = 8;

import { AVALON_DEAL_SENSES, AVALON_ENTRY_SENSES } from "./avalonOpenCounts.ts";

/**
 * What the host says of each list entry that is late, due today or off its check, by its key, in
 * the fact's own words, for its row and its page. Empty from a host older than list sections.
 */
export function avalonEntryFacts(
  read: AvalonPulseScreenRead | null | undefined,
): ReadonlyMap<string, ReadonlyArray<string>> {
  const byKey = new Map<string, Array<string>>();
  for (const fact of read?.facts ?? []) {
    if (!AVALON_ENTRY_SENSES.has(fact.sense) || fact.subject.kind !== "record") continue;
    const lines = byKey.get(fact.subject.key) ?? [];
    lines.push(avalonPlainDates(fact.consequence));
    byKey.set(fact.subject.key, lines);
  }
  return byKey;
}

/** A client's own matters, and its tasks that are late or due. */
const CLIENT_MATTERS = new Set<AvalonPulseFact["sense"]>([
  ...AVALON_DEAL_SENSES,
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
  ...AVALON_PROMISE_SENSES,
]);

/** The host's filter for a scope: what it sends covers what `inScope` keeps. */
export const avalonPulseScopeOf = (scope: AvalonAttentionScope): AvalonPulseScope =>
  scope.type === "project"
    ? { project: scope.key }
    : scope.type === "client"
      ? { client: scope.key }
      : scope.type === "money"
        ? { family: "money" }
        : {};

const inScope = (fact: AvalonPulseFact, scope: AvalonAttentionScope) => {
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

const openOf = (fact: AvalonPulseFact): AvalonAttentionOpen =>
  fact.family === "goals" || fact.subject.kind === "budget" || fact.subject.kind === "bank"
    ? { type: "money" }
    : fact.subject.kind === "record"
      ? { type: "record", key: fact.subject.key }
      : { type: "none" };

const dayLabel = (at: DateTime.Utc, now: Date, zone?: string | null) =>
  shortDay(todayIn(new Date(DateTime.toEpochMillis(at)), zone ?? null), now);

const handledText = (
  fact: AvalonPulseFact,
  names: ReadonlyMap<string, string>,
  now: Date,
  zone?: string | null,
) => {
  const handled = fact.handled;
  if (handled === null) return null;
  const by = avalonWorkName(handled.by, { people: names, agents: names });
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
export function avalonPlainDates(text: string): string {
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

function avalonAttentionRow(
  fact: AvalonPulseFact,
  input: {
    readonly scope: AvalonAttentionScope;
    readonly zone?: string | null;
    readonly names: ReadonlyMap<string, string>;
    readonly now: Date;
  },
): AvalonAttentionRow {
  const { subject, scope } = fact;
  const label =
    subject.kind === "record"
      ? `${avalonAskName(subject.key, subject.number)} ${subject.title}`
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
    detail: avalonPlainDates(fact.consequence),
    about:
      [
        subject.kind === "record" && !namedProject
          ? avalonRecordName(subject.key, subject.number)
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
      fact.sense === "deal_no_next_step" &&
      subject.kind === "record" &&
      avalonIsDealKey(subject.key)
        ? subject.key
        : null,
  };
}

/** How a hold reads: until when, who set it and on whose word. */
function avalonAsideText(
  aside: AvalonPulseAside,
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
  const name = (who: AvalonWorkPrincipal) =>
    avalonMidSentence(avalonWorkName(who, { people: names, agents: names }));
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
  aside: AvalonPulseAside,
  names: ReadonlyMap<string, string>,
  now: Date,
  zone?: string | null,
): AvalonAsideRow => ({
  id: `aside:${aside.mine ? "mine" : "company"}:${aside.record.key}`,
  record: aside.record.key,
  title: aside.record.title,
  detail: avalonAsideText(aside, names, now, zone),
  liftable: aside.liftable,
  ...(aside.canResumeTeam ? { canResumeTeam: true as const } : {}),
});

/** The hold on this record itself, for one quiet line on its own page; null when none. */
export function avalonAsideOf(
  read: AvalonPulseScreenRead | null,
  key: AvalonRecordKey,
  input: {
    readonly names: ReadonlyMap<string, string>;
    readonly now: Date;
    readonly zone?: string | null;
  },
): AvalonAsideRow | null {
  const matches = read?.setAside?.filter((one) => one.record.key === key);
  const aside = matches?.find((one) => one.mine) ?? matches?.[0];
  return aside === undefined ? null : asideRow(aside, input.names, input.now, input.zone);
}

/**
 * What a screen shows: the open facts in its scope, most urgent first, and the ones someone
 * handled, for the Handled list and its Undo. Null while nothing has been read.
 */
export function avalonAttention(
  read: AvalonPulseScreenRead | null,
  input: {
    readonly scope: AvalonAttentionScope;
    readonly zone?: string | null;
    readonly names: ReadonlyMap<string, string>;
    readonly now: Date;
  },
): {
  readonly open: ReadonlyArray<AvalonAttentionRow>;
  readonly handled: ReadonlyArray<AvalonAttentionRow>;
  /** What is set aside here, one row per record; a fact under one is not in `handled`. */
  readonly asides: ReadonlyArray<AvalonAsideRow>;
  /** The facts those cover: not drawn, but what they are about is answered. */
  readonly held: ReadonlyArray<AvalonAttentionRow>;
  /** What the host counted past its cap, drawn last and needing nothing. */
  readonly more: ReadonlyArray<AvalonAttentionMore>;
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
  const rows = (list: ReadonlyArray<AvalonPulseFact>) =>
    [...list]
      .sort((a, b) => Number(URGENT.has(b.sense)) - Number(URGENT.has(a.sense)))
      .map((fact) => avalonAttentionRow(fact, input));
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

/** The way back on Tasks, even after the last reminder leaves the list or on another device. */
export function avalonTaskReminders(
  read: AvalonPulseScreenRead | null,
  names: AvalonWorkNames,
  now: Date,
) {
  const personal = read?.setAside?.filter((aside) => aside.mine || aside.canResumeTeam) ?? [];
  const facts =
    read?.facts.filter(
      (fact) =>
        fact.handled?.by._tag === "person" &&
        fact.handled.by.personId === names.me &&
        fact.aside === undefined &&
        (AVALON_DEAL_SENSES.has(fact.sense) ||
          AVALON_ENTRY_SENSES.has(fact.sense) ||
          fact.sense === "mail_gap" ||
          fact.sense === "mail_sender_checks"),
    ) ?? [];
  if (!read || (facts.length === 0 && personal.length === 0)) return null;
  const { handled, asides } = avalonAttention(
    { ...read, facts, setAside: personal },
    {
      scope: { type: "all" },
      names: new Map([...names.agents, ...names.people]),
      now,
      zone: names.zone,
    },
  );
  return { rows: handled, asides };
}

/**
 * Tasks shows what isn't money row by row, and money as one count that opens Money. From a paged
 * read (`outline`), `hidden` counts the open rows past the page.
 */
export function avalonTasksAttention(
  open: ReadonlyArray<AvalonAttentionRow>,
  read?: AvalonPulseScreenRead | null,
): {
  readonly rows: ReadonlyArray<AvalonAttentionRow>;
  readonly hidden: number;
  readonly money: number;
  readonly moneyRow: AvalonNeedsYouRow | null;
} {
  const outline = read?.outline;
  const rows = open.filter((row) => !row.money);
  const money = outline?.money ?? open.filter((row) => row.money).length;
  const late = outline?.moneyUrgent ?? open.some((row) => row.money && row.urgent);
  return {
    rows,
    hidden: outline === undefined ? 0 : Math.max(0, outline.open - outline.money - rows.length),
    money,
    moneyRow:
      money === 0
        ? null
        : {
            id: "attention:money",
            kind: "money",
            title: "Money",
            detail: money === 1 ? "1 thing needs attention" : `${money} things need attention`,
            late,
            open: { type: "money" },
            count: money,
          },
  };
}

export { avalonAttentionShown } from "./avalonOpenCounts.ts";

/**
 * What a tap on an answer leaves to say: nothing once it went through, and nothing when the fact
 * is no longer current, since it is already sorted (`avalonFailure`'s "gone").
 */
export function avalonAttentionProblem(failure: unknown | null): string | null {
  if (failure === null) return null;
  const said = avalonFailure(failure, AVALON_ATTENTION.failed);
  return said.kind === "gone" ? null : said.text;
}

/** The badge on Tasks: what needs attention and nobody has in hand yet. */
export const avalonAttentionCount = (read: AvalonPulseScreenRead | null) =>
  read === null
    ? 0
    : (read.outline?.open ??
      read.facts.filter((fact) => fact.handled === null && fact.sense !== "sense_overflow").length);

/** The badge's text: nothing at zero, and "99+" past what fits. */
export const avalonAttentionBadge = (count: number) =>
  count === 0 ? null : count > 99 ? "99+" : String(count);

/**
 * "Needs you" on Tasks is fed by both: what needs attention, then what it showed before without
 * the tasks and the overdue-money row the attention rows already cover.
 */
export function avalonNeedsYouBeside(
  rows: ReadonlyArray<AvalonNeedsYouRow>,
  { open, handled, held }: ReturnType<typeof avalonAttention>,
  read?: AvalonPulseScreenRead | null,
): ReadonlyArray<AvalonNeedsYouRow> {
  // Something already answered stays answered here too, not back as a plain row.
  const attention = [...open, ...handled, ...held];
  const outline = read?.outline;
  const covered = new Set<string>(
    outline?.records ??
      attention.flatMap((row) => (row.open.type === "record" ? [row.open.key] : [])),
  );
  const money =
    outline?.invoiceOverdue ?? attention.some((row) => row.factKey.startsWith("invoice_overdue:"));
  return rows.filter(
    (row) =>
      !(row.open.type === "task" && covered.has(row.open.key)) &&
      !(money && row.id === "money:overdue"),
  );
}

/**
 * The block over Tasks, the owner's and a co-owner's only: company-wide things, never drawing a
 * task the list already shows under "On me", which carries its own mark, though it counts it.
 * Null when nothing is in it.
 */
export function avalonTasksBlock(input: {
  readonly ownerLevel: boolean;
  /** The keys the list shows under "On me". */
  readonly onMe: ReadonlySet<string>;
  readonly attention: ReadonlyArray<AvalonAttentionRow>;
  readonly needs: ReadonlyArray<AvalonNeedsYouRow>;
  /** Open facts past the page read, counted by the host. */
  readonly hidden: number;
  /** Answered rows, kept for their Undo until the read lets them go. */
  readonly handled: number;
  /** After "See all": every row, not the first few. */
  readonly expanded: boolean;
}): {
  readonly attention: ReadonlyArray<AvalonAttentionRow>;
  readonly needs: ReadonlyArray<AvalonNeedsYouRow>;
  /**
   * Every thing, as the Tasks badge counts them, the ones under "On me" included: Money's row is
   * as many as it says.
   */
  readonly total: number;
  /** Of `total`, the things drawn under "On me" below rather than here. */
  readonly onMe: number;
  /** Whether rows sit past the first few, so "See all" has something to show. */
  readonly more: boolean;
} | null {
  if (!input.ownerLevel) return null;
  const attention = input.attention.filter(
    (row) => !(row.open.type === "record" && input.onMe.has(row.open.key)),
  );
  const needs = input.needs.filter(
    (row) => !(row.open.type === "task" && input.onMe.has(row.open.key)),
  );
  if (attention.length === 0 && needs.length === 0 && input.handled === 0) return null;
  const rows = attention.length + needs.length + input.hidden;
  const onMe = input.attention.length - attention.length + input.needs.length - needs.length;
  const total =
    rows +
    onMe +
    input.needs.reduce((sum, row) => sum + (row.asking == null ? (row.count ?? 1) : 0) - 1, 0);
  // The rows it shows, so the list below keeps every task the block doesn't. A money row leads,
  // so a long run of attention rows never hides it.
  // What waits on the viewer is never cut: it lists what the sidebar's "Waiting on you" lists.
  const limit = input.expanded ? rows : AVALON_NEEDS_YOU_SHOWN;
  const lead = needs[0]?.id === "attention:money" ? 1 : 0;
  const waiting = needs.filter((row) => row.kind === "waiting");
  const room = Math.max(0, limit - lead - waiting.length);
  const shownAttention = attention.slice(0, room);
  const rest = new Set(
    needs
      .slice(lead)
      .filter((row) => row.kind !== "waiting")
      .slice(0, Math.max(0, room - shownAttention.length)),
  );
  return {
    attention: shownAttention,
    needs: needs.filter((row, index) => index < lead || row.kind === "waiting" || rest.has(row)),
    total,
    onMe,
    more: rows > Math.max(AVALON_NEEDS_YOU_SHOWN, lead + waiting.length),
  };
}

/**
 * The badge on Tasks, each thing once: for the owner and a co-owner what needs attention; for
 * anyone else their own late and due-today tasks, the ones "On me" marks.
 */
export const avalonTasksBadgeCount = (input: {
  readonly ownerLevel: boolean;
  readonly attention: AvalonPulseScreenRead | null;
  readonly mineDue: ReadonlyArray<unknown> | null;
}) => (input.ownerLevel ? avalonAttentionCount(input.attention) : (input.mineDue?.length ?? 0));

const pad = (value: number) => String(value).padStart(2, "0");
const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Today on `zone`'s calendar, the company's, else on this device. */
const todayIn = (now: Date, zone: string | null) => {
  if (zone === null) return dayOf(now);
  try {
    return avalonWhenParts(now, zone).isoDay;
  } catch {
    return dayOf(now);
  }
};

// The company's calendar is the one the server checks a set-aside day against.
const companyToday = (now: Date, zone: string | null) => {
  const [year, month, date] = todayIn(now, zone).split("-").map(Number);
  return new Date(Date.UTC(year!, month! - 1, date!));
};
const companyDay = (today: Date, days: number) =>
  new Date(today.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** The existing host call an attention answer makes: hold the record, or mark the fact handled. */
type AvalonAttentionCall =
  | {
      readonly kind: "aside";
      readonly record: AvalonRecordKey;
      readonly until?: AvalonDay;
      readonly factKey: string;
    }
  | {
      readonly kind: "handle";
      readonly factKey: string;
      readonly action: "got_it" | "not_a_problem";
      readonly until?: AvalonDay;
    };

type AvalonLaterPresetId = "tomorrow" | "monday" | "week";

type AvalonLaterChoice =
  | {
      readonly id: AvalonLaterPresetId;
      readonly label: string;
      readonly until: AvalonDay;
      readonly call: AvalonAttentionCall;
    }
  | {
      readonly id: "pick_day";
      readonly label: string;
      /** True when the row has a record, so "Until I lift it" works alongside a chosen day. */
      readonly allowUntilLifted: boolean;
      readonly callForDay: (until?: AvalonDay) => AvalonAttentionCall | null;
    };

interface AvalonAttentionMenu {
  readonly later: {
    readonly label: string;
    readonly choices: ReadonlyArray<AvalonLaterChoice>;
  };
  readonly notNeeded: {
    readonly label: string;
    readonly call: AvalonAttentionCall;
  };
}

/** "Later"'s preset days, as the days the host hides a row until. */
function avalonLaterDays(now: Date, zone: string | null) {
  const today = companyToday(now, zone);
  const toMonday = (8 - today.getUTCDay()) % 7 || 7;
  return [
    { id: "tomorrow" as const, label: AVALON_ATTENTION.laterTomorrow, until: companyDay(today, 1) },
    {
      id: "monday" as const,
      label: AVALON_ATTENTION.laterMonday,
      until: companyDay(today, toMonday),
    },
    { id: "week" as const, label: AVALON_ATTENTION.laterWeek, until: companyDay(today, 7) },
  ] as const;
}

/** The day "Not now" holds a deal with no next step until. */
export const avalonNotNowUntil = (now: Date, zone: string | null = null) =>
  companyDay(companyToday(now, zone), AVALON_NOT_NOW_DAYS);
export const avalonNotNowLabel = (now: Date, zone: string | null) =>
  `${AVALON_ATTENTION.notNow} · ${shortDay(avalonNotNowUntil(now, zone), now)}`;

/** "I've got it": claims the fact for its default window. */
export const avalonGotItCall = (row: Pick<AvalonAttentionRow, "factKey">): AvalonAttentionCall => ({
  kind: "handle",
  factKey: row.factKey,
  action: "got_it",
});

/** "Not now" on a deal with no next step: holds the deal for 14 days in the set-aside store. */
export const avalonNotNowCall = (
  row: Pick<AvalonAttentionRow, "factKey" | "whatsNext">,
  now: Date,
  zone: string | null = null,
): AvalonAttentionCall | null =>
  row.whatsNext === null
    ? null
    : {
        kind: "aside",
        record: row.whatsNext,
        until: avalonNotNowUntil(now, zone),
        factKey: row.factKey,
      };

/** "Later" for a day (or until lifted on a record): set-aside for records, got_it otherwise. */
function avalonAttentionLaterCall(
  row: Pick<AvalonAttentionRow, "factKey" | "record">,
  until?: AvalonDay,
): AvalonAttentionCall | null {
  if (row.record !== null)
    return {
      kind: "aside",
      record: row.record,
      ...(until === undefined ? {} : { until }),
      factKey: row.factKey,
    };
  if (until === undefined) return null;
  return { kind: "handle", factKey: row.factKey, action: "got_it", until };
}

/** One menu model for web and phone: "Later" (presets + Pick a day) and "Not needed". */
export function avalonAttentionMenu(
  row: Pick<AvalonAttentionRow, "factKey" | "record">,
  now: Date,
  zone: string | null = null,
  resolve: M = mSource,
): AvalonAttentionMenu {
  return {
    later: {
      label: resolve(msg("Later · just for me")),
      choices: [
        ...avalonLaterDays(now, zone).map((choice) => ({
          id: choice.id,
          label: `${choice.label} · ${shortDay(choice.until, now)}`,
          until: choice.until,
          call: avalonAttentionLaterCall(row, choice.until)!,
        })),
        {
          id: "pick_day",
          label: resolve(AVALON_ATTENTION.pickDay),
          allowUntilLifted: row.record !== null,
          callForDay: (until?: AvalonDay) => avalonAttentionLaterCall(row, until),
        },
      ],
    },
    notNeeded: {
      label: resolve(AVALON_ATTENTION.notNeeded),
      call: { kind: "handle", factKey: row.factKey, action: "not_a_problem" },
    },
  };
}

/** Labels for the "Pick a day" dialog/picker, matching whether the row holds a record. */
export function avalonPickDayCopy(allowUntilLifted: boolean, resolve: M = mSource) {
  return allowUntilLifted
    ? {
        title: resolve(AVALON_ATTENTION.setAsideTitle),
        save: resolve(AVALON_ATTENTION.setAsideSave),
        untilLifted: resolve(AVALON_ATTENTION.untilLifted),
      }
    : {
        title: resolve(AVALON_ATTENTION.laterTitle),
        save: AVALON_ATTENTION.later,
        untilLifted: null,
      };
}

/** Runs a mapped attention call against the client's handle/aside runner. */
export function runAvalonAttentionCall(
  handler: {
    readonly aside: (
      record: AvalonRecordKey,
      action: "set" | "lift",
      until?: AvalonDay,
      factKey?: string,
    ) => unknown;
    readonly send: (
      factKey: string,
      action: "got_it" | "not_a_problem" | "undo" | "set_aside",
      until?: AvalonDay,
    ) => unknown;
  },
  call: AvalonAttentionCall | null,
) {
  if (call === null) return;
  if (call.kind === "aside") void handler.aside(call.record, "set", call.until, call.factKey);
  else void handler.send(call.factKey, call.action, call.until);
}

/** "Pick a day": the first day it may be set to (tomorrow) and the day it starts on. */
export function avalonSetAsideDays(now: Date, zone: string | null = null) {
  const today = companyToday(now, zone);
  return { min: companyDay(today, 1), initial: companyDay(today, 30) } as const;
}

// Goals

export const AVALON_GOALS = {
  unitPlaceholder: "For example: hires",
  saveFailed: "Couldn't save the goal.",
  title: msg("Goals"),
  add: "Add goal",
  edit: "Edit goal",
  name: "Name",
  measure: "Measures",
  target: "Target",
  current: "Now at",
  unit: "Counts",
  startsOn: "From",
  dueOn: "By",
  save: "Save",
  reached: "Mark reached",
  remove: "Remove goal",
  behind: "Behind",
  onTrack: "On track",
  reachedLabel: msg("Reached"),
  /** "+ €768 not counted in this USD goal". */
  notCounted: (amounts: ReadonlyArray<string>, currency: string) =>
    `+ ${amounts.join(" and ")} not counted in this ${currency} goal`,
  measures: {
    revenue_received: "Money received",
    clients_won: "Clients won",
    tasks_done: "Tasks done",
    manual: "A number we update",
  } satisfies Record<AvalonGoal["measure"], string>,
} as const;

export interface AvalonGoalView {
  readonly key: AvalonRecordKey;
  readonly title: string;
  /** "₹12,00,000 of ₹40,00,000". */
  readonly figure: string;
  /** "By 31 Mar · ₹18,00,000 expected by now". */
  readonly detail: string;
  /** 0 to 1, for the bar. */
  readonly progress: number;
  /** Where the straight line stands, 0 to 1, marked on the bar. */
  readonly pace: number;
  readonly status: "behind" | "on_track" | "reached";
  /** Money received in other currencies, which `figure` leaves out. */
  readonly notCounted: string | null;
  /** All of it in the home currency, at rates the company was paid at. */
  readonly about: string | null;
}

/** A goal's figure rounded to whole units of its currency, as its decimals say. */
const wholeUnits = (minor: number, currency: string) => {
  const unit = 10 ** avalonCurrency(currency).decimals;
  return Math.round(minor / unit) * unit;
};
const figureOf = (goal: AvalonGoal, value: number, withUnit = true) =>
  goal.currency === undefined
    ? `${Math.round(value)}${goal.unit === undefined || !withUnit ? "" : ` ${goal.unit}`}`
    : avalonMoneyText({ minor: wholeUnits(value, goal.currency), currency: goal.currency });

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const shortDay = (day: string, now: Date) => {
  const [year, month, date] = day.split("-").map(Number);
  return formatAvalonWhen(
    new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1),
    year === now.getFullYear() ? "date" : "dateYear",
  );
};

export function avalonGoalView(goal: AvalonGoal, now: Date): AvalonGoalView {
  const reached = goal.state === "done" || goal.current >= goal.target;
  return {
    key: goal.key,
    title: goal.title,
    figure: `${figureOf(goal, goal.current, false)} of ${figureOf(goal, goal.target)}`,
    detail: [
      goal.dueOn === null ? null : `By ${shortDay(goal.dueOn, now)}`,
      reached || goal.dueOn === null
        ? null
        : `${figureOf(goal, goal.expected, false)} expected by now`,
    ]
      .filter((part) => part !== null)
      .join(" · "),
    progress: clamp(goal.current / goal.target),
    pace: clamp(goal.expected / goal.target),
    status: reached ? "reached" : goal.behind ? "behind" : "on_track",
    notCounted:
      goal.notCounted === undefined || goal.notCounted.length === 0 || goal.currency === undefined
        ? null
        : AVALON_GOALS.notCounted(
            goal.notCounted.map((one) => avalonMoneyText(one.received)),
            goal.currency,
          ),
    about: avalonMoneyAboutText(goal.about),
  };
}

/** Goals in a line: how many are behind, else how many are reached or on track. */
export function avalonGoalsSummary(views: ReadonlyArray<Pick<AvalonGoalView, "status">>): string {
  const count = (status: AvalonGoalView["status"]) =>
    views.filter((one) => one.status === status).length;
  return [
    count("behind") === 0 ? null : `${count("behind")} behind`,
    count("on_track") === 0 ? null : `${count("on_track")} on track`,
    count("reached") === 0 ? null : `${count("reached")} reached`,
  ]
    .filter((part) => part !== null)
    .join(", ");
}

/** A goal as its edit sheet starts: the figures as a person would type them, days in `zone`. */
export function avalonGoalDraft(goal: AvalonGoal | null, now: Date, zone: string | null = null) {
  const today = todayIn(now, zone);
  const [year, month, date] = today.split("-").map(Number);
  if (goal === null)
    return {
      title: "",
      measure: "revenue_received" as AvalonGoal["measure"],
      target: "",
      current: "",
      unit: "",
      startsOn: today,
      dueOn: dayOf(new Date(year ?? 1970, (month ?? 1) - 1 + 3, date ?? 1)),
    };
  return {
    title: goal.title,
    measure: goal.measure,
    target:
      goal.currency === undefined
        ? String(goal.target)
        : avalonMoneyDraft({ minor: goal.target, currency: goal.currency }, goal.currency),
    current: goal.measure === "manual" ? String(goal.current) : "",
    unit: goal.unit ?? "",
    startsOn: goal.startsOn,
    dueOn: goal.dueOn ?? today,
  };
}
export type AvalonGoalDraft = ReturnType<typeof avalonGoalDraft>;
