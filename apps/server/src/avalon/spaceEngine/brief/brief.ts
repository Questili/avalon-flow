import type { AvalonOrgId, AvalonChatId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { addDays } from "../../dayText.ts";
import { isOwnerLevelSql } from "../../people/AvalonAccess.ts";
import { overflowFact, SENSE_CAP } from "../../pulse/senses/capped.ts";
import type { SenseContext, SensedFact } from "../../pulse/senses/shared.ts";
import { dayIn, timeIn } from "../../work/money.ts";
import { fold } from "../../work/nameMatch.ts";
import { textLocale } from "../../work/companyProfile.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import type { Who } from "../types.ts";
import { waitFact, waitKey } from "../waits/facts.ts";
import {
  dueClock,
  dueDayOf,
  EVERYTHING,
  readSharedSpaceWaits,
  readSpaceWaits,
  type SpaceWaitItem,
} from "../waits/query.ts";
import { formatDueTime } from "../waits/tell.ts";
import { readSpaceBriefFigures, type SpaceBriefFigureGroup } from "./figures.ts";
import { unseenAmountLines, unseenAmounts } from "./unseenAmounts.ts";
import { peopleNames } from "../store/titles.ts";

const SHOWN = 8;
const WEEKLY_CAP = 20;
const COMING_DAYS = 7;

const overdueText = (days: number) =>
  days === 0 ? "overdue since today" : days === 1 ? "1 day overdue" : `${days} days overdue`;

const clockOf = (at: number, zone: string) => timeIn(at, zone).slice(0, 16);

const formatDay = (day: string, locale: string) =>
  formatAvalonWhen(Date.parse(`${day.slice(0, 10)}T12:00:00Z`), "day", {
    zone: "UTC",
    locale,
  });

export const formatWaitLine = (
  item: Pick<
    SpaceWaitItem,
    "title" | "spaceName" | "say" | "state" | "daysOverdue" | "by" | "elsewhere"
  >,
  locale: string,
) => {
  const place = `${item.title} (${item.spaceName})`;
  const note = item.say ? `: ${item.say}` : "";
  if (item.state === "late") return `${place}, ${overdueText(item.daysOverdue ?? 0)}${note}.`;
  const { by, elsewhere } = item;
  // On another clock a day alone could be the wrong one.
  const time =
    by === null || elsewhere === undefined ? "" : formatDueTime(by, locale, elsewhere.zone);
  if (item.state === "today" && elsewhere?.sameDay !== false)
    return `${place}, due today${time}${note}.`;
  if ((item.state === "today" || item.state === "coming") && by !== null)
    return `${place}, due ${formatDay(by, locale)}${time}${note}.`;
  if (item.say?.endsWith("?")) return `${place}: ${item.say}`;
  return item.say ? `${place}: ${item.say}.` : `${place}, waiting on you.`;
};

export const formatFigureLine = (figure: SpaceBriefFigureGroup["figures"][number]) =>
  figure.period === undefined
    ? `${figure.label}: ${figure.text}`
    : `${figure.label} (${figure.period}): ${figure.text}`;

const sortNeedsYou = (a: SpaceWaitItem, b: SpaceWaitItem) => {
  const rank = (state: SpaceWaitItem["state"]) =>
    state === "late" ? 0 : state === "today" ? 1 : 2;
  return (
    rank(a.state) - rank(b.state) ||
    (b.daysOverdue ?? -1) - (a.daysOverdue ?? -1) ||
    a.id.localeCompare(b.id)
  );
};

const sortComing = (a: SpaceWaitItem, b: SpaceWaitItem) =>
  (a.by ?? "").localeCompare(b.by ?? "") || a.id.localeCompare(b.id);

export interface PersonMorningBrief {
  readonly needsYou: ReadonlyArray<{ readonly item: SpaceWaitItem; readonly line: string }>;
  readonly comingUp: ReadonlyArray<{ readonly item: SpaceWaitItem; readonly line: string }>;
  readonly figureGroups: ReadonlyArray<SpaceBriefFigureGroup>;
  /** Amounts nobody who can see them has. */
  readonly amounts: ReadonlyArray<string>;
  readonly empty: boolean;
}

/** One person's morning brief from Spaces: what waits on them, plus Space brief figures for owners. */
export const buildPersonMorning = Effect.fn("SpaceBrief.personMorning")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly owner: boolean;
  readonly at: number;
  readonly zone: string;
}) {
  const store = yield* spaceStore();
  const who = yield* store.who(input.orgId, { id: input.personId, owner: input.owner });
  const locale = yield* textLocale(input.orgId);
  const companyZone = yield* ownerZone(input.orgId);
  const waits = yield* readSpaceWaits({
    orgId: input.orgId,
    who,
    ...dueClock({
      company: companyZone,
      reader: input.zone,
      at: input.at,
      locale,
    }),
    on: input.personId,
  });
  const today = dayIn(input.at, input.zone);
  const horizon = addDays(today, COMING_DAYS);
  const needsYou = waits
    .filter((item) => item.state === "late" || item.state === "today" || item.state === "open")
    .toSorted(sortNeedsYou)
    .map((item) => ({ item, line: formatWaitLine(item, locale) }));
  const comingUp = waits
    .filter((item) => item.state === "coming" && dueDayOf(item)! <= horizon)
    .toSorted(sortComing)
    .map((item) => ({ item, line: formatWaitLine(item, locale) }));
  const figureGroups = input.owner
    ? yield* readSpaceBriefFigures({
        orgId: input.orgId,
        who,
        at: input.at,
        zone: companyZone,
        mode: "morning",
      })
    : [];
  const amounts = input.owner
    ? unseenAmountLines(
        yield* unseenAmounts({ orgId: input.orgId, personId: input.personId, now: input.at }),
      )
    : [];
  const empty =
    needsYou.length === 0 &&
    comingUp.length === 0 &&
    figureGroups.length === 0 &&
    amounts.length === 0;
  return { needsYou, comingUp, figureGroups, amounts, empty };
});

