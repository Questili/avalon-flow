import type { AvalonChatListRow } from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  avalonSettledAlertChats,
  type AvalonShownAlert,
} from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import { threadNotificationTag } from "../threadNotifications";

// The system alert this window raised for each host's chat; a newer one replaces it by its tag.
const shown = new Map<string, AvalonShownAlert & { readonly alert: Notification }>();

const keyOf = (environmentId: string, chatId: string) => `${environmentId}\0${chatId}`;

/** The alert's tag, as short as Windows needs: one per host and chat, never a thread's. */
export const avalonAlertTag = (environmentId: EnvironmentId, chatId: string) =>
  threadNotificationTag(environmentId, ThreadId.make(`avalon:${chatId}`));

export function keepAvalonAlert(environmentId: string, chatId: string, alert: Notification): void {
  const key = keyOf(environmentId, chatId);
  shown.set(key, { environmentId, chatId, alert });
  alert.addEventListener("close", () => {
    if (shown.get(key)?.alert === alert) shown.delete(key);
  });
}

/** Dismisses a single chat's shown OS alert (e.g. after its last unread message is withdrawn). */
export function closeAvalonAlert(environmentId: string, chatId: string): void {
  const key = keyOf(environmentId, chatId);
  const existing = shown.get(key);
  if (existing === undefined) return;
  existing.alert.close();
  shown.delete(key);
}

/** Takes down this host's alerts of chats read on any device, as the phone's are withdrawn. */
export function closeSettledAvalonAlerts(
  environmentId: string,
  rows: ReadonlyArray<AvalonChatListRow>,
): void {
  for (const settled of avalonSettledAlertChats(shown.values(), environmentId, rows)) {
    settled.alert.close();
    shown.delete(keyOf(settled.environmentId, settled.chatId));
  }
}

const bellAlerts = new Map<string, Notification>();

/** The bell's alert on this window; a newer one replaces it by its tag. */
export function keepAvalonBellAlert(environmentId: string, alert: Notification): void {
  bellAlerts.set(environmentId, alert);
}

export function closeAvalonBellAlert(environmentId: string): void {
  bellAlerts.get(environmentId)?.close();
  bellAlerts.delete(environmentId);
}
