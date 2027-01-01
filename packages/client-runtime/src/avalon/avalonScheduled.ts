/**
 * Scheduled, one model for web and phone: how a row reads, which come first, and what an edit
 * sends. The host decides who may do what (`can`); this only words what it answered.
 */

import type { AvalonCheckIn } from "@t3tools/contracts/avalonPulse";
import type {
  AvalonScheduledDetail,
  AvalonScheduledEdit,
  AvalonScheduledId,
  AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import { avalonZoneShort, formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { avalonFailure } from "./avalonAnswers.ts";
import { avalonCheckInDays, avalonCheckInName, avalonCheckInTime } from "./avalonCheckIns.ts";
import { avalonClockText, avalonZoneLabel, avalonZoneName } from "./avalonTimeZone.ts";
import {
  scheduledAllowance,
  scheduledBehavior,
  scheduledPauseLabel,
  scheduledRelativeTime,
  scheduledText,
} from "./scheduledText.ts";

export const AVALON_SCHEDULED = {
  title: msg("Scheduled"),
  mine: msg({ context: "the viewer's own scheduled items" })`Mine`,
  everyone: msg("Everyone's"),
  finished: msg("Finished"),
  emptyTitle: msg("Nothing scheduled yet"),
  emptyDetail: msg(
    "Ask an agent in a chat to remind you of something, or to do something on a schedule. It shows up here.",
  ),
  emptyEveryoneTitle: msg("Nobody has anything scheduled"),
  emptyEveryoneDetail: msg("What anyone asks an agent to do on a schedule shows up here."),
  loadFailed: msg("Couldn't open Scheduled"),
  itemFailed: msg("Couldn't open this item"),
  changeFailed: msg("That didn't change."),
  words: msg("What it says"),
  agent: msg("Agent"),
  chat: msg("Lands in"),
  setBy: msg("Set by"),
  when: msg("When"),
  next: msg("Next"),
  runs: msg("Last runs"),
  noRuns: msg("No runs yet."),
  pause: msg("Pause"),
  resume: msg("Resume"),
  /** One that never ran: it was held until someone starts it. */
  start: msg("Start"),
  runNow: msg("Run now"),
  edit: msg("Edit"),
  delete: msg("Delete"),
  save: msg("Save"),
  paused: msg("Paused"),
  resumed: msg("Resumed"),
  started: msg("Started"),
  /** Its time came and a person has to say what happens: the viewer, or someone else. */
  needsYou: msg("Needs your decision"),
  needsSomeone: msg("Needs a decision"),
  openCard: msg("Open in chat"),
  running: msg("It runs in a moment"),
  starting: msg("Starting"),
  runInProgress: msg("Working"),
  saved: msg("Saved"),
  deleted: msg("Deleted"),
  deleteTitle: msg("Delete it?"),
  deleteDetail: msg("It stops for good. To have it again, ask an agent in chat."),
  /** A one-off whose card stays in chat with Start again. */
  deleteOnceDetail: msg("It won't happen. You can start it again from its card in chat."),
  editTitle: msg("Edit"),
  editTitleField: msg("Title"),
  editWords: msg("Words"),
  editTime: msg("Time"),
  editDays: msg("Days"),
  /** For one that new mail starts: the words alone don't move these. */
  editWhenInChat: msg("To change its days or hours, tell the agent in chat."),
  editNoDays: msg("Pick at least one day."),
  editNoTitle: msg("Give it a title."),
  editNoWords: msg("Say what it should say or do."),
  once: msg("Once"),
  onMail: msg("When new mail comes"),
  onMailLooked: msg("When new mail comes, checked hourly"),
  noDueTime: msg("No due time"),
  notWhilePaused: msg("Not while paused"),
  done: msg("Done"),
  older: msg("This host's Avalon Flow is older than Scheduled. Update it to see what's set."),
  cancel: msg("Cancel"),
  badLink: msg("This link doesn't open anything in Scheduled."),
} as const;

/** The empty list's words for its scope. */
export const avalonScheduledEmpty = (scope: AvalonScheduledScope) =>
  scope === "mine"
    ? { title: AVALON_SCHEDULED.emptyTitle, detail: AVALON_SCHEDULED.emptyDetail }
    : { title: AVALON_SCHEDULED.emptyEveryoneTitle, detail: AVALON_SCHEDULED.emptyEveryoneDetail };

/** Everyone's is offered where the host says so, and stays on its own page so a refused person has the way back to Mine. */
export const avalonScheduledOffersEveryone = (
  listed: { readonly canListEveryone: boolean } | null,
  scope: AvalonScheduledScope,
) => listed?.canListEveryone === true || scope === "everyone";

/** What a change just did, held with what the item showed when it was done. */
export interface AvalonScheduledSaid {
  readonly text: string;
  readonly before: string | null;
  readonly paused: boolean | null;
}

export const avalonScheduledSaid = (
  text: string,
  item: AvalonScheduledRow | null,
  paused: boolean | null = null,
): AvalonScheduledSaid => ({ text, before: item?.lastRun?.at ?? null, paused });

/**
 * The line under the actions, while the item still shows what was done: a newer run, or a pause
 * or resume from elsewhere, is newer news.
 */
export const avalonScheduledSaidShown = (
  said: AvalonScheduledSaid | null,
  item: AvalonScheduledRow,
) =>
  said !== null &&
  (item.lastRun?.at ?? null) === said.before &&
  (said.paused === null || said.paused === (item.pause !== null))
    ? said.text
    : null;

/** A change that didn't happen, in the host's own words where it gave a sentence. */
export const avalonScheduledRefusal = (cause: unknown, resolve: M = mSource) =>
  avalonFailure(cause, resolve(AVALON_SCHEDULED.changeFailed)).text;

/**
 * "3 of 20 agent runs used today, resets in 9 h": relative, so no clock needs naming. Null where
 * the host enforces no ceiling, since nothing waits for it.
 */
export const avalonScheduledAllowance = (
  allowance: {
    readonly usedToday: number;
    readonly cap: number;
    readonly resetsAt: string;
    readonly limited?: boolean | undefined;
  },
  now: number,
  resolve: M = mSource,
) =>
  allowance.limited === false
    ? null
    : resolve(
        msg`${{ used: scheduledAllowance(allowance) }}, resets ${{ when: scheduledRelativeTime(allowance.resetsAt, now) }}`,
      );

/** The edit form's note on whose clock its time is. */
export const avalonScheduledZoneNote = (zone: string, resolve: M = mSource, locale?: string) =>
  resolve(msg`Times are in ${{ zone: avalonZoneLabel(zone, locale) }}.`);

/** Name the most common clock once; rows on another clock name their own. */
export function avalonScheduledListZone(
  items: ReadonlyArray<AvalonScheduledRow>,
  resolve: M = mSource,
  locale?: string,
) {
  const counts = new Map<string, number>();
  let zone = "";
  for (const item of items) {
    if (!avalonScheduledHasClock(item)) continue;
    const name = avalonZoneName(item.timeZone);
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    if (count > (counts.get(zone) ?? 0)) zone = name;
  }
  return {
    zone,
    note:
      counts.size === 0
        ? null
        : counts.size === 1
          ? avalonScheduledZoneNote(zone, resolve, locale)
          : resolve(msg`Times are in ${{ zone: avalonZoneLabel(zone, locale) }} unless noted.`),
  };
}

/** A pause's own note, when someone wrote one; an automatic pause's reason is already its label. */
export const avalonScheduledPauseNoteShown = (pause: AvalonScheduledRow["pause"]) =>
  pause === null || pause.note === null || pause.note === scheduledText.pausedAfterFailures
    ? null
    : pause.note;

/** The list's two scopes; Everyone's only when the host says this person may see it. */
export type AvalonScheduledScope = "mine" | "everyone";

/** What needs a decision, then upcoming, soonest first, undated after; settled one-offs apart, newest first. */
export function avalonScheduledSorted(items: ReadonlyArray<AvalonScheduledRow>) {
  const upcoming = items
    .filter((item) => !item.completed)
    .sort((a, b) => {
      if ((a.decision === undefined) !== (b.decision === undefined))
        return a.decision === undefined ? 1 : -1;
      if (a.nextAt === b.nextAt) return a.title.localeCompare(b.title);
      if (a.nextAt === null) return 1;
      if (b.nextAt === null) return -1;
      return Date.parse(a.nextAt) - Date.parse(b.nextAt);
    });
  const finished = items
    .filter((item) => item.completed)
    .sort(
      (a, b) => Date.parse(b.lastRun?.at ?? b.createdAt) - Date.parse(a.lastRun?.at ?? a.createdAt),
    );
  return { upcoming, finished };
}

/** The item's name, a seeded check-in's as Your check-ins says it. */
export const avalonScheduledName = (row: Pick<AvalonScheduledRow, "id" | "title">): string =>
  avalonCheckInName({ scheduleId: avalonScheduledCheckInId(row.id) ?? "", title: row.title });

/** One that new mail starts names a clock only for the days and hours its person said. */
const avalonScheduledHasClock = (row: Pick<AvalonScheduledRow, "onMail">) =>
  row.onMail === undefined || row.onMail.when !== undefined;

/** "Weekdays at 09:30", "Every 2 h", "Once": how often, in the item's own clock. */
export function avalonScheduledRepeat(
  row: Pick<AvalonScheduledRow, "schedule" | "around" | "timeZone" | "onMail">,
  listZone: string | null,
  resolve: M = mSource,
  locale?: string,
): string {
  const line =
    row.onMail === undefined
      ? repeat(row.schedule, row.around, resolve, locale)
      : onMail(row.onMail, resolve, locale);
  return !avalonScheduledHasClock(row) || avalonZoneName(row.timeZone) === listZone
    ? line
    : `${line} · ${avalonZoneLabel(row.timeZone, locale)}`;
}

function onMail(
  { when }: NonNullable<AvalonScheduledRow["onMail"]>,
  resolve: M,
  locale?: string,
): string {
  const text = resolve(AVALON_SCHEDULED.onMailLooked);
  if (when === undefined) return text;
  const wholeDay = when.start === "00:00" && when.end >= "23:59";
  const hours = `${avalonClockText(when.start, locale)} – ${avalonClockText(when.end, locale)}`;
  return [text, avalonCheckInDays(when.days), ...(wholeDay ? [] : [hours])].join(" · ");
}

/** "Weekdays at 9:30 AM", or "Around 9:30 AM · Weekdays" for a loose one. */
export function avalonScheduledTimes(
  every: { readonly at: string; readonly days: ReadonlyArray<number> },
  around: boolean | undefined,
  resolve: M = mSource,
  locale?: string,
): string {
  const days = avalonCheckInDays(every.days);
  const at = every.at.padStart(5, "0");
  if (around) return `${avalonCheckInTime(at, true, resolve, locale)} · ${days}`;
  return resolve(msg`${{ days }} at ${{ time: avalonClockText(at, locale) }}`);
}

function repeat(
  schedule: AvalonScheduledRow["schedule"],
  around: boolean | undefined,
  resolve: M,
  locale?: string,
): string {
  switch (schedule.type) {
    case "once":
      return resolve(AVALON_SCHEDULED.once);
    case "fixed_time": {
      const days = schedule.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
      return avalonScheduledTimes({ at: schedule.timeOfDay, days }, around, resolve, locale);
    }
    case "interval": {
      const minutes = Math.round(schedule.everyMs / 60_000);
      if (minutes % (24 * 60) === 0) return resolve(msg`Every ${{ count: minutes / (24 * 60) }} d`);
      if (minutes % 60 === 0) return resolve(msg`Every ${{ count: minutes / 60 }} h`);
      return resolve(msg`Every ${{ count: minutes }} min`);
    }
  }
}

/** What un-pausing is called: Start for one held until someone taps Start, as its note says. */
export const avalonScheduledResume = (note: string | null | undefined) =>
  note?.includes("tap Start") === true
    ? { action: AVALON_SCHEDULED.start, done: AVALON_SCHEDULED.started }
    : { action: AVALON_SCHEDULED.resume, done: AVALON_SCHEDULED.resumed };

/** What Delete asks first, wherever it is offered; a repeating task's card has no `row`. */
export const avalonScheduledDeleteAsk = (
  resolve: M = mSource,
  row?: Pick<AvalonScheduledRow, "startsAgain">,
) => ({
  title: resolve(AVALON_SCHEDULED.deleteTitle),
  detail: resolve(
    row?.startsAgain === true ? AVALON_SCHEDULED.deleteOnceDetail : AVALON_SCHEDULED.deleteDetail,
  ),
  action: resolve(AVALON_SCHEDULED.delete),
});

/**
 * The state that matters most: a decision before a pause, a pause before a wait for the allowance,
 * all before a failure.
 */
export type AvalonScheduledStatus =
  | { readonly tone: "decides"; readonly text: string }
  | { readonly tone: "paused"; readonly text: string }
  | { readonly tone: "waits"; readonly text: string }
  | { readonly tone: "failed"; readonly text: string }
  | null;

export function avalonScheduledStatus(
  row: AvalonScheduledRow,
  resolve: M = mSource,
): AvalonScheduledStatus {
  if (row.decision !== undefined)
    return {
      tone: "decides",
      text: resolve(
        row.decision.card === null ? AVALON_SCHEDULED.needsSomeone : AVALON_SCHEDULED.needsYou,
      ),
    };
  if (row.pause !== null) return { tone: "paused", text: scheduledPauseLabel(row.pause) };
  if (row.waitsUntil !== null) return { tone: "waits", text: scheduledText.waits };
  if (row.runState !== undefined)
    return {
      tone: "waits",
      text: resolve(
        row.runState === "starting" ? AVALON_SCHEDULED.starting : AVALON_SCHEDULED.runInProgress,
      ),
    };
  if (row.lastRun?.outcome === "could_not_run")
    return { tone: "failed", text: scheduledText.failed };
  return null;
}

/** The time on a row's right: relative, with the absolute time in the item's own zone. */
export function avalonScheduledWhen(
  row: AvalonScheduledRow,
  now: number,
  resolve: M = mSource,
  locale?: string,
): { readonly text: string; readonly full: string | null } {
  if (row.completed) return { text: resolve(AVALON_SCHEDULED.done), full: null };
  if (row.pause !== null && row.decision === undefined)
    return { text: resolve(AVALON_SCHEDULED.notWhilePaused), full: null };
  if (row.onMail !== undefined) return { text: resolve(AVALON_SCHEDULED.onMail), full: null };
  if (row.nextAt === null) return { text: resolve(AVALON_SCHEDULED.noDueTime), full: null };
  const opening = row.around === true && row.waitsUntil === null;
  const full = avalonScheduledAt(row.nextAt, row.timeZone, locale, opening);
  return {
    text: scheduledRelativeTime(row.nextAt, now),
    full: opening ? resolve(msg`Window opens: ${{ time: full }}`) : full,
  };
}

const avalonScheduledAt = (
  at: string,
  zone: string,
  locale: string | undefined,
  opening: boolean,
) => {
  const instant = Date.parse(at);
  const time = formatAvalonWhen(instant, "dayTime", { zone, locale });
  const name = opening
    ? avalonZoneLabel(zone, locale, instant)
    : avalonZoneShort(zone, instant, locale);
  return `${time}, ${name}`;
};

/**
 * "Agent runs · Finance → Release group": the row's quiet second line. A chat named as its agent
 * is that agent's own chat, so it isn't named twice.
 */
export function avalonScheduledLine(row: AvalonScheduledRow, withOwner: boolean): string {
  const agent = row.agent?.name;
  const chat = row.destination?.name === agent ? undefined : row.destination?.name;
  const where = [agent, chat].filter((part): part is string => part !== undefined && part !== "");
  return [
    withOwner ? row.owner.name : null,
    scheduledBehavior(row.agentRuns),
    where.length === 0 ? null : where.join(" → "),
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

export interface AvalonScheduledDraft {
  readonly title: string;
  readonly words: string;
  /** Null for one that new mail starts: its days and hours are changed in chat. */
  readonly at: string | null;
  readonly days: ReadonlyArray<number>;
}

/** The edit form's start, for a row with a time or on new mail the host lets them edit; else null. */
export function avalonScheduledDraft(
  row: AvalonScheduledRow,
  words: string,
): AvalonScheduledDraft | null {
  if (!row.can.edit) return null;
  if (row.onMail !== undefined) return { title: row.title, words, at: null, days: [] };
  if (row.schedule.type !== "fixed_time") return null;
  return {
    title: row.title,
    words,
    at: row.schedule.timeOfDay.padStart(5, "0"),
    days: row.schedule.weekdays ?? [0, 1, 2, 3, 4, 5, 6],
  };
}

/** Why the draft can't be saved yet, or null. */
export function avalonScheduledDraftProblem(
  draft: AvalonScheduledDraft,
  resolve: M = mSource,
): string | null {
  if (draft.title.trim() === "") return resolve(AVALON_SCHEDULED.editNoTitle);
  if (draft.words.trim() === "") return resolve(AVALON_SCHEDULED.editNoWords);
  if (draft.at !== null && draft.days.length === 0) return resolve(AVALON_SCHEDULED.editNoDays);
  return null;
}

/** What Save sends: `around` is left out, so the host keeps the item's own setting. */
export const avalonScheduledEditInput = (
  key: Pick<AvalonScheduledEdit, "orgId" | "id">,
  draft: AvalonScheduledDraft,
): AvalonScheduledEdit => ({
  ...key,
  title: draft.title.trim(),
  words: draft.words.trim(),
  ...(draft.at === null
    ? {}
    : { every: { at: draft.at, days: [...draft.days].sort((a, b) => a - b) } }),
});

const NATIVE = "native:";

/** The check-in a Scheduled item stands for: Scheduled lists a check-in as `native:<its id>`. */
export const avalonScheduledCheckInId = (id: AvalonScheduledId): string | null =>
  id.startsWith(NATIVE) ? id.slice(NATIVE.length) : null;

/**
 * Scheduled offers no controls on a check-in: its switch is the check-in's own, as in Settings.
 * For someone who may use that switch, the item offers it here too, so a paused check-in has a
 * way back from the page that says it is paused.
 */
export function avalonScheduledWithCheckIn(
  detail: AvalonScheduledDetail,
  checkIn: AvalonCheckIn | null,
): AvalonScheduledDetail {
  if (checkIn === null || detail.item.completed) return detail;
  return {
    ...detail,
    item: {
      ...detail.item,
      can: { ...detail.item.can, pause: checkIn.on, resume: !checkIn.on, runNow: checkIn.on },
    },
  };
}
