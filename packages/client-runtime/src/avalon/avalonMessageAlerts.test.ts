import type { ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import type { AvalonChatListRow } from "./avalonChatListRows.ts";
import {
  AVALON_MESSAGE_ALERTS,
  avalonAlertNoticeShows,
  avalonAlertSettingsNotice,
  avalonDefaultNotificationMode,
  avalonDesktopNoticeDestination,
  avalonDesktopNoticeShows,
  avalonDismissedAlertChat,
  avalonNoticeAction,
  avalonSettledAlertChats,
} from "./avalonMessageAlerts.ts";

const row = (chatId: string, unread: number, muted = false) =>
  ({
    chat: { chatId },
    view: { title: chatId, unread, muted },
    author: null,
    preview: "Invented line",
  }) as unknown as AvalonChatListRow;

describe("avalonNoticeAction", () => {
  it("routes server-filtered notices to OS alerts when away, in-app toasts on another chat, and silent on screen or off", () => {
    const notice = (chatId: string, ring = true) => ({ ring, data: { chatId } });
    expect(
      avalonNoticeAction(notice("a"), {
        looking: false,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "system", banner: true, sound: true });
    expect(
      avalonNoticeAction(notice("a"), {
        looking: true,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "none" });
    expect(
      avalonNoticeAction(notice("b"), {
        looking: true,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "inApp" });
    expect(
      avalonNoticeAction(notice("b"), {
        looking: false,
        mode: "off",
        onScreenChatId: null,
      }),
    ).toEqual({ kind: "none" });
    // Cleared withdrawal notices never pop an OS banner or toast, and silent restates update
    // OS alerts when away without popping fresh in-app toasts while looking at Avalon.
    expect(
      avalonNoticeAction(
        { ring: false, data: { chatId: "b", topic: "c:b", cleared: true } },
        { looking: false, mode: "notifications-and-sound", onScreenChatId: null },
      ),
    ).toEqual({ kind: "none" });
    expect(
      avalonNoticeAction(
        { ring: false, data: { chatId: "b", topic: "c:b" } },
        { looking: true, mode: "notifications-and-sound", onScreenChatId: "a" },
      ),
    ).toEqual({ kind: "none" });
    expect(
      avalonNoticeAction(
        { ring: false, data: { chatId: "b", topic: "c:b" } },
        { looking: false, mode: "notifications-and-sound", onScreenChatId: "a" },
      ),
    ).toEqual({ kind: "system", banner: true, sound: false });
    expect(avalonDismissedAlertChat({ data: { chatId: "b", cleared: true } as never })).toBe("b");
    expect(avalonDismissedAlertChat({ data: { chatId: "b" } as never })).toBeNull();
    const desktopCases = {
      off: [null, null],
      notifications: [
        { banner: true, sound: false },
        { banner: true, sound: false },
      ],
      sound: [
        { banner: false, sound: false },
        { banner: false, sound: true },
      ],
      "notifications-and-sound": [
        { banner: true, sound: false },
        { banner: true, sound: true },
      ],
    } as const satisfies Record<ClientSettings["notificationMode"], readonly [unknown, unknown]>;
    for (const mode in desktopCases) {
      const setting = mode as keyof typeof desktopCases;
      for (const ring of [false, true]) {
        expect(avalonDesktopNoticeShows({ ring }, { looking: true, mode: setting })).toBeNull();
        expect(avalonDesktopNoticeShows({ ring }, { looking: false, mode: setting })).toEqual(
          desktopCases[setting][ring ? 1 : 0],
        );
      }
    }
  });
});

describe("avalonSettledAlertChats", () => {
  it("takes down a shown alert once its chat is read anywhere, or gone from the list", () => {
    const rows = [row("read", 0), row("unread", 2), row("muted-read", 0, true)];
    const here = (chatId: string) => ({ environmentId: "env-1", chatId });
    expect(
      avalonSettledAlertChats([here("read"), here("unread"), here("left")], "env-1", rows),
    ).toEqual([here("read"), here("left")]);
  });

  it("never takes down another host's alert because this host's list lacks its chat", () => {
    const rows = [row("read", 0)];
    const there = { environmentId: "env-2", chatId: "read" };
    const other = { environmentId: "env-2", chatId: "elsewhere" };
    expect(avalonSettledAlertChats([there, other], "env-1", rows)).toEqual([]);
  });
});

describe("avalonDefaultNotificationMode", () => {
  it("defaults to on with sound in Avalon desktop and Avalon web, and stays off in T3 Code", () => {
    expect(
      avalonDefaultNotificationMode({ avalonWebOnly: false, inAvalonDesktopWindow: true }),
    ).toBe("notifications-and-sound");
    expect(
      avalonDefaultNotificationMode({ avalonWebOnly: true, inAvalonDesktopWindow: false }),
    ).toBe("notifications-and-sound");
    expect(
      avalonDefaultNotificationMode({ avalonWebOnly: true, inAvalonDesktopWindow: true }),
    ).toBe("notifications-and-sound");
    expect(
      avalonDefaultNotificationMode({ avalonWebOnly: false, inAvalonDesktopWindow: false }),
    ).toBe("off");
  });
});

describe("avalonAlertSettingsNotice", () => {
  it("reports blocked and ungranted alert permission only when banner alerts are on", () => {
    expect(
      avalonAlertSettingsNotice({ mode: "off", permission: "denied", desktop: false }),
    ).toEqual({
      status: null,
      problem: null,
      canAsk: false,
    });
    expect(
      avalonAlertSettingsNotice({ mode: "sound", permission: "default", desktop: false }),
    ).toEqual({ status: null, problem: null, canAsk: false });
    expect(
      avalonAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "granted",
        desktop: true,
      }),
    ).toEqual({ status: null, problem: null, canAsk: false });
    expect(
      avalonAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "default",
        desktop: false,
      }),
    ).toEqual({ status: null, problem: null, canAsk: true });
    expect(
      avalonAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "denied",
        desktop: false,
      }),
    ).toEqual({
      status: AVALON_MESSAGE_ALERTS.blockedStatus,
      problem: AVALON_MESSAGE_ALERTS.blocked,
      canAsk: false,
    });
    expect(
      avalonAlertSettingsNotice({
        mode: "notifications",
        permission: "denied",
        desktop: true,
      }),
    ).toEqual({
      status: AVALON_MESSAGE_ALERTS.blockedStatus,
      problem: AVALON_MESSAGE_ALERTS.blockedDesktop,
      canAsk: false,
    });
    expect(
      avalonAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "insecure",
        desktop: false,
      }),
    ).toEqual({ status: null, problem: AVALON_MESSAGE_ALERTS.needsSecure, canAsk: false });
  });
});

