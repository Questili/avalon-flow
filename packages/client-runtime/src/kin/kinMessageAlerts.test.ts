import type { ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import type { KinChatListRow } from "./kinChatListRows.ts";
import {
  KIN_MESSAGE_ALERTS,
  kinAlertNoticeShows,
  kinAlertSettingsNotice,
  kinDefaultNotificationMode,
  kinDesktopNoticeDestination,
  kinDesktopNoticeShows,
  kinNoticeAction,
  kinSettledAlertChats,
} from "./kinMessageAlerts.ts";

const row = (chatId: string, unread: number, muted = false) =>
  ({
    chat: { chatId },
    view: { title: chatId, unread, muted },
    author: null,
    preview: "Invented line",
  }) as unknown as KinChatListRow;

describe("kinNoticeAction", () => {
  it("routes server-filtered notices to OS alerts when away, in-app toasts on another chat, and silent on screen or off", () => {
    const notice = (chatId: string, ring = true) => ({ ring, data: { chatId } });
    expect(
      kinNoticeAction(notice("a"), {
        looking: false,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "system", banner: true, sound: true });
    expect(
      kinNoticeAction(notice("a"), {
        looking: true,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "none" });
    expect(
      kinNoticeAction(notice("b"), {
        looking: true,
        mode: "notifications-and-sound",
        onScreenChatId: "a",
      }),
    ).toEqual({ kind: "inApp" });
    expect(
      kinNoticeAction(notice("b"), {
        looking: false,
        mode: "off",
        onScreenChatId: null,
      }),
    ).toEqual({ kind: "none" });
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
        expect(kinDesktopNoticeShows({ ring }, { looking: true, mode: setting })).toBeNull();
        expect(kinDesktopNoticeShows({ ring }, { looking: false, mode: setting })).toEqual(
          desktopCases[setting][ring ? 1 : 0],
        );
      }
    }
  });
});

describe("kinSettledAlertChats", () => {
  it("takes down a shown alert once its chat is read anywhere, or gone from the list", () => {
    const rows = [row("read", 0), row("unread", 2), row("muted-read", 0, true)];
    const here = (chatId: string) => ({ environmentId: "env-1", chatId });
    expect(
      kinSettledAlertChats([here("read"), here("unread"), here("left")], "env-1", rows),
    ).toEqual([here("read"), here("left")]);
  });

  it("never takes down another host's alert because this host's list lacks its chat", () => {
    const rows = [row("read", 0)];
    const there = { environmentId: "env-2", chatId: "read" };
    const other = { environmentId: "env-2", chatId: "elsewhere" };
    expect(kinSettledAlertChats([there, other], "env-1", rows)).toEqual([]);
  });
});

describe("kinDefaultNotificationMode", () => {
  it("defaults to on with sound in Kin desktop and Kin web, and stays off in T3 Code", () => {
    expect(kinDefaultNotificationMode({ kinWebOnly: false, inKinDesktopWindow: true })).toBe(
      "notifications-and-sound",
    );
    expect(kinDefaultNotificationMode({ kinWebOnly: true, inKinDesktopWindow: false })).toBe(
      "notifications-and-sound",
    );
    expect(kinDefaultNotificationMode({ kinWebOnly: true, inKinDesktopWindow: true })).toBe(
      "notifications-and-sound",
    );
    expect(kinDefaultNotificationMode({ kinWebOnly: false, inKinDesktopWindow: false })).toBe(
      "off",
    );
  });
});

describe("kinAlertSettingsNotice", () => {
  it("reports blocked and ungranted alert permission only when banner alerts are on", () => {
    expect(kinAlertSettingsNotice({ mode: "off", permission: "denied", desktop: false })).toEqual({
      status: null,
      problem: null,
      canAsk: false,
    });
    expect(
      kinAlertSettingsNotice({ mode: "sound", permission: "default", desktop: false }),
    ).toEqual({ status: null, problem: null, canAsk: false });
    expect(
      kinAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "granted",
        desktop: true,
      }),
    ).toEqual({ status: null, problem: null, canAsk: false });
    expect(
      kinAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "default",
        desktop: false,
      }),
    ).toEqual({ status: null, problem: null, canAsk: true });
    expect(
      kinAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "denied",
        desktop: false,
      }),
    ).toEqual({
      status: KIN_MESSAGE_ALERTS.blockedStatus,
      problem: KIN_MESSAGE_ALERTS.blocked,
      canAsk: false,
    });
    expect(
      kinAlertSettingsNotice({
        mode: "notifications",
        permission: "denied",
        desktop: true,
      }),
    ).toEqual({
      status: KIN_MESSAGE_ALERTS.blockedStatus,
      problem: KIN_MESSAGE_ALERTS.blockedDesktop,
      canAsk: false,
    });
    expect(
      kinAlertSettingsNotice({
        mode: "notifications-and-sound",
        permission: "insecure",
        desktop: false,
      }),
    ).toEqual({ status: null, problem: KIN_MESSAGE_ALERTS.needsSecure, canAsk: false });
  });
});

describe("kinAlertNoticeShows", () => {
  it("offers banners on the web only where Settings would, after a message came in, until dismissed", () => {
    const shows = (
      permission: Parameters<typeof kinAlertNoticeShows>[0]["permission"],
      mode: ClientSettings["notificationMode"],
      more: { desktop?: boolean; heardMessage?: boolean; dismissed?: boolean } = {},
    ) =>
      kinAlertNoticeShows({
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

describe("kinDesktopNoticeDestination", () => {
  const notice = (data: Record<string, unknown>) =>
    ({ title: "Priya", body: "Invented line", ring: true, data }) as never;
  it("opens a task chat's alert at its message, which it names only in the landing", () => {
    expect(
      kinDesktopNoticeDestination(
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
      expect(kinDesktopNoticeDestination(notice({ orgId: "org-1", landing }))).toEqual(landing);
  });

  it("keeps a subject's message, and a chat alert with neither opens the chat", () => {
    expect(
      kinDesktopNoticeDestination(
        notice({
          orgId: "org-1",
          chatId: "chat-a",
          subject: { _tag: "message", messageId: "m-1" },
          landing: { _tag: "chat", chatId: "chat-a", messageId: "m-2" },
        }),
      ),
    ).toEqual({ _tag: "chat", chatId: "chat-a", messageId: "m-1" });
    expect(kinDesktopNoticeDestination(notice({ orgId: "org-1", chatId: "chat-a" }))).toEqual({
      _tag: "chat",
      chatId: "chat-a",
      messageId: null,
    });
  });
});
