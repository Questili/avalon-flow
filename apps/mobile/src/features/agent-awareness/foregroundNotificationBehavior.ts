import type { Notification, NotificationBehavior } from "expo-notifications";

import { avalonSuppressLocally } from "../chats/notifications/avalonPushPayload";
import { extractAgentNotificationDeepLink } from "./notificationPayload";

const SHOW: NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};

const SUPPRESS: NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

export function foregroundNotificationBehavior(
  notification: Notification,
  deepLinkOnScreen: string | null,
  avalonSettled = false,
): NotificationBehavior {
  if (avalonSettled || avalonSuppressLocally(notification, deepLinkOnScreen)) return SUPPRESS;
  const target = extractAgentNotificationDeepLink({ notification });
  if (target !== null && target === deepLinkOnScreen) {
    return SUPPRESS;
  }
  const { content } = notification.request;
  if ("interruptionLevel" in content && content.interruptionLevel === "passive") {
    return { ...SUPPRESS, shouldShowList: true };
  }
  return SHOW;
}
