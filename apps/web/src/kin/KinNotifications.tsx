import { useAtomValue } from "@effect/atom-react";
import { kinChatListRows } from "@t3tools/client-runtime/kin/kinChatListRows";
import { selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinAlertNoticeShows,
  type KinAlertPermission,
} from "@t3tools/client-runtime/kin/kinMessageAlerts";
import type { KinNotificationDestination } from "@t3tools/client-runtime/kin/kinNotificationDestination";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import type { EnvironmentId } from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";
import { useKinBellUnread } from "@t3tools/client-runtime/kin/react/useKinBell";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { Atom } from "effect/reactivity";
import { msg, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useClientSettings } from "../hooks/useSettings";
import { hasNotificationSound, unlockNotificationAudio } from "../threadNotifications";
import { kinBell } from "./kinBellState";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { focusAfterPageLine, KinPageLine } from "./KinPageLine";
import { kinChatRecordPlace } from "./kinPlaces";
import { closeKinBellAlert, closeSettledKinAlerts } from "./kinSystemAlerts";
import { kinHostKeptTarget, useKinInbox } from "./useKinHost";

const permissionListeners = new Set<() => void>();

function readNotificationPermission(): KinAlertPermission {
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

export async function requestKinNotificationPermission() {
  const result = await settlePromise(() => Notification.requestPermission());
  notifyPermissionChange();
  return result;
}

export function useNotificationPermission(): KinAlertPermission {
  const [permission, setPermission] = useState<KinAlertPermission>(readNotificationPermission);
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

const KIN_ALERT_NOTICE = {
  line: msg("Get a banner when a message arrives while this tab is in the background."),
  allow: msg("Allow alerts"),
  dismiss: msg("Dismiss"),
};

// Not the retired `notification-permission-asked` key: that meant "the browser was asked".
const ALERT_NOTICE_DISMISSED_KEY = "t3code:kin:alert-notice-dismissed";

/** A message came in this session where the person wasn't looking; the notice waits for one. */
export const kinMessageHeardAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("kin:message-heard"),
);

/**
 * Once, on the web: asks the browser for banners with Settings' own Allow alerts request, while
 * the alert setting wants them and the browser hasn't been asked. Settings stays the way back.
 */
export function KinAlertNotice() {
  const m = useMessages();
  const mode = useClientSettings((settings) => settings.notificationMode);
  const permission = useNotificationPermission();
  const heardMessage = useAtomValue(kinMessageHeardAtom);
  const [dismissed, setDismissed] = useLocalStorage(
    ALERT_NOTICE_DISMISSED_KEY,
    false,
    Schema.Boolean,
  );
  const [asking, setAsking] = useState(false);
  if (
    !kinAlertNoticeShows({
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
    await requestKinNotificationPermission();
    setAsking(false);
    // Only a choice hides the line; a prompt closed without one leaves it, and focus, in place.
    if (keyboard && readNotificationPermission() !== "default") focusAfterPageLine(pressed);
  };
  const dismiss = (pressed: HTMLElement) => {
    setDismissed(true);
    if (pressed.matches(":focus-visible")) focusAfterPageLine(pressed);
  };
  return (
    <KinPageLine>
      {m(KIN_ALERT_NOTICE.line)}{" "}
      {/* One box, so the × centres on Allow alerts instead of sitting on the text baseline. */}
      <span className="inline-flex items-center gap-1">
        <Button
          size="xs"
          variant="link"
          disabled={asking}
          onClick={(event) => void allow(event.currentTarget)}
        >
          {m(KIN_ALERT_NOTICE.allow)}
        </Button>
        <Button
          size="icon-micro"
          variant="ghost"
          aria-label={m(KIN_ALERT_NOTICE.dismiss)}
          onClick={(event) => dismiss(event.currentTarget)}
        >
          <XIcon aria-hidden />
        </Button>
      </span>
    </KinPageLine>
  );
}

export const lookingAtKin = () => document.visibilityState === "visible" && document.hasFocus();

/** Where a notice opens, as the phone's tap on the same push does: the entry, the card, the chat. */
export function openDestination(
  navigate: ReturnType<typeof useNavigate>,
  where: { readonly environmentId: EnvironmentId; readonly orgId: string },
  destination: KinNotificationDestination,
) {
  if (destination._tag === "chat")
    return navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: { ...where, chatId: destination.chatId },
      search: destination.messageId === null ? {} : { message: destination.messageId },
    });
  if (destination._tag === "tasks")
    return navigate({ to: "/kin/$environmentId/$orgId", params: where });
  const place = kinChatRecordPlace(destination);
  return navigate({ ...place, params: { ...where, ...place.params } });
}

/**
 * Unlocks notification audio and closes shown OS alerts once their chats are read on any device.
 * Alert delivery itself comes from the server's filtered notice stream (`KinDesktopAlerts`).
 */
export function KinMessageAlerts() {
  const { host, state } = useKinInbox();
  const mode = useClientSettings((settings) => settings.notificationMode);
  const environmentId = state._tag === "ready" ? state.environmentId : null;
  const rows =
    state._tag === "ready"
      ? kinChatListRows(selectKinInboxView(state.inbox.value), kinDirectory(host))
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
    closeSettledKinAlerts(environmentId, rows);
  }, [rows, environmentId]);
  const bellUnread = useKinBellUnread(kinBell, kinHostKeptTarget(host));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the bell's shown OS alert once it is read anywhere
  useEffect(() => {
    if (environmentId !== null && bellUnread === 0) closeKinBellAlert(environmentId);
  }, [bellUnread, environmentId]);
  return null;
}
