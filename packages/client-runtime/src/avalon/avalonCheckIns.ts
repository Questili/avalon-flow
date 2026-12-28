import {
  avalonWhenParts,
  type AvalonBrief,
  type AvalonBriefSaveInput,
  type AvalonCheckIn,
  type AvalonCoveringBrief,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

import { avalonNow } from "./avalonNow.ts";
import { avalonClockText, avalonZoneLabel } from "./avalonTimeZone.ts";

export const AVALON_CHECK_INS = {
  title: "Check-ins",
  detail: "When your agents look over what needs attention and tell you what moved.",
  zone: (zone: string) => `Times are in ${avalonZoneLabel(zone)}.`,
  empty: "No check-ins. Add one to have an agent look over the company at a set time.",
  add: "Add check-in",
  edit: "Edit check-in",
  save: "Save check-in",
  runNow: "Run now",
  /** The row's ⋯ menu, which right-click opens too. */
  menu: (title: string) => `More for ${title}`,
  editMenu: "Edit…",
  changeTime: "Change time",
  pause: "Pause",
  resume: "Start",
  removeMenu: "Remove…",
  runNowPending: "Starting…",
  turnOff: "Turn off",
  turnOn: "Turn on",
  remove: "Remove",
  removeConfirm: "Remove this check-in? Its agent stops running it.",
  removeTitle: (title: string) => `Remove ${title}?`,
  removeDetail: "Its agent stops running it. You can add it again later.",
  coveredToday: "Covered by today's check-in",
  agentStays: "A check-in keeps its agent. To use another, add a new check-in.",
  whatHelp: "What the agent looks over and tells you about, in your own words.",
  off: "Off",
  name: "Name",
  what: "What it's for",
  agent: "Agent",
  time: "Time",
  days: "Days",
  pipeline: "Add the pipeline to Monday's numbers",
  pipelineDetail:
    "Three lines Avalon Flow counts: what's open, last week's wins and losses, and late follow-ups.",
  failed: "Couldn't change the check-in.",
  unreadable: "Couldn't load check-ins.",
  newTitle: "Check-in",
  newWhat:
    "Look over what needs attention and what came in since the last check-in, and move what you can.",
} as const;

/**
 * The weekly brief's pipeline switch: on or off, or null for a check-in that has none (every
 * other one, and any from an older host).
 */
export const avalonCheckInPipeline = (checkIn: Pick<AvalonCheckIn, "numbers"> | null) =>
  checkIn?.numbers === undefined ? null : checkIn.numbers.includes("pipeline");

/** Monday first, as a week reads; values are JavaScript's (0 is Sunday). */
export const AVALON_WEEKDAYS = [
  { day: 1, short: "Mon", long: "Monday" },
  { day: 2, short: "Tue", long: "Tuesday" },
  { day: 3, short: "Wed", long: "Wednesday" },
  { day: 4, short: "Thu", long: "Thursday" },
  { day: 5, short: "Fri", long: "Friday" },
  { day: 6, short: "Sat", long: "Saturday" },
  { day: 0, short: "Sun", long: "Sunday" },
] as const;

const same = (days: ReadonlyArray<number>, want: ReadonlyArray<number>) =>
  days.length === want.length && want.every((day) => days.includes(day));

/** "Weekdays", "Every day", "Mondays", or "Mon, Wed, Fri". */
export function avalonCheckInDays(days: ReadonlyArray<number>): string {
  if (same(days, [0, 1, 2, 3, 4, 5, 6])) return "Every day";
  if (same(days, [1, 2, 3, 4, 5])) return "Weekdays";
  if (same(days, [0, 6])) return "Weekends";
  const named = AVALON_WEEKDAYS.filter(({ day }) => days.includes(day));
  return named.length === 1 ? `${named[0]!.long}s` : named.map(({ short }) => short).join(", ");
}

export function avalonCheckInTime(
  at: string,
  around: boolean | undefined,
  resolve: M = mSource,
  locale?: string,
) {
  const time = avalonClockText(at, locale);
  return around && time !== "" ? resolve(msg`Around ${{ time }}`) : time;
}

// The host opens an "around" time this many minutes early.
const AROUND_BEFORE = 5;
/**
 * Under a check-in's time: "Around 8:15 AM" for a loose one and, moved from `was` to a time today's
 * run has passed, the day it starts instead.
 */
export function avalonCheckInTimeHelp(
  draft: Pick<AvalonCheckIn, "at" | "days" | "around">,
  was: string | null,
  zone: string,
  now: Date = avalonNow(),
  resolve: M = mSource,
): string | undefined {
  if (!CLOCK.test(draft.at)) return undefined;
  const around = draft.around ? avalonCheckInTime(draft.at, true, resolve) : null;
  const today = avalonWhenParts(now, zone);
  const from = AVALON_WEEKDAYS.findIndex(({ short }) => short === today.weekday);
  const [hour, minute] = draft.at.split(":").map(Number) as [number, number];
  const opens = hour * 60 + minute - (draft.around ? AROUND_BEFORE : 0);
  const due = (ahead: number) => {
    const day = AVALON_WEEKDAYS[(from + ahead) % 7]!;
    return draft.days.includes(day.day) ? day : undefined;
  };
  if (draft.at === was || due(0) === undefined || today.hour * 60 + today.minute < opens)
    return around ?? undefined;
  const ahead = [1, 2, 3, 4, 5, 6, 7].find((days) => due(days) !== undefined)!;
  const starts =
    ahead === 1
      ? resolve(msg("That time has passed today, so it starts tomorrow."))
      : resolve(msg`That time has passed today, so it starts on ${{ day: due(ahead)!.long }}.`);
  return around === null ? starts : `${around}. ${starts}`;
}

/** "Around 9:30 AM · Weekdays · Chief of staff": the row's one line. */
export function avalonCheckInLine(
  checkIn: AvalonCheckIn,
  withAgent = true,
  locale?: string,
  resolve: M = mSource,
): string {
  const line = `${avalonCheckInTime(checkIn.at, checkIn.around, resolve, locale)} · ${avalonCheckInDays(checkIn.days)}`;
  return withAgent ? `${line} · ${checkIn.agentName}` : line;
}

/** Whether a list of check-ins names each one's agent: only when they aren't all one agent's. */
export const avalonCheckInsNameAgents = (checkIns: ReadonlyArray<Pick<AvalonCheckIn, "agentId">>) =>
  new Set(checkIns.map((checkIn) => checkIn.agentId)).size > 1;

const COVERED: Record<AvalonCoveringBrief, string> = {
  weekly: "The weekly check-in covers it today.",
  morning: "The morning check-in covers it today.",
};
/** Why a morning or weekly brief isn't sent today, the company's day; null when nothing stopped it. */
export const avalonCoveredLine = (row: {
  readonly coveredToday?: AvalonCoveringBrief | undefined;
}) => (row.coveredToday === undefined ? null : COVERED[row.coveredToday]);

export interface AvalonCheckInDraft {
  readonly scheduleId: AvalonCheckIn["scheduleId"] | undefined;
  readonly agentId: AvalonCheckIn["agentId"] | null;
  readonly title: string;
  readonly what: string;
  readonly at: string;
  readonly days: ReadonlyArray<number>;
}

export function avalonCheckInDraft(
  checkIn: AvalonCheckIn | null,
  firstAgent: AvalonCheckIn["agentId"] | null,
): AvalonCheckInDraft {
  return checkIn === null
    ? {
        scheduleId: undefined,
        agentId: firstAgent,
        title: AVALON_CHECK_INS.newTitle,
        what: AVALON_CHECK_INS.newWhat,
        at: "10:00",
        days: [1, 2, 3, 4, 5],
      }
    : { ...checkIn, scheduleId: checkIn.scheduleId };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Null when the draft can be saved, else what to fix. */
export function avalonCheckInProblem(draft: AvalonCheckInDraft): string | null {
  if (draft.agentId === null) return "Pick an agent to run it.";
  if (draft.title.trim() === "") return "Give it a name.";
  if (draft.what.trim() === "") return "Say what it's for.";
  if (!CLOCK.test(draft.at)) return "Set a time such as 09:30.";
  if (draft.days.length === 0) return "Pick at least one day.";
  return null;
}

/** A person's own briefs, under You in Settings: the seeded check-ins they receive. */
export const AVALON_BRIEFS = {
  title: "Your check-ins",
  detail: "When Avalon Flow checks in with you.",
  /** A brief that can't be turned off, where the others have their switch. */
  alwaysOn: "Always on",
  titles: {
    morning: "Morning check-in",
    afternoon: "Afternoon check-in",
    evening: "Evening check-in",
    page: "Morning message",
  },
  edit: "Edit check-in",
  save: "Save",
  saveBrief: "Save check-in",
  time: "Time",
  days: "Days",
  on: "On",
  off: "Off",
  loading: "Loading your check-ins",
  failed: "Couldn't change your check-in. It stays as it was.",
} as const;

// These seeded check-ins are stored under their first names, which their agent reads in its
// "Scheduled:" line, so only the screens name them as check-ins, until someone renames them.
const SEEDED_NAMES: Readonly<Record<string, readonly [stored: string, shown: string]>> = {
  "checkin-evening": ["Evening summary", AVALON_BRIEFS.titles.evening],
  "checkin-weekly": ["Weekly brief", "Weekly check-in"],
};

/** A check-in's name in the company's list, the seeded ones as Your check-ins names them. */
export function avalonCheckInName(checkIn: {
  readonly scheduleId: string;
  readonly title: string;
}): string {
  const seeded = SEEDED_NAMES[checkIn.scheduleId];
  return seeded !== undefined && checkIn.title === seeded[0] ? seeded[1] : checkIn.title;
}

/** "Around 9:30 AM · Every day", or "Off · Around 6:30 PM · Weekdays". */
export function avalonBriefLine(brief: AvalonBrief, locale?: string, resolve: M = mSource): string {
  const line = `${avalonCheckInTime(brief.at, brief.around, resolve, locale)} · ${avalonCheckInDays(brief.days)}`;
  return brief.on ? line : `${AVALON_BRIEFS.off} · ${line}`;
}

const WEEKLY_BRIEF = "checkin-weekly";

/** The weekly brief, which the phone lists with a person's briefs; other check-ins are their agent's. */
export const avalonWeeklyBrief = (checkIns: ReadonlyArray<AvalonCheckIn>) =>
  checkIns.find((checkIn) => checkIn.scheduleId === WEEKLY_BRIEF) ?? null;

/** The times a brief's sheet offers, every half hour, with its own time kept if it is between. */
export function avalonClockChoices(at: string): ReadonlyArray<string> {
  const grid = Array.from(
    { length: 48 },
    (_, slot) => `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 === 0 ? "00" : "30"}`,
  );
  return CLOCK.test(at) && !grid.includes(at) ? [...grid, at].sort() : grid;
}

export type AvalonBriefSheetField = "on" | "time" | "days" | "pipeline";

/**
 * What one brief's sheet holds on the phone: on or off, the time and the days, plus the weekly
 * brief's pipeline switch for a check-in. Run now is on the row's long press, so it always runs the
 * saved check-in. Its name, what it's for and Remove are on the computer.
 */
export function avalonBriefSheetFields(
  sheet:
    | { readonly brief: Pick<AvalonBrief, "kind" | "page"> }
    | { readonly checkIn: Pick<AvalonCheckIn, "numbers"> },
): ReadonlyArray<AvalonBriefSheetField> {
  if ("brief" in sheet)
    return [
      ...(avalonBriefTurnsOff(sheet.brief) ? (["on"] as const) : []),
      "time",
      ...(avalonBriefHasDays(sheet.brief.kind) ? (["days"] as const) : []),
    ];
  return [
    "on",
    "time",
    "days",
    ...(avalonCheckInPipeline(sheet.checkIn) === null ? [] : (["pipeline"] as const)),
  ];
}

/** The morning brief comes on the days its person picks; the other two are on or off. */
export const avalonBriefHasDays = (kind: AvalonBrief["kind"]) => kind === "morning";

/** Avalon's own morning page has days and can be off too; the owner's morning brief always comes. */
export const avalonBriefTurnsOff = (brief: Pick<AvalonBrief, "kind" | "page">) =>
  brief.page === true || !avalonBriefHasDays(brief.kind);

export const avalonBriefTitle = (brief: Pick<AvalonBrief, "kind" | "page">) =>
  brief.page === true ? AVALON_BRIEFS.titles.page : AVALON_BRIEFS.titles[brief.kind];

/** Null when the brief can be saved as drafted, else what to fix. */
export function avalonBriefProblem(draft: Pick<AvalonBrief, "at" | "days">): string | null {
  if (!CLOCK.test(draft.at)) return "Set a time such as 09:30.";
  if (draft.days.length === 0) return "Pick at least one day.";
  return null;
}

/** The save of a brief's form: what it changed from the brief as it opened, and only that. */
export function avalonBriefSave(opened: AvalonBrief, draft: AvalonBrief) {
  const days = (brief: AvalonBrief) => [...brief.days].sort((a, b) => a - b).join();
  const changed: Array<NonNullable<AvalonBriefSaveInput["changed"]>[number]> = [];
  if (draft.at !== opened.at) changed.push("at");
  if (days(draft) !== days(opened)) changed.push("days");
  if (draft.on !== opened.on) changed.push("on");
  return { kind: draft.kind, at: draft.at, days: draft.days, on: draft.on, changed };
}