describe("avalonAlertNoticeShows", () => {
  it("offers banners on the web only where Settings would, after a message came in, until dismissed", () => {
    const shows = (
      permission: Parameters<typeof avalonAlertNoticeShows>[0]["permission"],
      mode: ClientSettings["notificationMode"],
      more: { desktop?: boolean; heardMessage?: boolean; dismissed?: boolean } = {},
    ) =>
      avalonAlertNoticeShows({
        mode,
        permission,
        desktop: more.desktop ?? false,
        heardMessage: more.heardMessage ?? true,
        dismissed: more.dismissed ?? false,
      });
    const permissions = ["default", "granted", "denied", "insecure"] as const;
    const modes = ["off", "sound", "notifications", "notifications-and-sound"] as const;
    const table = permissions.map((permission) => [
      permission,
      ...modes.map((mode) => shows(permission, mode)),
    ]);
    expect(table).toEqual([
      ["default", false, false, true, true],
      ["granted", false, false, false, false],
      ["denied", false, false, false, false],
      ["insecure", false, false, false, false],
    ]);
    expect(shows("default", "notifications-and-sound", { desktop: true })).toBe(false);
    expect(shows("default", "notifications-and-sound", { heardMessage: false })).toBe(false);
    expect(shows("default", "notifications-and-sound", { dismissed: true })).toBe(false);
  });
});

describe("avalonDesktopNoticeDestination", () => {
  const notice = (data: Record<string, unknown>) =>
    ({ title: "Priya", body: "Invented line", ring: true, data }) as never;
  it("opens a task chat's alert at its message, which it names only in the landing", () => {
    expect(
      avalonDesktopNoticeDestination(
        notice({
          orgId: "org-1",
          chatId: "chat-task",
          landing: { _tag: "chat", chatId: "chat-task", messageId: "m-7" },
        }),
      ),
    ).toEqual({ _tag: "chat", chatId: "chat-task", messageId: "m-7" });
  });

  it("opens the one thing the bell told of, or the bell when it was several", () => {
    const to = { _tag: "record", key: "loans:4", kind: "record", space: "loans" };
    for (const landing of [{ _tag: "bell", to }, { _tag: "bell" }])
      expect(avalonDesktopNoticeDestination(notice({ orgId: "org-1", landing }))).toEqual(landing);
  });

  it("keeps a subject's message, and a chat alert with neither opens the chat", () => {
    expect(
      avalonDesktopNoticeDestination(
        notice({
          orgId: "org-1",
          chatId: "chat-a",
          subject: { _tag: "message", messageId: "m-1" },
          landing: { _tag: "chat", chatId: "chat-a", messageId: "m-2" },
        }),
      ),
    ).toEqual({ _tag: "chat", chatId: "chat-a", messageId: "m-1" });
    expect(avalonDesktopNoticeDestination(notice({ orgId: "org-1", chatId: "chat-a" }))).toEqual({
      _tag: "chat",
      chatId: "chat-a",
      messageId: null,
    });
  });
});