export const formatMorningSections = (sections: {
  readonly needsYou: ReadonlyArray<string>;
  readonly figureGroups?: ReadonlyArray<SpaceBriefFigureGroup>;
  readonly amounts?: ReadonlyArray<string>;
  readonly comingUp: ReadonlyArray<string>;
}) => {
  const block = (title: string, lines: ReadonlyArray<string>) =>
    lines.length === 0
      ? []
      : [
          [
            `${title}:`,
            ...lines.slice(0, SHOWN).map((line) => `- ${line}`),
            ...(lines.length > SHOWN ? [`- and ${lines.length - SHOWN} more`] : []),
          ].join("\n"),
        ];
  return [
    ...block("Needs you", sections.needsYou),
    ...(sections.figureGroups ?? []).flatMap((group) =>
      block(group.spaceName, group.figures.map(formatFigureLine)),
    ),
    ...block("New amounts", sections.amounts ?? []),
    ...block("Coming up", sections.comingUp),
  ].join("\n\n");
};

const isOwnerPerson = Effect.fn("SpaceBrief.isOwner")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("p"))} LIMIT 1`;
  return row !== undefined;
});

const chatReaders = Effect.fn("SpaceBrief.chatReaders")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`;
  const readers: Array<{ readonly personId: AvalonPersonId; readonly owner: boolean }> = [];
  for (const row of rows) {
    readers.push({ personId: row.personId, owner: yield* isOwnerPerson(orgId, row.personId) });
  }
  return readers;
});

const viewersOf = Effect.fn("SpaceBrief.viewers")(function* (
  orgId: AvalonOrgId,
  people: ReadonlyArray<{ readonly personId: AvalonPersonId; readonly owner: boolean }>,
) {
  const store = yield* spaceStore();
  return yield* Effect.forEach(
    people,
    (one): Effect.Effect<Who, Effect.Error<ReturnType<typeof store.who>>> =>
      store.who(orgId, { id: one.personId, owner: one.owner }),
  );
});

