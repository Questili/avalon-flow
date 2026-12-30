import type { AvalonDesktopNotice } from "@t3tools/contracts/avalonPush";
import type { ClientSettings } from "@t3tools/contracts/settings";

import type { AvalonChatListRow } from "./avalonChatListRows.ts";
import { avalonNotificationDestination } from "./avalonNotificationDestination.ts";

export function avalonDefaultNotificationMode(input: {
  readonly avalonWebOnly: boolean;
  readonly inAvalonDesktopWindow: boolean;
}): ClientSettings["notificationMode"] {
  return input.avalonWebOnly || input.inAvalonDesktopWindow ? "notifications-and-sound" : "off";
}

export type AvalonAlertPermission = "granted" | "denied" | "default" | "insecure";

export function avalonAlertSettingsNotice(input: {
  readonly mode: ClientSettings["notificationMode"];
  readonly permission: AvalonAlertPermission;
  readonly desktop: boolean;
}): {
  readonly status: string | null;
  readonly problem: string | null;
  readonly canAsk: boolean;
} {
  if (input.mode === "off" || input.mode === "sound" || input.permission === "granted") {
    return { status: null, problem: null, canAsk: false };
  }
  if (input.permission === "insecure") {
    return { status: null, problem: AVALON_MESSAGE_ALERTS.needsSecure, canAsk: false };
  }
  if (input.permission === "denied") {
    return {
      status: AVALON_MESSAGE_ALERTS.blockedStatus,
      problem: input.desktop ? AVALON_MESSAGE_ALERTS.blockedDesktop : AVALON_MESSAGE_ALERTS.blocked,
      canAsk: false,
    };
  }
  return { status: null, problem: null, canAsk: true };
}

/**
 * The one-time line on a web Avalon page that asks the browser for banners: only where Settings
 * would offer Allow alerts, only after a message came in where the person wasn't looking (so not
 * on a new person's first screen), and never again once dismissed.
 */
export function avalonAlertNoticeShows(input: {
  readonly mode: ClientSettings["notificationMode"];
  readonly permission: AvalonAlertPermission;
  readonly desktop: boolean;
  readonly heardMessage: boolean;
  readonly dismissed: boolean;
}): boolean {
  if (input.desktop || input.dismissed || !input.heardMessage) return false;
  return avalonAlertSettingsNotice(input).canAsk;
}

export function avalonDesktopNoticeShows(
  notice: Pick<AvalonDesktopNotice, "ring">,
  {
    looking,
    mode,
  }: { readonly looking: boolean; readonly mode: ClientSettings["notificationMode"] },
): { readonly banner: boolean; readonly sound: boolean } | null {
  if (looking || mode === "off") return null;
  return {
    banner: mode === "notifications" || mode === "notifications-and-sound",
    sound: notice.ring && (mode === "sound" || mode === "notifications-and-sound"),
  };
}

/**
 * How a server-filtered notice (`avalon.push.desktopNotices`) renders on desktop or browser:
 * by the system when away, as an in-app toast when looking at another chat, and silent on screen.
 */
export function avalonNoticeAction(
  notice: Pick<AvalonDesktopNotice, "ring"> & {
    readonly data: {
      readonly chatId?: string | undefined;
      readonly cleared?: true | undefined;
      readonly topic?: string | undefined;
    };
  },
  where: {
    readonly looking: boolean;
    readonly mode: ClientSettings["notificationMode"];
    readonly onScreenChatId: string | null;
  },
):
  | { readonly kind: "none" }
  | { readonly kind: "inApp" }
  | { readonly kind: "system"; readonly banner: boolean; readonly sound: boolean } {
  if (where.mode === "off" || notice.data.cleared === true) return { kind: "none" };
  if (where.looking) {
    if (
      (!notice.ring && notice.data.topic !== undefined) ||
      (where.onScreenChatId !== null && notice.data.chatId === where.onScreenChatId)
    ) {
      return { kind: "none" };
    }
    return { kind: "inApp" };
  }
  const system = avalonDesktopNoticeShows(notice, { looking: false, mode: where.mode });
  return system === null ? { kind: "none" } : { kind: "system", ...system };
}

/** Chat id to dismiss a shown OS alert for when the server clears a withdrawn chat notice. */
export const avalonDismissedAlertChat = (
  notice: Pick<AvalonDesktopNotice, "data">,
): string | null =>
  notice.data.cleared === true && notice.data.chatId !== undefined ? notice.data.chatId : null;

export const avalonDesktopNoticeDestination = ({ data }: AvalonDesktopNotice) => {
  if (data.landing?._tag === "bell") return data.landing;
  const to = avalonNotificationDestination({ chatId: data.chatId, subject: data.subject });
  // A task chat's message names no subject: it lands at itself through `landing`.
  const landing = data.landing;
  return to?._tag === "chat" &&
    to.messageId === null &&
    landing?._tag === "chat" &&
    landing.chatId === to.chatId &&
    landing.messageId !== undefined
    ? { ...to, messageId: landing.messageId }
    : to;
};

/**
 * What a device that is open but not looked at alerts for: a chat whose unread count rose since
 * the last look. The first look alerts for nothing, so opening Avalon doesn't replay old messages.
 */
export const AVALON_MESSAGE_ALERTS = {
  title: "Notifications",
  label: "Message alerts",
  detail: "On this computer, when Avalon Flow isn't in front",
  needsSecure:
    "Alerts need the desktop app, or Avalon Flow open at a secure (https) address. Sound only still works.",
  unavailable: "This browser can't show alerts. Sound only still works.",
  blocked:
    "Alerts from Avalon Flow are blocked in this browser. Allow alerts in browser settings. Sound only still works.",
  blockedDesktop:
    "Alerts from Avalon Flow are blocked on this computer. Allow alerts in system settings. Sound only still works.",
  blockedStatus: "Blocked",
  needsPermissionTitle: "Alerts need permission",
  needsPermissionDetail: "No alert banners show until allowed here.",
  allow: "Allow alerts",
  /** The in-app notice's button, which opens what the message is about. */
  open: "Open",
};

const avalonUnreadSeen = (rows: ReadonlyArray<AvalonChatListRow>): ReadonlyMap<string, number> =>
  new Map(rows.map((row) => [row.chat.chatId, row.view.unread]));

export type AvalonShownAlert = { readonly environmentId: string; readonly chatId: string };

/**
 * Of the alerts this computer showed, those of `environmentId`'s chats settled now: read on any
 * device, or no longer in the person's list there. Another host's alerts are never judged by
 * this host's list. Their alert is taken down, as the phone's is withdrawn.
 */
export const avalonSettledAlertChats = <A extends AvalonShownAlert>(
  shown: Iterable<A>,
  environmentId: string,
  rows: ReadonlyArray<AvalonChatListRow>,
): ReadonlyArray<A> => {
  const unread = avalonUnreadSeen(rows);
  return [...shown].filter(
    (alert) => alert.environmentId === environmentId && (unread.get(alert.chatId) ?? 0) === 0,
  );
};
