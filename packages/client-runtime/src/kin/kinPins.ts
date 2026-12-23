import {
  KIN_TASK_STATE_WORDS,
  type KinChatId,
  type KinChatMember,
  type KinChatPin,
  type KinChatTaskRef,
  type KinOrgId,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { kinFailureText } from "./kinAnswers.ts";
import { kinChatListRows } from "./kinChatListRows.ts";
import { kinCount } from "./kinCount.ts";
import type { KinInboxView } from "./kinInboxModel.ts";
import type { KinAvatarView, KinDirectory } from "./kinScreenState.ts";
import { kinWorkDueDays, type KinWorkNames } from "./kinWork.ts";

export type KinPinZones = Pick<KinWorkNames, "zone" | "readerZone">;

export interface KinPinView {
  readonly title: string;
  readonly line: string | null;
  readonly tone: "normal" | "late" | "muted";
  /** The record it opens, in its Space. */
  readonly opens: { readonly key: string; readonly space: string } | null;
}

export interface KinPinItem {
  readonly pin: KinChatPin;
  readonly view: KinPinView;
  readonly canUnpin: boolean;
}

export interface KinPinStrip {
  readonly items: ReadonlyArray<KinPinItem>;
  readonly count: number;
  readonly first: KinPinItem | null;
  readonly rest: number;
  readonly more: string | null;
  readonly largeLabel: string;
  readonly canUnpinAny: boolean;
  readonly hasActions: boolean;
}

export interface KinPinnableChat {
  readonly chatId: KinChatId;
  readonly title: string;
  readonly avatar: KinAvatarView;
  readonly company: boolean;
}

/** Shared copy for pinned live cards on web and phone. */
export const KIN_PINS_COPY = {
  stripLabel: "Pinned in this chat",
  sheetTitle: "Pinned in this chat",
  pinToChat: msg("Pin to a chat"),
  pinDetail: msg("Everyone in the chat sees it at the top."),
  pin: msg("Pin"),
  unpin: msg("Unpin"),
  pinIn: (chat: string) => msg`Pin to ${{ chat }}`,
  unpinFrom: (chat: string) => msg`Unpin from ${{ chat }}`,
  unpinFromChat: "Unpin from chat",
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
export const kinRecordStep = ({ stage, state }: Pick<KinChatTaskRef, "stage" | "state">) =>
  stage ?? (stage === null && state === "open" ? null : KIN_TASK_STATE_WORDS[state]);

const daysText = (days: number) => kinCount(days, "day");
const lateText = (days: number) => `${daysText(days)} late`;

const taskDue = (days: number) =>
  days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${daysText(days)}`;

export const kinPinView = (pin: KinChatPin, now: Date, names: KinPinZones): KinPinView => {
  if (pin._tag === "gone")
    return { title: "No longer in Avalon Flow", line: null, tone: "muted", opens: null };
  if (pin._tag === "hidden")
    return { title: "A pin you can't open", line: null, tone: "muted", opens: null };

  const { title } = pin;
  const step = kinRecordStep(pin);
  const opens = { key: pin.key, space: pin.space };
  if (pin.state === "done" || pin.state === "dropped")
    return { title, line: step, tone: "muted", opens };
  const days = kinWorkDueDays(pin, names, now);
  return {
    title,
    line: days === null ? step : days < 0 ? lateText(-days) : taskDue(days),
    tone: pin.late || (days !== null && days < 0) ? "late" : "normal",
    opens,
  };
};

export function kinNextDayStart(now: Date, zones: ReadonlyArray<string | null>): Date | null {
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
export function kinChatMayWritePins(
  members: ReadonlyArray<KinChatMember>,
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
export function kinPinStrip(
  pins: ReadonlyArray<KinChatPin>,
  views: ReadonlyArray<KinPinView>,
  options: {
    readonly canUnpin: boolean;
    readonly writable: boolean;
  },
): KinPinStrip {
  const items: Array<KinPinItem> = [];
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
    more: rest > 0 ? KIN_PINS_COPY.moreCount(rest) : null,
    largeLabel: KIN_PINS_COPY.largeCount(count),
    canUnpinAny: items.some((item) => item.canUnpin),
    hasActions: count > 1 || items.some((item) => item.view.opens !== null || item.canUnpin),
  };
}

/** The viewer's active writable chats in this org, in chat-list order. */
export function kinPinnableChats(input: {
  readonly orgId: KinOrgId;
  readonly inbox: KinInboxView;
  readonly directory: KinDirectory;
}): ReadonlyArray<KinPinnableChat> {
  return kinChatListRows(input.inbox, input.directory)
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
export const kinPinFailureText = (cause: unknown, action: "pin" | "unpin"): string =>
  kinFailureText(cause, action === "pin" ? KIN_PINS_COPY.pinFailed : KIN_PINS_COPY.unpinFailed);
