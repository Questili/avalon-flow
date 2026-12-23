import type { KinDesktopNotice } from "@t3tools/contracts";
import type { ClientSettings } from "@t3tools/contracts/settings";

import type { KinChatListRow } from "./kinChatListRows.ts";
import { kinNotificationDestination } from "./kinNotificationDestination.ts";

export function kinDefaultNotificationMode(input: {
  readonly kinWebOnly: boolean;
  readonly inKinDesktopWindow: boolean;
}): ClientSettings["notificationMode"] {
  return input.kinWebOnly || input.inKinDesktopWindow ? "notifications-and-sound" : "off";
}

export type KinAlertPermission = "granted" | "denied" | "default" | "insecure";

export function kinAlertSettingsNotice(input: {
  readonly mode: ClientSettings["notificationMode"];
  readonly permission: KinAlertPermission;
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
    return { status: null, problem: KIN_MESSAGE_ALERTS.needsSecure, canAsk: false };
  }
  if (input.permission === "denied") {
    return {
      status: KIN_MESSAGE_ALERTS.blockedStatus,
      problem: input.desktop ? KIN_MESSAGE_ALERTS.blockedDesktop : KIN_MESSAGE_ALERTS.blocked,
      canAsk: false,
    };
  }
  return { status: null, problem: null, canAsk: true };
}

/**
 * The one-time line on a web Kin page that asks the browser for banners: only where Settings
 * would offer Allow alerts, only after a message came in where the person wasn't looking (so not
 * on a new person's first screen), and never again once dismissed.
 */
export function kinAlertNoticeShows(input: {
  readonly mode: ClientSettings["notificationMode"];
  readonly permission: KinAlertPermission;
  readonly desktop: boolean;
  readonly heardMessage: boolean;
  readonly dismissed: boolean;
}): boolean {
  if (input.desktop || input.dismissed || !input.heardMessage) return false;
  return kinAlertSettingsNotice(input).canAsk;
}

export function kinDesktopNoticeShows(
  notice: Pick<KinDesktopNotice, "ring">,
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
 * How a server-filtered notice (`kin.push.desktopNotices`) renders on desktop or browser:
 * by the system when away, as an in-app toast when looking at another chat, and silent on screen.
 */
export function kinNoticeAction(
  notice: Pick<KinDesktopNotice, "ring"> & {
    readonly data: { readonly chatId?: string | undefined };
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
  if (where.mode === "off") return { kind: "none" };
  if (where.looking) {
    if (where.onScreenChatId !== null && notice.data.chatId === where.onScreenChatId) {
      return { kind: "none" };
    }
    return { kind: "inApp" };
  }
  const system = kinDesktopNoticeShows(notice, { looking: false, mode: where.mode });
  return system === null ? { kind: "none" } : { kind: "system", ...system };
}

export const kinDesktopNoticeDestination = ({ data }: KinDesktopNotice) => {
  if (data.landing?._tag === "bell") return data.landing;
  const to = kinNotificationDestination({ chatId: data.chatId, subject: data.subject });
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
 * the last look. The first look alerts for nothing, so opening Kin doesn't replay old messages.
 */
export const KIN_MESSAGE_ALERTS = {
  title: "Notifications",
  purpose:
    "How Avalon Flow alerts you here, and when it keeps quiet. Your phone's alerts are set on the phone.",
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

const kinUnreadSeen = (rows: ReadonlyArray<KinChatListRow>): ReadonlyMap<string, number> =>
  new Map(rows.map((row) => [row.chat.chatId, row.view.unread]));

export type KinShownAlert = { readonly environmentId: string; readonly chatId: string };

/**
 * Of the alerts this computer showed, those of `environmentId`'s chats settled now: read on any
 * device, or no longer in the person's list there. Another host's alerts are never judged by
 * this host's list. Their alert is taken down, as the phone's is withdrawn.
 */
export const kinSettledAlertChats = <A extends KinShownAlert>(
  shown: Iterable<A>,
  environmentId: string,
  rows: ReadonlyArray<KinChatListRow>,
): ReadonlyArray<A> => {
  const unread = kinUnreadSeen(rows);
  return [...shown].filter(
    (alert) => alert.environmentId === environmentId && (unread.get(alert.chatId) ?? 0) === 0,
  );
};