/**
 * Morning brief lines for whoever reads `chatId`:
 * - Owner-only chats receive Space figures marked for the brief + late/due-today waits.
 * - Any chat with a non-owner receives NO owner figures, and only waits every reader may open.
 * - Quiet (`[]`) when there is nothing to say.
 */
export const briefLinesForChat = Effect.fn("SpaceBrief.linesForChat")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly now: number;
  readonly said?: string | undefined;
}) {
  const readers = yield* chatReaders(input.orgId, input.chatId);
  if (readers.length === 0) return [] as ReadonlyArray<string>;
  const zone = yield* ownerZone(input.orgId);
  const allOwners = readers.every((reader) => reader.owner);
  const said = ` ${fold(input.said ?? "")} `;
  const alreadySaid = (label: string) => {
    const folded = fold(label);
    return folded !== "" && said.includes(` ${folded} `);
  };
  const lines: Array<string> = [];

  if (allOwners) {
    const groups = yield* readSpaceBriefFigures({
      orgId: input.orgId,
      who: EVERYTHING,
      at: input.now,
      zone,
      mode: "morning",
    });
    for (const group of groups)
      for (const figure of group.figures)
        if (!alreadySaid(`${group.spaceName} ${figure.label}`))
          lines.push(`${group.spaceName}: ${formatFigureLine(figure)}.`);
    const amounts = yield* unseenAmounts({
      orgId: input.orgId,
      chatId: input.chatId,
      now: input.now,
    });
    lines.push(
      ...unseenAmountLines(
        amounts.filter(({ title, amount }) => !alreadySaid(title) || !alreadySaid(amount)),
      ),
    );
  }
  // Only what every reader may open, in the words each of them may read.
  const waits = (yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers: yield* viewersOf(input.orgId, readers),
    moment: clockOf(input.now, zone),
    dueBy: dayIn(input.now, zone),
  })).toSorted(sortNeedsYou);
  const locale = yield* textLocale(input.orgId);
  for (const item of waits.slice(0, SHOWN)) {
    if (!alreadySaid(item.title)) lines.push(formatWaitLine(item, locale));
  }
  if (waits.length > SHOWN) lines.push(`and ${waits.length - SHOWN} more waiting.`);
  return lines;
});

export interface WeeklySpaceBrief {
  readonly week: string;
  readonly ownerAudience: boolean;
  readonly figureGroups: ReadonlyArray<SpaceBriefFigureGroup>;
  readonly amounts: ReadonlyArray<string>;
  readonly overdue: ReadonlyArray<string>;
  readonly comingUp: ReadonlyArray<string>;
  readonly byPerson: ReadonlyArray<string>;
  readonly empty: boolean;
}

