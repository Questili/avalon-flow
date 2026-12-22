import {
  AVALON_TASK_STATE_WORDS,
  formatAvalonWhen,
  type AvalonChatId,
  type AvalonChatMember,
  type AvalonChatPin,
  type AvalonGoal,
  type AvalonOrgId,
  type AvalonRecordKey,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { avalonFailureText } from "./avalonAnswers.ts";
import { avalonChatListRows } from "./avalonChatListRows.ts";
import { avalonCount } from "./avalonCount.ts";
import type { AvalonInboxView } from "./avalonInboxModel.ts";
import type { AvalonAvatarView, AvalonDirectory } from "./avalonScreenState.ts";
import { avalonWorkDueDays, avalonWorkDueZone, type AvalonWorkNames } from "./avalonWork.ts";

export type AvalonPinZones = Pick<AvalonWorkNames, "zone" | "readerZone">;

export interface AvalonPinView {
  readonly title: string;
  readonly line: string | null;
  readonly tone: "normal" | "late" | "muted";
  readonly opens: {
    readonly kind: "task" | "project" | "goal";
    readonly key: AvalonRecordKey;
  } | null;
}

export interface AvalonPinItem {
  readonly pin: AvalonChatPin;
  readonly view: AvalonPinView;
  readonly canUnpin: boolean;
}

export interface AvalonPinStrip {
  readonly items: ReadonlyArray<AvalonPinItem>;
  readonly count: number;
  readonly first: AvalonPinItem | null;
  readonly rest: number;
  readonly more: string | null;
  readonly largeLabel: string;
  readonly canUnpinAny: boolean;
  readonly hasActions: boolean;
}

export interface AvalonPinnableChat {
  readonly chatId: AvalonChatId;
  readonly title: string;
  readonly avatar: AvalonAvatarView;
  readonly company: boolean;
}

/** Shared copy for pinned live cards on web and phone. */
export const AVALON_PINS_COPY = {
  stripLabel: "Pinned in this chat",
  sheetTitle: "Pinned in this chat",
  pinToChat: "Pin to a chat",
  unpinFromChat: "Unpin from chat",
  moreCount: (rest: number) => `+${rest}`,
  largeCount: (count: number) => `${count} pinned`,
  noChats: "No chats you can pin to.",
  loadingChats: "Loading chats…",
  pinnedTo: (chatTitle: string) => `Pinned to ${chatTitle}.`,
  pinFailed: "Couldn't pin that.",
  unpinFailed: "Couldn't unpin that.",
  unpinLabel: (title: string) => `Unpin ${title} from chat`,
  openListLabel: (count: number) =>
    count === 1 ? "Show pinned item" : `Show all ${count} pinned items`,
} as const;

const daysText = (days: number) => avalonCount(days, "day");
const lateText = (days: number) => `${daysText(days)} late`;

const taskDue = (days: number) =>
  days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${daysText(days)}`;
const projectDue = (days: number) =>
  days === 0 ? "ends today" : days === 1 ? "ends tomorrow" : `ends in ${daysText(days)}`;

const weekday = (at: string, zone: string | null) =>
  formatAvalonWhen(DateTime.toEpochMillis(DateTime.makeUnsafe(at)), "weekdayShort", {
    zone: zone ?? undefined,
  });

const figures = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

export const avalonPinView = (
  pin: AvalonChatPin,
  now: Date,
  names: AvalonPinZones,
): AvalonPinView => {
  if (pin._tag === "gone")
    return { title: "No longer in Avalon Flow", line: null, tone: "muted", opens: null };
  if (pin._tag === "hidden")
    return { title: "A pin you can't open", line: null, tone: "muted", opens: null };

  const title = pin._tag === "project" ? pin.name : pin.title;
  const opens = { kind: pin._tag, key: pin.key };
  if (pin.state === "done" || pin.state === "dropped")
    return { title, line: AVALON_TASK_STATE_WORDS[pin.state], tone: "muted", opens };

  if (pin._tag === "goal") {
    const unit =
      pin.unit ?? { clients_won: "clients", tasks_done: "tasks", manual: "" }[pin.measure];
    const count = `${figures.format(pin.current)} of ${figures.format(pin.target)}`;
    const progress = unit.length === 0 ? count : `${count} ${unit}`;
    return {
      title,
      line: pin.behind ? `${progress} · behind` : progress,
      tone: pin.behind ? "late" : "normal",
      opens,
    };
  }
  if (pin._tag === "project") {
    const days = avalonWorkDueDays(
      { dueAt: pin.targetAt, dueAllDay: pin.targetAllDay },
      names,
      now,
    );
    const parts = [`${pin.done} of ${pin.total} done`];
    if (pin.late > 0) parts.push(`${pin.late} late`);
    if (days !== null) parts.push(days < 0 ? lateText(-days) : projectDue(days));
    return {
      title,
      line: parts.join(" · "),
      tone: pin.late > 0 || (days !== null && days < 0) ? "late" : "normal",
      opens,
    };
  }

  const days = avalonWorkDueDays(pin, names, now);
  const parts = [];
  if (pin.steps !== undefined) parts.push(`${pin.steps.done} of ${pin.steps.total} steps`);
  if (days !== null) {
    const due =
      days < 0
        ? lateText(-days)
        : pin.steps !== undefined && pin.dueAt !== null && days >= 2 && days <= 7
          ? `Due ${weekday(pin.dueAt, avalonWorkDueZone(pin.dueAllDay, names))}`
          : taskDue(days);
    parts.push(parts.length === 0 ? due : due.replace(/^Due/, "due"));
  }
  return {
    title,
    line: parts.length === 0 ? AVALON_TASK_STATE_WORDS[pin.state] : parts.join(" · "),
    tone: pin.late || (days !== null && days < 0) ? "late" : "normal",
    opens,
  };
};

export function avalonNextDayStart(now: Date, zones: ReadonlyArray<string | null>): Date | null {
  let earliest = Number.POSITIVE_INFINITY;
  for (const zone of new Set(zones)) {
    const zoned = DateTime.makeZoned(now, {
      timeZone: zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (Option.isNone(zoned)) continue;
    const next = DateTime.startOf(DateTime.add(zoned.value, { days: 1 }), "day");
    earliest = Math.min(earliest, DateTime.toEpochMillis(next));
  }
  return Number.isFinite(earliest) ? DateTime.toDateUtc(DateTime.makeUnsafe(earliest)) : null;
}

/** Whether this person holds an active writable membership in the chat. */
export function avalonChatMayWritePins(
  members: ReadonlyArray<AvalonChatMember>,
  personId: string | null,
): boolean {
  if (personId === null) return false;
  return members.some(
    (member) =>
      member.leftAt === null &&
      member.role !== "guest" &&
      member.principal._tag === "person" &&
      member.principal.personId === personId,
  );
}

/** Money goals can't be pinned in a chat; non-Money goals can. */
export const avalonGoalPinnable = (goal: Pick<AvalonGoal, "measure" | "currency">): boolean =>
  goal.measure !== "revenue_received" && goal.currency === undefined;

/** Shapes a chat's pinned list into the strip and popover/sheet model shared by web and phone. */
export function avalonPinStrip(
  pins: ReadonlyArray<AvalonChatPin>,
  views: ReadonlyArray<AvalonPinView>,
  options: {
    readonly canUnpin: boolean;
    readonly writable: boolean;
    /** Goals live inside Money on web and phone; without Money a pinned goal is a glance only. */
    readonly hasMoney?: boolean;
  },
): AvalonPinStrip {
  const canOpenGoal = options.hasMoney !== false;
  const items: Array<AvalonPinItem> = [];
  for (let index = 0; index < pins.length; index += 1) {
    const pin = pins[index];
    const rawView = views[index];
    if (pin === undefined || rawView === undefined) continue;
    const view =
      !canOpenGoal && rawView.opens?.kind === "goal" ? { ...rawView, opens: null } : rawView;
    items.push({
      pin,
      view,
      canUnpin: options.canUnpin && options.writable && pin._tag !== "hidden",
    });
  }
  const count = items.length;
  const rest = Math.max(0, count - 1);
  return {
    items,
    count,
    first: items[0] ?? null,
    rest,
    more: rest > 0 ? AVALON_PINS_COPY.moreCount(rest) : null,
    largeLabel: AVALON_PINS_COPY.largeCount(count),
    canUnpinAny: items.some((item) => item.canUnpin),
    hasActions: count > 1 || items.some((item) => item.view.opens !== null || item.canUnpin),
  };
}

/** The viewer's active writable chats in this org, in chat-list order. */
export function avalonPinnableChats(input: {
  readonly orgId: AvalonOrgId;
  readonly inbox: AvalonInboxView;
  readonly directory: AvalonDirectory;
}): ReadonlyArray<AvalonPinnableChat> {
  return avalonChatListRows(input.inbox, input.directory)
    .filter(
      (row) =>
        row.chat.orgId === input.orgId &&
        row.chat.archivedAt === null &&
        !row.retired &&
        row.chat.members.some(
          (member) =>
            member.leftAt === null &&
            member.role !== "guest" &&
            member.principal._tag === "person" &&
            input.directory.me.has(member.principal.personId),
        ),
    )
    .map((row) => ({
      chatId: row.chat.chatId,
      title: row.view.title ?? "Chat",
      avatar: row.view.avatar,
      company: row.company,
    }));
}

/** Plain words for a pin or unpin failure, keeping the server's refusal sentence verbatim. */
export const avalonPinFailureText = (cause: unknown, action: "pin" | "unpin"): string =>
  avalonFailureText(
    cause,
    action === "pin" ? AVALON_PINS_COPY.pinFailed : AVALON_PINS_COPY.unpinFailed,
  );
