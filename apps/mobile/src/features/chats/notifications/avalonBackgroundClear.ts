import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";

import { avalonBadges } from "./avalonNativeBadge";
import {
  avalonClearedChat,
  avalonSettledNotificationIds,
  avalonWithdrawal,
  avalonWithdrawnIds,
} from "./avalonPushPayload";

const AVALON_CLEAR_TASK = "kin-clear-read-chat";

/**
 * A host withdrawing what is settled, or (from an older host) a chat read elsewhere, arrives as a
 * silent push (on Android, a data message) that wakes the app; this takes those notifications off
 * the pane while the app stays in the background. Either OS may skip such wakes, so the reconcile
 * in `avalonNotificationSync` clears what this missed when the app next comes to the front.
 */
export function defineAvalonBackgroundClear(): void {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    AVALON_CLEAR_TASK,
    async ({ data }) => {
      const withdrawal = avalonWithdrawal(data);
      if (withdrawal !== null) {
        const badge =
          withdrawal.badge === undefined
            ? undefined
            : avalonBadges?.apply(withdrawal, {
                badge: withdrawal.badge,
                badgeVersion: withdrawal.badgeVersion,
              });
        await Promise.all([
          badge,
          withdrawal.withdraw.length === 0
            ? undefined
            : Notifications.getPresentedNotificationsAsync().then((presented) =>
                Promise.all(
                  avalonWithdrawnIds(presented, withdrawal, withdrawal.withdraw).map((identifier) =>
                    Notifications.dismissNotificationAsync(identifier),
                  ),
                ),
              ),
        ]);
        return Notifications.BackgroundNotificationTaskResult.NewData;
      }
      const cleared = avalonClearedChat(data);
      if (cleared === null) return Notifications.BackgroundNotificationTaskResult.NoData;
      const presented = await Notifications.getPresentedNotificationsAsync();
      await Promise.all(
        avalonSettledNotificationIds(
          presented,
          cleared.environmentId,
          (id, orgId) => id === cleared.chatId && orgId === cleared.orgId,
        ).map((identifier) => Notifications.dismissNotificationAsync(identifier)),
      );
      return Notifications.BackgroundNotificationTaskResult.NewData;
    },
  );
  void Notifications.registerTaskAsync(AVALON_CLEAR_TASK).catch((cause: unknown) =>
    console.warn("Registering Avalon's background clear failed", cause),
  );
}