/** Weekly brief computed purely from live Spaces, respecting chat audience sight. */
export const buildWeeklySpaceBrief = Effect.fn("SpaceBrief.weekly")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly now: number;
  readonly chatId?: AvalonChatId | undefined;
}) {
  const zone = yield* ownerZone(input.orgId);
  const today = dayIn(input.now, zone);
  const weekFrom = addDays(today, -7);
  const weekTo = addDays(today, -1);
  const week = `${weekFrom} to ${weekTo}`;
  const readers =
    input.chatId === undefined ? undefined : yield* chatReaders(input.orgId, input.chatId);
  if (readers !== undefined && readers.length === 0)
    return {
      week,
      ownerAudience: false,
      figureGroups: [],
      amounts: [],
      overdue: [],
      comingUp: [],
      byPerson: [],
      empty: true,
    };
  const ownerAudience = readers === undefined || readers.every((reader) => reader.owner);
  const horizon = addDays(today, COMING_DAYS);

  const moment = clockOf(input.now, zone);
  // For owners all that is open, so it can say how much waits on whom.
  const waits = ownerAudience
    ? yield* readSpaceWaits({ orgId: input.orgId, who: EVERYTHING, moment })
    : yield* readSharedSpaceWaits({
        orgId: input.orgId,
        viewers: yield* viewersOf(input.orgId, readers),
        moment,
        dueBy: horizon,
      });
  const figureGroups = ownerAudience
    ? yield* readSpaceBriefFigures({
        orgId: input.orgId,
        who: EVERYTHING,
        at: input.now,
        zone,
        mode: "weekly",
      })
    : [];

  const locale = yield* textLocale(input.orgId);
  const overdueItems = waits.filter((item) => item.state === "late").toSorted(sortNeedsYou);
  const overdue = [
    ...overdueItems.slice(0, WEEKLY_CAP).map((item) => formatWaitLine(item, locale)),
    ...(overdueItems.length > WEEKLY_CAP ? [`and ${overdueItems.length - WEEKLY_CAP} more`] : []),
  ];

  const comingItems = waits
    .filter(
      (item) =>
        (item.state === "today" || item.state === "coming") &&
        item.by !== null &&
        item.by.slice(0, 10) <= horizon,
    )
    .toSorted(sortComing);
  const comingUp = [
    ...comingItems.slice(0, WEEKLY_CAP).map((item) => formatWaitLine(item, locale)),
    ...(comingItems.length > WEEKLY_CAP ? [`and ${comingItems.length - WEEKLY_CAP} more`] : []),
  ];

  // Generic per-person load over open waits across all Spaces (only for owner audience).
  const byPerson: Array<string> = [];
  if (ownerAudience && waits.length > 0) {
    const counts = new Map<string, { open: number; late: number }>();
    for (const item of waits)
      for (const holder of item.holders) {
        const entry = counts.get(holder) ?? { open: 0, late: 0 };
        entry.open += 1;
        if (item.state === "late") entry.late += 1;
        counts.set(holder, entry);
      }
    const names = yield* peopleNames(input.orgId, [...counts.keys()]);
    for (const [id, stat] of [...counts.entries()].toSorted(
      ([, a], [, b]) => b.late - a.late || b.open - a.open,
    )) {
      const name = names.get(id) ?? "Someone";
      byPerson.push(
        stat.late > 0
          ? `${name}: ${stat.open} waiting, ${stat.late} overdue`
          : `${name}: ${stat.open} waiting`,
      );
    }
  }

  const amounts =
    ownerAudience && input.chatId !== undefined
      ? unseenAmountLines(
          yield* unseenAmounts({ orgId: input.orgId, chatId: input.chatId, now: input.now }),
        )
      : [];
  const empty =
    figureGroups.length === 0 &&
    amounts.length === 0 &&
    overdue.length === 0 &&
    comingUp.length === 0 &&
    byPerson.length === 0;
  return { week, ownerAudience, figureGroups, amounts, overdue, comingUp, byPerson, empty };
});

const byDue = (a: SpaceWaitItem, b: SpaceWaitItem) =>
  (a.by ?? "").localeCompare(b.by ?? "") || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const factsOf = (items: ReadonlyArray<SpaceWaitItem>, at: number, zone: string) =>
  items.map((item) => waitFact(item, at, zone, formatWaitLine(item, AVALON_TEXT_LOCALE)));

/** What the pulse keeps when more is due than it lists: how many it left out. */
export const WAITS_OVERFLOW = "sense_overflow:space_waits";
const overflowOf = (count: number, at: number) =>
  overflowFact({ key: WAITS_OVERFLOW, count, plural: "waiting records", at });

/**
 * What is overdue or due today in every Space, as pulse facts for check-ins: the longest overdue
 * first, and a count of the rest. What has no date is in Waiting on you and the morning page only.
 * With `only`, just those records, every one of them, and the count of what is past the list.
 */
