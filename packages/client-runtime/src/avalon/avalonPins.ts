import type {
  AvalonChatId,
  AvalonChatMember,
  AvalonChatPin,
  AvalonChatTaskRef,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_TASK_STATE_WORDS } from "@t3tools/contracts/avalonWork";
import { msg } from "gt-i18n";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { avalonFailureText } from "./avalonAnswers.ts";
import { avalonChatListRows } from "./avalonChatListRows.ts";
import { avalonCount } from "./avalonCount.ts";
import type { AvalonInboxView } from "./avalonInboxModel.ts";
import type { AvalonAvatarView, AvalonDirectory } from "./avalonScreenState.ts";
import { avalonWorkDueDays, avalonWorkLateness, type AvalonWorkNames } from "./avalonWork.ts";

export type AvalonPinZones = Pick<AvalonWorkNames, "zone" | "readerZone">;

export interface AvalonPinView {
  readonly title: string;
  readonly line: string | null;
  readonly tone: "normal" | "late" | "muted";
  /** The record it opens, in its Space. */
  readonly opens: { readonly key: string; readonly space: string } | null;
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
  pinToChat: msg("Pin to a chat"),
  pinDetail: msg("Everyone in the chat sees it at the top."),
  pin: msg("Pin"),
  unpin: msg("Unpin"),
  pinIn: (chat: string) => msg`Pin to ${{ chat }}`,
  unpinFrom: (chat: string) => msg`Unpin from ${{ chat }}`,
  moreCount: (rest: number) => `+${rest}`,
  largeCount: (count: number) => `${count} pinned`,
  noChats: msg("No chats you can pin to."),
  loadingChats: msg("Loading chats…"),
  loadFailed: msg("Couldn't load your chats"),
  pinFailed: "Couldn't pin that.",
  unpinFailed: "Couldn't unpin that.",
  unpinLabel: (title: string) => `Unpin ${title} from chat`,
  openListLabel: (count: number) =>
    count === 1 ? "Show pinned item" : `Show all ${count} pinned items`,
} as const;

/** The step a record is on, in its Space's words; null for one that has no steps and isn't done. */
export const avalonRecordStep = ({ stage, state }: Pick<AvalonChatTaskRef, "stage" | "state">) =>
  stage ?? (stage === null && state === "open" ? null : AVALON_TASK_STATE_WORDS[state]);

const daysText = (days: number) => avalonCount(days, "day");

const taskDue = (days: number) =>
  days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${daysText(days)}`;

export const avalonPinView = (
  pin: AvalonChatPin,
  now: Date,
  names: AvalonPinZones,
): AvalonPinView => {
  if (pin._tag === "gone")
    return { title: "No longer in Avalon Flow", line: null, tone: "muted", opens: null };
  if (pin._tag === "hidden")
    return { title: "A pin you can't open", line: null, tone: "muted", opens: null };

  const { title } = pin;
  const step = avalonRecordStep(pin);
  const opens = { key: pin.key, space: pin.space };
  if (pin.state === "done" || pin.state === "dropped")
    return { title, line: step, tone: "muted", opens };
  const since = avalonWorkLateness(pin, names, now);
  const days = avalonWorkDueDays(pin, names, now);
  return {
    title,
    line:
      since !== null
        ? since.days > 0
          ? since.late
          : `${since.late} · ${since.due}`
        : days === null
          ? step
          : taskDue(days),
    tone: pin.late || since !== null ? "late" : "normal",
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

/** Shapes a chat's pinned list into the strip and popover/sheet model shared by web and phone. */
export function avalonPinStrip(
  pins: ReadonlyArray<AvalonChatPin>,
  views: ReadonlyArray<AvalonPinView>,
  options: {
    readonly canUnpin: boolean;
    readonly writable: boolean;
  },
): AvalonPinStrip {
  const items: Array<AvalonPinItem> = [];
  for (let index = 0; index < pins.length; index += 1) {
    const pin = pins[index];
    const view = views[index];
    if (pin === undefined || view === undefined) continue;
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
