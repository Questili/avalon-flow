import { useAtomValue } from "@effect/atom-react";
import { avalonChatListRows } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { selectAvalonInboxView } from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonAlertNoticeShows,
  type AvalonAlertPermission,
} from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import type { AvalonNotificationDestination } from "@t3tools/client-runtime/avalon/avalonNotificationDestination";
import { avalonDirectory } from "@t3tools/client-runtime/avalon/avalonScreenState";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { useNavigate } from "@tanstack/react-router";
import { useAvalonBellUnread } from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useClientSettings } from "../hooks/useSettings";
import { hasNotificationSound, unlockNotificationAudio } from "../threadNotifications";
import { avalonBell } from "./avalonBellState";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { focusAfterPageLine, AvalonPageLine } from "./AvalonPageLine";
import { avalonChatRecordPlace } from "./avalonPlaces";
import { closeAvalonBellAlert, closeSettledAvalonAlerts } from "./avalonSystemAlerts";
import { avalonHostKeptTarget, useAvalonInbox } from "./useAvalonHost";

const permissionListeners = new Set<() => void>();

function readNotificationPermission(): AvalonAlertPermission {
  if (
    typeof window === "undefined" ||
    typeof Notification === "undefined" ||
    !window.isSecureContext
  )
    return "insecure";
  return Notification.permission;
}

function notifyPermissionChange() {
  for (const listener of permissionListeners) listener();
}

export async function requestAvalonNotificationPermission() {
  const result = await settlePromise(() => Notification.requestPermission());
  notifyPermissionChange();
  return result;
}

export function useNotificationPermission(): AvalonAlertPermission {
  const [permission, setPermission] = useState<AvalonAlertPermission>(readNotificationPermission);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to browser permission changes and focus so Settings stays truthful
  useEffect(() => {
    const refresh = () => setPermission(readNotificationPermission());
    permissionListeners.add(refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    let status: PermissionStatus | null = null;
    if (typeof navigator !== "undefined" && navigator.permissions !== undefined) {
      void settlePromise(() => navigator.permissions.query({ name: "notifications" })).then(
        (result) => {
          if (result._tag !== "Success" || !permissionListeners.has(refresh)) return;
          status = result.value;
          status.addEventListener("change", refresh);
        },
      );
    }
    return () => {
      permissionListeners.delete(refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      status?.removeEventListener("change", refresh);
    };
  }, []);
  return permission;
}

const AVALON_ALERT_NOTICE = {
  line: msg("Get a banner when a message arrives while this tab is in the background."),
  allow: msg("Allow alerts"),
  dismiss: msg("Dismiss"),
};

// Not the retired `notification-permission-asked` key: that meant "the browser was asked".
const ALERT_NOTICE_DISMISSED_KEY = "t3code:avalon:alert-notice-dismissed";

/** A message came in this session where the person wasn't looking; the notice waits for one. */
export const avalonMessageHeardAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:message-heard"),
);

/**
 * Once, on the web: asks the browser for banners with Settings' own Allow alerts request, while
 * the alert setting wants them and the browser hasn't been asked. Settings stays the way back.
 */
export function AvalonAlertNotice() {
  const m = useMessages();
  const mode = useClientSettings((settings) => settings.notificationMode);
  const permission = useNotificationPermission();
  const heardMessage = useAtomValue(avalonMessageHeardAtom);
  const [dismissed, setDismissed] = useLocalStorage(
    ALERT_NOTICE_DISMISSED_KEY,
    false,
    Schema.Boolean,
  );
  const [asking, setAsking] = useState(false);
  if (
    !avalonAlertNoticeShows({
      mode,
      permission,
      desktop: hasDesktopWindowChrome,
      heardMessage,
      dismissed,
    })
  )
    return null;
  const allow = async (pressed: HTMLElement) => {
    const keyboard = pressed.matches(":focus-visible");
    if (hasNotificationSound(mode)) unlockNotificationAudio();
    setAsking(true);
    await requestAvalonNotificationPermission();
    setAsking(false);
    // Only a choice hides the line; a prompt closed without one leaves it, and focus, in place.
    if (keyboard && readNotificationPermission() !== "default") focusAfterPageLine(pressed);
  };
  const dismiss = (pressed: HTMLElement) => {
    setDismissed(true);
    if (pressed.matches(":focus-visible")) focusAfterPageLine(pressed);
  };
  return (
    <AvalonPageLine>
      {m(AVALON_ALERT_NOTICE.line)}{" "}
      {/* One box, so the × centres on Allow alerts instead of sitting on the text baseline. */}
      <span className="inline-flex items-center gap-1">
        <Button
          size="xs"
          variant="link"
          disabled={asking}
          onClick={(event) => void allow(event.currentTarget)}
        >
          {m(AVALON_ALERT_NOTICE.allow)}
        </Button>
        <Button
          size="icon-micro"
          variant="ghost"
          aria-label={m(AVALON_ALERT_NOTICE.dismiss)}
          onClick={(event) => dismiss(event.currentTarget)}
        >
          <XIcon aria-hidden />
        </Button>
      </span>
    </AvalonPageLine>
  );
}

export const lookingAtAvalon = () => document.visibilityState === "visible" && document.hasFocus();

/** Where a notice opens, as the phone's tap on the same push does: the entry, the card, the chat. */
export function openDestination(
  navigate: ReturnType<typeof useNavigate>,
  where: { readonly environmentId: EnvironmentId; readonly orgId: string },
  destination: AvalonNotificationDestination,
) {
  if (destination._tag === "chat")
    return navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { ...where, chatId: destination.chatId },
      search: destination.messageId === null ? {} : { message: destination.messageId },
    });
  if (destination._tag === "tasks")
    return navigate({ to: "/avalon/$environmentId/$orgId", params: where });
  const place = avalonChatRecordPlace(destination);
  return navigate({ ...place, params: { ...where, ...place.params } });
}

/**
 * Unlocks notification audio and closes shown OS alerts once their chats are read on any device.
 * Alert delivery itself comes from the server's filtered notice stream (`AvalonDesktopAlerts`).
 */
export function AvalonMessageAlerts() {
  const { host, state } = useAvalonInbox();
  const mode = useClientSettings((settings) => settings.notificationMode);
  const environmentId = state._tag === "ready" ? state.environmentId : null;
  const rows =
    state._tag === "ready"
      ? avalonChatListRows(selectAvalonInboxView(state.inbox.value), avalonDirectory(host))
      : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unlocks Web Audio while sound alerts are on (Electron needs no gesture; browsers unlock on first interaction)
  useEffect(() => {
    if (!hasNotificationSound(mode)) return;
    if (hasDesktopWindowChrome) unlockNotificationAudio();
    document.addEventListener("pointerdown", unlockNotificationAudio);
    document.addEventListener("keydown", unlockNotificationAudio);
    return () => {
      document.removeEventListener("pointerdown", unlockNotificationAudio);
      document.removeEventListener("keydown", unlockNotificationAudio);
    };
  }, [mode]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes shown OS alerts once their chat is read anywhere
  useEffect(() => {
    if (rows === null || environmentId === null) return;
    closeSettledAvalonAlerts(environmentId, rows);
  }, [rows, environmentId]);
  const bellUnread = useAvalonBellUnread(avalonBell, avalonHostKeptTarget(host));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the bell's shown OS alert once it is read anywhere
  useEffect(() => {
    if (environmentId !== null && bellUnread === 0) closeAvalonBellAlert(environmentId);
  }, [bellUnread, environmentId]);
  return null;
}