export const spaceWaitSenses = Effect.fn("SpaceBrief.senses")(function* (
  ctx: Pick<SenseContext, "orgId" | "at" | "zone">,
  only?: ReadonlySet<string>,
) {
  const due = (yield* readSpaceWaits({
    orgId: ctx.orgId,
    who: EVERYTHING,
    moment: clockOf(ctx.at, ctx.zone),
    dueBy: dayIn(ctx.at, ctx.zone),
  })).toSorted(byDue);
  const listed =
    only === undefined ? due.slice(0, SENSE_CAP) : due.filter((item) => only.has(item.id));
  const facts: Array<SensedFact> = factsOf(listed, ctx.at, ctx.zone);
  if (due.length > SENSE_CAP) facts.push(overflowOf(due.length - SENSE_CAP, ctx.at));
  return facts;
});

/**
 * The same as all of `people` may know it: only records, titles and dates each of them can open.
 * `among` has the waits the pulse holds; what they may see past those is counted.
 */
export const visibleSpaceWaitFacts = Effect.fn("SpaceBrief.visibleFacts")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly people: ReadonlyArray<AvalonPersonId>;
  readonly at: number;
  readonly zone: string;
  readonly among: ReadonlySet<string>;
  readonly countRest: boolean;
}) {
  if (input.people.length === 0) return [];
  const readers = yield* Effect.forEach(input.people, (personId) =>
    isOwnerPerson(input.orgId, personId).pipe(Effect.map((owner) => ({ personId, owner }))),
  );
  const due = yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers: yield* viewersOf(input.orgId, readers),
    moment: clockOf(input.at, input.zone),
    dueBy: dayIn(input.at, input.zone),
  });
  const listed = due.filter((item) => input.among.has(waitKey(item)));
  const facts: Array<SensedFact> = factsOf(listed, input.at, input.zone);
  if (input.countRest && due.length > listed.length)
    facts.push(overflowOf(due.length - listed.length, input.at));
  return facts;
});

/**
 * Whether something is late or due today for all of these readers, or, for owners, a figure.
 * With `todayOnly`, only what is due today counts.
 */
export const hasSpaceBriefNews = Effect.fn("SpaceBrief.hasNews")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly viewers: ReadonlyArray<{ readonly personId: AvalonPersonId; readonly owner: boolean }>;
  readonly at: number;
  readonly zone: string;
  readonly includeFigures: boolean;
  readonly todayOnly: boolean;
  readonly chatId?: AvalonChatId;
}) {
  const [first] = input.viewers;
  if (first === undefined) return false;
  if (input.includeFigures && input.viewers.every((viewer) => viewer.owner)) {
    const figures = yield* readSpaceBriefFigures({
      orgId: input.orgId,
      who: EVERYTHING,
      at: input.at,
      zone: input.zone,
      mode: "morning",
    });
    if (figures.length > 0) return true;
    if (
      input.chatId !== undefined &&
      (yield* unseenAmounts({ orgId: input.orgId, chatId: input.chatId, now: input.at })).length > 0
    )
      return true;
  }
  const today = dayIn(input.at, input.zone);
  const waits = yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers: yield* viewersOf(input.orgId, input.viewers),
    ...dueClock({ company: yield* ownerZone(input.orgId), reader: input.zone, at: input.at }),
    dueBy: today,
    ...(input.viewers.length === 1 && !first.owner ? { on: first.personId } : {}),
  });
  return waits.some((item) => !input.todayOnly || dueDayOf(item) === today);
});

/** Whether the company has a Space that is not paused. */
export const hasLiveSpaces = Effect.fn("SpaceBrief.hasLiveSpaces")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM avalon_engine_spaces
    WHERE org_id = ${orgId} AND paused = 0 LIMIT 1`;
  return row !== undefined;
});

/** Helper used by `AvalonPulse.pass` to wake when any Space record or definition changes. */
export const latestSpaceChangeSeq = Effect.fn("SpaceBrief.latestSeq")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq
    FROM avalon_engine_changes WHERE org_id = ${orgId}`;
  return row?.seq ?? 0;
});
