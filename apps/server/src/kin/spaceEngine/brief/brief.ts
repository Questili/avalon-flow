import {
  formatKinWhen,
  KIN_TEXT_LOCALE,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  type KinChatId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { addDays } from "../../dayText.ts";
import { isOwnerLevelSql } from "../../people/KinAccess.ts";
import type { SenseContext, SensedFact } from "../../pulse/senses/shared.ts";
import { homeCurrency } from "../../work/companyProfile.ts";
import { dayIn, timeIn } from "../../work/money.ts";
import { fold } from "../../work/nameMatch.ts";
import { ownerZone, startOfDay } from "../../work/recordRows.ts";
import type { SpaceStore, Who } from "../types.ts";
import { readSpaceBriefFigures, type SpaceBriefFigureGroup } from "./figures.ts";
import {
  readSharedSpaceWaits,
  readSpaceWaits,
  spaceStoreForBrief,
  waitKey,
  type SpaceWaitItem,
} from "./waits.ts";

const SHOWN = 8;
const WEEKLY_CAP = 20;
const COMING_DAYS = 7;

const overdueText = (days: number) =>
  days === 0 ? "overdue since today" : days === 1 ? "1 day overdue" : `${days} days overdue`;

const formatDay = (day: string, zone: string) =>
  formatKinWhen(Date.parse(`${day.slice(0, 10)}T12:00:00Z`), "day", {
    zone,
    locale: KIN_TEXT_LOCALE,
  });

export const formatWaitLine = (item: SpaceWaitItem, zone: string) => {
  const place = `${item.title} (${item.spaceName})`;
  const note = item.say ? `: ${item.say}` : "";
  if (item.state === "late") return `${place}, ${overdueText(item.daysOverdue ?? 0)}${note}.`;
  if (item.state === "today") return `${place}, due today${note}.`;
  if (item.state === "coming" && item.by !== null)
    return `${place}, due ${formatDay(item.by, zone)}${note}.`;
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
  readonly empty: boolean;
}

/** One person's morning brief from Spaces: what waits on them, plus Space brief figures for owners. */
export const buildPersonMorning = Effect.fn("SpaceBrief.personMorning")(function* (input: {
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
  readonly owner: boolean;
  readonly at: number;
  readonly zone: string;
  readonly home?: string | undefined;
  readonly store?: SpaceStore | undefined;
}) {
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0)
    return { needsYou: [], comingUp: [], figureGroups: [], empty: true };
  const who = yield* store.who(input.orgId, { id: input.personId, owner: input.owner });
  const home = input.home ?? (yield* homeCurrency(input.orgId));
  const waits = yield* readSpaceWaits({
    orgId: input.orgId,
    who,
    at: input.at,
    zone: input.zone,
    home,
    store,
    company,
    forPersonId: input.personId,
  });
  const today = dayIn(input.at, input.zone);
  const horizon = addDays(today, COMING_DAYS);
  const needsYou = waits
    .filter((item) => item.state === "late" || item.state === "today" || item.state === "open")
    .toSorted(sortNeedsYou)
    .map((item) => ({ item, line: formatWaitLine(item, input.zone) }));
  const comingUp = waits
    .filter(
      (item) => item.state === "coming" && item.by !== null && item.by.slice(0, 10) <= horizon,
    )
    .toSorted(sortComing)
    .map((item) => ({ item, line: formatWaitLine(item, input.zone) }));
  const figureGroups = input.owner
    ? yield* readSpaceBriefFigures({
        orgId: input.orgId,
        who,
        at: input.at,
        zone: input.zone,
        home,
        mode: "morning",
        store,
        company,
      })
    : [];
  const empty = needsYou.length === 0 && comingUp.length === 0 && figureGroups.length === 0;
  return { needsYou, comingUp, figureGroups, empty };
});

export const formatMorningSections = (sections: {
  readonly needsYou: ReadonlyArray<string>;
  readonly figureGroups?: ReadonlyArray<SpaceBriefFigureGroup>;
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
    ...block("Coming up", sections.comingUp),
  ].join("\n\n");
};

