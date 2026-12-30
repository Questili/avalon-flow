// oxlint-disable effecttsgo/global-date -- Pure view helpers format days and times for React render, outside an Effect runtime.
import { avalonNow } from "./avalonNow.ts";
import type { AvalonMessage, AvalonMessageWhen } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonProfile } from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { avalonWhenFormat, formatAvalonWhen, avalonWhenParts } from "@t3tools/contracts/avalonWhen";

import { avalonSameTimeZone, avalonZoneLabel } from "./avalonTimeZone.ts";

/** A person's leave on their profile: visible to teammates and agents, and the way back. */
export const AVALON_AWAY = {
  label: "Away",
  notAway: "Not away",
  back: "I'm back",
  /** In place of "I'm back" while the leave is still ahead. */
  remove: "Remove leave",
  mineHint:
    "Agents and teammates see when you're back and plan around it. Messages still arrive in chat.",
  theirHint: (name: string) =>
    `Agents and teammates see when ${name} is back and plan around it. Messages still arrive in chat.`,
  firstLabel: "First day",
  lastLabel: "Last day",
  save: "Save",
  /** Web's form submit: the action, beside "I'm back". */
  setSubmit: "Set away",
  saving: "Saving…",
  passed: "Pick today or a later last day.",
  beforeFirst: "The last day can't be before the first.",
  failed: "Couldn't save that.",
} as const;

const deviceZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

/** Today on `zone`'s calendar, as YYYY-MM-DD. */
const avalonDayIn = (now: Date, zone: string | null) => {
  try {
    return avalonWhenParts(now, zone ?? deviceZone()).isoDay;
  } catch {
    return now.toISOString().slice(0, 10);
  }
};

/** "Thu 19 Nov", or with its year when not this one. */
const avalonAwayDay = (day: string, now: Date = avalonNow()) => {
  const [year, month, date] = day.split("-").map(Number);
  const at = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, date ?? 1, 12));
  return formatAvalonWhen(at, year === now.getFullYear() ? "day" : "dayYear", {
    zone: "UTC",
  }).replace(/,/g, "");
};

const dayPlus = (day: string, days: number) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + days))
    .toISOString()
    .slice(0, 10);
};

/** "14–15 Jan", "14 Jan" or "30 Jan – 2 Feb", with the year when not this one. */
const avalonLeaveDays = (first: string, last: string, now: Date) => {
  const format = avalonWhenFormat(
    last.slice(0, 4) === String(now.getFullYear()) ? "date" : "dateYear",
    { zone: "UTC" },
  );
  const noon = (day: string) => new Date(`${day}T12:00:00.000Z`);
  if (first === last) return format.format(noon(last));
  if (first.slice(0, 7) !== last.slice(0, 7))
    return `${format.format(noon(first))} – ${format.format(noon(last))}`;
  return format
    .formatToParts(noon(last))
    .map(({ type, value }) => (type === "day" ? `${Number(first.slice(8))}–${value}` : value))
    .join("");
};

type AvalonLeave = Pick<AvalonPersonProfile, "awayUntil" | "awayFrom">;
/** Whether they are away now: a leave still ahead is not. The host decides on their own calendar. */
export const avalonIsAway = (profile: AvalonLeave) =>
  profile.awayUntil !== undefined && profile.awayFrom === undefined;

/**
 * Who is away and until when, true for this reader: the day is on the away person's calendar, so
 * a reader on another clock is told whose. `short` is for a row already titled Away. `ahead` is
 * for their profile, the one place that also says a leave that hasn't started. Null otherwise.
 */
export function avalonAwayLine(
  profile: AvalonLeave & Pick<AvalonPersonProfile, "timeZone" | "displayName">,
  reader: {
    readonly mine: boolean;
    readonly short?: boolean;
    readonly ahead?: boolean;
    readonly zone?: string;
    readonly now?: Date;
  },
): string | null {
  if (profile.awayUntil === undefined) return null;
  const theirs =
    profile.timeZone === null || avalonSameTimeZone(profile.timeZone, reader.zone ?? deviceZone())
      ? ""
      : ` (${avalonZoneLabel(profile.timeZone)})`;
  if (profile.awayFrom !== undefined)
    return reader.ahead === true
      ? `${avalonLeaveDays(profile.awayFrom, dayPlus(profile.awayUntil, -1), reader.now ?? avalonNow())}${theirs}`
      : null;
  const day = avalonAwayDay(profile.awayUntil, reader.now);
  if (reader.short === true) return `Until ${day}${theirs}`;
  return reader.mine ? `You're away until ${day}${theirs}` : `Away until ${day}${theirs}`;
}