export const isOwnerPerson = Effect.fn("SpaceBrief.isOwner")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM kin_people p
    WHERE p.org_id = ${orgId} AND p.person_id = ${personId} AND p.removed_at IS NULL
      AND ${sql.literal(isOwnerLevelSql("p"))} LIMIT 1`;
  return row !== undefined;
});

const chatReaders = Effect.fn("SpaceBrief.chatReaders")(function* (
  orgId: KinOrgId,
  chatId: KinChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ personId: KinPersonId }>`SELECT person_id AS "personId"
    FROM kin_chat_members WHERE org_id = ${orgId} AND chat_id = ${chatId}
      AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`;
  const readers: Array<{ readonly personId: KinPersonId; readonly owner: boolean }> = [];
  for (const row of rows) {
    readers.push({ personId: row.personId, owner: yield* isOwnerPerson(orgId, row.personId) });
  }
  return readers;
});

/**
 * Morning brief lines for whoever reads `chatId`:
 * - Owner-only chats receive Space figures marked for the brief + late/due-today waits.
 * - Any chat with a non-owner receives NO owner figures, and only waits every reader may open.
 * - Quiet (`[]`) when there is nothing to say.
 */
export const briefLinesForChat = Effect.fn("SpaceBrief.linesForChat")(function* (input: {
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
  readonly now: number;
  readonly said?: string | undefined;
  readonly store?: SpaceStore | undefined;
}) {
  const readers = yield* chatReaders(input.orgId, input.chatId);
  if (readers.length === 0) return [] as ReadonlyArray<string>;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0) return [] as ReadonlyArray<string>;
  const zone = yield* ownerZone(input.orgId);
  const home = yield* homeCurrency(input.orgId);
  const allOwners = readers.every((reader) => reader.owner);
  const said = ` ${fold(input.said ?? "")} `;
  const alreadySaid = (label: string) => {
    const folded = fold(label);
    return folded !== "" && said.includes(` ${folded} `);
  };
  const lines: Array<string> = [];

  if (allOwners) {
    const ownerWho: Who = { id: readers[0]!.personId, owner: true, roles: [] };
    const groups = yield* readSpaceBriefFigures({
      orgId: input.orgId,
      who: ownerWho,
      at: input.now,
      zone,
      home,
      mode: "morning",
      store,
      company,
    });
    for (const group of groups) {
      for (const figure of group.figures) {
        const line = `${group.spaceName}: ${formatFigureLine(figure)}.`;
        if (!alreadySaid(`${group.spaceName} ${figure.label}`)) lines.push(line);
      }
    }
    const waits = (yield* readSpaceWaits({
      orgId: input.orgId,
      who: ownerWho,
      at: input.now,
      zone,
      home,
      store,
      company,
    }))
      .filter((item) => item.state === "late" || item.state === "today")
      .toSorted(sortNeedsYou);
    for (const item of waits.slice(0, SHOWN)) {
      if (!alreadySaid(item.title)) lines.push(formatWaitLine(item, zone));
    }
    if (waits.length > SHOWN) lines.push(`and ${waits.length - SHOWN} more waiting.`);
    return lines;
  }

  // Group or non-owner chat: strictly intersection of waits visible to every reader, never owner figures.
  const viewers = yield* Effect.forEach(readers, (reader) =>
    store.who(input.orgId, { id: reader.personId, owner: reader.owner }),
  );
  const waits = (yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers,
    at: input.now,
    zone,
    home,
    store,
  }))
    .filter((item) => item.state === "late" || item.state === "today")
    .toSorted(sortNeedsYou);
  for (const item of waits.slice(0, SHOWN)) {
    if (!alreadySaid(item.title)) lines.push(formatWaitLine(item, zone));
  }
  if (waits.length > SHOWN) lines.push(`and ${waits.length - SHOWN} more waiting.`);
  return lines;
});

export interface WeeklySpaceBrief {
  readonly week: string;
  readonly ownerAudience: boolean;
  readonly figureGroups: ReadonlyArray<SpaceBriefFigureGroup>;
  readonly overdue: ReadonlyArray<string>;
  readonly comingUp: ReadonlyArray<string>;
  readonly byPerson: ReadonlyArray<string>;
  readonly empty: boolean;
}

/** Weekly brief computed purely from live Spaces, respecting chat audience sight. */
export const buildWeeklySpaceBrief = Effect.fn("SpaceBrief.weekly")(function* (input: {
  readonly orgId: KinOrgId;
  readonly now: number;
  readonly chatId?: KinChatId | undefined;
  readonly store?: SpaceStore | undefined;
}) {
  const zone = yield* ownerZone(input.orgId);
  const home = yield* homeCurrency(input.orgId);
  const today = dayIn(input.now, zone);
  const weekFrom = addDays(today, -7);
  const weekTo = addDays(today, -1);
  const week = `${weekFrom} to ${weekTo}`;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0)
    return {
      week,
      ownerAudience: true,
      figureGroups: [],
      overdue: [],
      comingUp: [],
      byPerson: [],
      empty: true,
    };

  const readers =
    input.chatId === undefined ? undefined : yield* chatReaders(input.orgId, input.chatId);
  if (readers !== undefined && readers.length === 0)
    return {
      week,
      ownerAudience: false,
      figureGroups: [],
      overdue: [],
      comingUp: [],
      byPerson: [],
      empty: true,
    };
  const ownerAudience = readers === undefined || readers.every((reader) => reader.owner);
  const horizon = addDays(today, COMING_DAYS);

  const waits = ownerAudience
    ? yield* readSpaceWaits({
        orgId: input.orgId,
        who: { id: readers?.[0]?.personId ?? "", owner: true, roles: [] },
        at: input.now,
        zone,
        home,
        store,
        company,
      })
    : yield* readSharedSpaceWaits({
        orgId: input.orgId,
        viewers: yield* Effect.forEach(readers!, (reader) =>
          store.who(input.orgId, { id: reader.personId, owner: reader.owner }),
        ),
        at: input.now,
        zone,
        home,
        store,
      });

  const figureGroups = ownerAudience
    ? yield* readSpaceBriefFigures({
        orgId: input.orgId,
        who: { id: readers?.[0]?.personId ?? "", owner: true, roles: [] },
        at: input.now,
        zone,
        home,
        mode: "weekly",
        store,
        company,
      })
    : [];

  const overdueItems = waits.filter((item) => item.state === "late").toSorted(sortNeedsYou);
  const overdue = [
    ...overdueItems.slice(0, WEEKLY_CAP).map((item) => formatWaitLine(item, zone)),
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
    ...comingItems.slice(0, WEEKLY_CAP).map((item) => formatWaitLine(item, zone)),
    ...(comingItems.length > WEEKLY_CAP ? [`and ${comingItems.length - WEEKLY_CAP} more`] : []),
  ];

  // Generic per-person load over open waits across all Spaces (only for owner audience).
  const byPerson: Array<string> = [];
  if (ownerAudience && waits.length > 0) {
    const counts = new Map<string, { open: number; late: number }>();
    for (const item of waits) {
      for (const personId of item.who) {
        const entry = counts.get(personId) ?? { open: 0, late: 0 };
        entry.open += 1;
        if (item.state === "late") entry.late += 1;
        counts.set(personId, entry);
      }
    }
    const sql = yield* SqlClient.SqlClient;
    const ids = [...counts.keys()];
    const names = new Map(
      (yield* sql<{ id: string; name: string }>`SELECT person_id AS id, display_name AS name
        FROM kin_people WHERE org_id = ${input.orgId} AND ${sql.in("person_id", ids)}`).map(
        ({ id, name }) => [id, name],
      ),
    );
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

  const empty =
    figureGroups.length === 0 &&
    overdue.length === 0 &&
    comingUp.length === 0 &&
    byPerson.length === 0;
  return { week, ownerAudience, figureGroups, overdue, comingUp, byPerson, empty };
});

const toWaitFact = (item: SpaceWaitItem, at: number, zone: string): SensedFact | undefined => {
  if (item.state === "coming") return undefined;
  const key = waitKey(item);
  const dueMs =
    item.by !== null
      ? item.by.length === 10
        ? startOfDay(item.by, zone)
        : Date.parse(`${item.by}:00Z`)
      : at;
  const sinceMs = Number.isFinite(dueMs) && dueMs <= at ? dueMs : at;
  const hoursLate =
    item.state === "late" && Number.isFinite(dueMs)
      ? Math.max(1, Math.floor((at - dueMs) / 3_600_000))
      : 0;
  const sense = item.state === "open" ? ("entry_check" as const) : ("entry_late" as const);
  const factKey = item.state === "today" ? `${key}:soon=${item.by?.slice(0, 10) ?? ""}` : key;
  const actor =
    item.who.length === 1
      ? ({ _tag: "person" as const, personId: KinPersonId.make(item.who[0]!) } as const)
      : ({ _tag: "owner" as const } as const);
  return {
    sense,
    family: "work",
    key: factKey,
    subject: {
      kind: "record",
      key: item.id,
      title: item.title,
      recordId: KinRecordId.make(item.id),
    },
    scope: {},
    since: DateTime.makeUnsafe(sinceMs),
    ...(item.state === "late"
      ? {
          measure: {
            value: hoursLate,
            unit: "hours" as const,
            threshold: 24,
            from: { _tag: "default" as const },
          },
        }
      : item.state === "today"
        ? {
            measure: {
              value: 0,
              unit: "hours" as const,
              threshold: 24,
              from: { _tag: "default" as const },
            },
          }
        : {}),
    consequence: formatWaitLine(item, zone),
    actor,
    sensitive: false,
    wake: "brief",
  };
};

/**
 * Turns active Space waits (overdue, due today, or undated active waits) into generic pulse facts
 * so check-ins and holder notices work across every Space with zero domain knowledge.
 */
export const spaceWaitSenses = Effect.fn("SpaceBrief.senses")(function* (
  ctx: SenseContext,
  store?: SpaceStore,
) {
  const activeStore = store ?? (yield* spaceStoreForBrief());
  const company = yield* activeStore.company(ctx.orgId);
  if (company.sources.length === 0) return [] as ReadonlyArray<SensedFact>;
  const waits = yield* readSpaceWaits({
    orgId: ctx.orgId,
    who: { id: "", owner: true, roles: [] },
    at: ctx.at,
    zone: ctx.zone,
    store: activeStore,
    company,
  });
  return waits.flatMap((item) => {
    const fact = toWaitFact(item, ctx.at, ctx.zone);
    return fact === undefined ? [] : [fact];
  });
});

/**
 * Returns Space wait facts computed strictly through the intersection of every person's sight,
 * so hidden records, titles, and due dates never leak to teammates or group chats.
 */
export const visibleSpaceWaitFacts = Effect.fn("SpaceBrief.visibleFacts")(function* (input: {
  readonly orgId: KinOrgId;
  readonly people: ReadonlyArray<KinPersonId>;
  readonly at: number;
  readonly zone: string;
  readonly store?: SpaceStore | undefined;
}) {
  if (input.people.length === 0) return [] as ReadonlyArray<SensedFact>;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0) return [] as ReadonlyArray<SensedFact>;
  const viewers: Array<Who> = [];
  for (const personId of input.people) {
    const owner = yield* isOwnerPerson(input.orgId, personId);
    viewers.push(yield* store.who(input.orgId, { id: personId, owner }));
  }
  const shared = yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers,
    at: input.at,
    zone: input.zone,
    store,
  });
  return shared.flatMap((item) => {
    const fact = toWaitFact(item, input.at, input.zone);
    return fact === undefined ? [] : [fact];
  });
});

/** Whether any live Space has waits due/late for this viewer, or (for owners) non-zero brief figures. */
export const hasSpaceBriefNews = Effect.fn("SpaceBrief.hasNews")(function* (input: {
  readonly orgId: KinOrgId;
  readonly viewers: ReadonlyArray<{ readonly personId: KinPersonId; readonly owner: boolean }>;
  readonly at: number;
  readonly zone: string;
  readonly includeFigures: boolean;
  readonly store?: SpaceStore | undefined;
}) {
  if (input.viewers.length === 0) return false;
  const store = input.store ?? (yield* spaceStoreForBrief());
  const company = yield* store.company(input.orgId);
  if (company.sources.length === 0) return false;
  const allOwners = input.viewers.every((viewer) => viewer.owner);
  if (allOwners && input.includeFigures) {
    const figures = yield* readSpaceBriefFigures({
      orgId: input.orgId,
      who: { id: input.viewers[0]!.personId, owner: true, roles: [] },
      at: input.at,
      zone: input.zone,
      mode: "morning",
      store,
      company,
    });
    if (figures.length > 0) return true;
  }
  const whos = yield* Effect.forEach(input.viewers, (viewer) =>
    store.who(input.orgId, { id: viewer.personId, owner: viewer.owner }),
  );
  const waits = yield* readSharedSpaceWaits({
    orgId: input.orgId,
    viewers: whos,
    at: input.at,
    zone: input.zone,
    store,
    ...(input.viewers.length === 1 && !allOwners
      ? { forPersonId: input.viewers[0]!.personId }
      : {}),
  });
  return waits.some((item) => item.state === "late" || item.state === "today");
});

/** Ensure a quick check that waits/figures don't leak past the company's live Spaces. */
export const hasLiveSpaces = Effect.fn("SpaceBrief.hasLiveSpaces")(function* (orgId: KinOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`SELECT 1 FROM kin_engine_spaces
    WHERE org_id = ${orgId} AND paused = 0 LIMIT 1`;
  return row !== undefined;
});

/** Helper used by `KinPulse.pass` to wake when any Space record or definition changes. */
export const latestSpaceChangeSeq = Effect.fn("SpaceBrief.latestSeq")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ seq: number | null }>`SELECT MAX(seq) AS seq
    FROM kin_engine_changes WHERE org_id = ${orgId}`;
  return row?.seq ?? 0;
});

export const spaceClockNow = (at: number, zone: string) => timeIn(at, zone).slice(0, 16);
export { waitKey } from "./waits.ts";