/** The two days a picker opens on: their leave as it is, else today and the six days after. */
export const avalonLeaveDraft = (profile: AvalonLeave, now: Date, zone: string | null) => {
  const today = avalonDayIn(now, zone);
  return {
    first: profile.awayFrom ?? today,
    last: profile.awayUntil === undefined ? dayPlus(today, 6) : dayPlus(profile.awayUntil, -1),
  };
};
type AvalonLeaveDraft = ReturnType<typeof avalonLeaveDraft>;

/** A new first day takes the last day along when it would fall before it. */
export const avalonLeaveFirst = (draft: AvalonLeaveDraft, first: string): AvalonLeaveDraft => ({
  first,
  last: draft.last < first ? first : draft.last,
});

const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day);
/** Why the two days can't be saved, on their calendar; null when they can. */
export const avalonLeaveProblem = (
  { first, last }: AvalonLeaveDraft,
  now: Date,
  zone: string | null,
): string | null =>
  !isDay(first) || !isDay(last) || last < avalonDayIn(now, zone)
    ? AVALON_AWAY.passed
    : last < first
      ? AVALON_AWAY.beforeFirst
      : null;

/** What the host is sent for the two days: a first day that has come is from now. */
export const avalonLeaveSaved = (
  { first, last }: AvalonLeaveDraft,
  now: Date,
  zone: string | null,
): { readonly awayFrom: string | null; readonly awayUntil: string } => ({
  awayFrom: first > avalonDayIn(now, zone) ? first : null,
  awayUntil: dayPlus(last, 1),
});

const timeIn = (at: Date, zone: string) => avalonWhenFormat("time", { zone }).format(at);
const dayIn = (at: Date, zone: string) =>
  avalonWhenFormat("day", { zone }).format(at).replace(/,/g, "");

/**
 * A time a message names, on the reader's clock: as written when they share its zone, else
 * "04:30 your time (Tue 17 Nov), 10:00 for Zoya Sheikh".
 */
export function avalonWhenText(when: AvalonMessageWhen, readerZone: string = deviceZone()): string {
  if (avalonSameTimeZone(when.zone, readerZone)) return when.text;
  const at = new Date(when.at);
  const mine = `${timeIn(at, readerZone)} your time (${dayIn(at, readerZone)})`;
  return when.of === undefined ? mine : `${mine}, ${timeIn(at, when.zone)} for ${when.of}`;
}

/** Avalon's note in the asking chat when a request waits for the person it went to (`arrivesNote`). */
const ARRIVES_NOTE = STORED_ID.arrives;

/**
 * Who will see the request and when, on their clock: "Rhea Kapoor will see your request at
 * 7:00 AM (Sat Nov 21).", and on another clock also when that is for the reader.
 */
export function avalonArrivesText(
  when: AvalonMessageWhen & { readonly of: string },
  readerZone: string = deviceZone(),
): string {
  const at = new Date(when.at);
  const day = dayIn(at, when.zone);
  if (avalonSameTimeZone(when.zone, readerZone))
    return `${when.of} will see your request at ${timeIn(at, when.zone)} (${day}).`;
  const myDay = dayIn(at, readerZone);
  const mine = `${timeIn(at, readerZone)} your time${myDay === day ? "" : ` (${myDay})`}`;
  return `${when.of} will see your request at ${timeIn(at, when.zone)} their time (${day}), ${mine}.`;
}

/** The message as this reader reads it: a time it names, on their own clock. */
export function avalonMessageOnMyClock(message: AvalonMessage, readerZone?: string): AvalonMessage {
  const when = message.when;
  if (when === undefined) return message;
  if (message.messageId.startsWith(ARRIVES_NOTE) && when.of !== undefined)
    return { ...message, body: avalonArrivesText({ ...when, of: when.of }, readerZone) };
  if (!message.body.includes(when.text)) return message;
  const text = avalonWhenText(when, readerZone);
  return text === when.text ? message : { ...message, body: message.body.replace(when.text, text) };
}
