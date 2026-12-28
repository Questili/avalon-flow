import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AVALON_NOTIFICATIONS_OPENS,
  AVALON_SETTINGS_PAGE_TITLES,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import * as Notifications from "expo-notifications";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { subscribeAppActive } from "../../lib/appState";
import { SettingsSection } from "../settings/components/SettingsSection";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonBriefsSection } from "./AvalonBriefs";
import { AvalonChatsSettleRows } from "./AvalonChatsSettleRows";
import { AvalonQuietHoursRows } from "./AvalonQuietHoursRows";
import { openAvalonNotificationSettings } from "./notifications/installAvalonNotifications";
import { avalonClient } from "./state/avalonClient";
import { avalonScheduled } from "./state/avalonScheduled";
import { useAvalonInbox } from "./state/useAvalonInbox";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import { useAvalonLeaving } from "./state/useAvalonReconnect";

type AlertPermission = "loading" | "allowed" | "off" | "undetermined";

function readAlertStatus(status: Notifications.NotificationPermissionsStatus): AlertPermission {
  if (status.granted) return "allowed";
  return status.status === Notifications.PermissionStatus.UNDETERMINED ? "undetermined" : "off";
}

/** Settings › Alerts & check-ins: phone alert status, OS notification settings, your check-ins and quiet hours. */
export function AvalonNotificationsScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [permission, setPermission] = useState<AlertPermission>("loading");
  const inbox = useAvalonInbox();
  const { leaving } = useAvalonLeaving();
  const host =
    inbox.host._tag === "host" && !leaving.includes(inbox.host.environmentId) ? inbox.host : null;
  const probe = host !== null && host.probe._tag === "ready" ? host.probe : null;
  const orgId = probe?.orgs.me[0]?.orgId ?? null;
  const myPersonId = probe?.orgs.me[0]?.personId ?? null;
  const { held: profiles } = useAvalonProfiles(host?.environmentId ?? null, orgId);
  const here =
    host !== null && orgId !== null ? { environmentId: host.environmentId, orgId } : null;

  const checkIns = useAtomValue(
    avalonClient.checkInSave.permissionAtom(host?.environmentId ?? null),
  );
  const scheduled = useAtomValue(
    avalonScheduled.listRead.permissionAtom(host?.environmentId ?? null),
  );

  const checkPermission = useCallback(() => {
    void Notifications.getPermissionsAsync()
      .then((status) => setPermission(readAlertStatus(status)))
      .catch(() => setPermission("off"));
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads OS notification permission on mount, screen focus, and app foreground after returning from OS Settings
  useEffect(() => {
    checkPermission();
    const unsubFocus = navigation.addListener("focus", checkPermission);
    const unsubActive = subscribeAppActive(checkPermission);
    return () => {
      unsubFocus();
      unsubActive();
    };
  }, [checkPermission, navigation]);

  const statusLabel =
    permission === "allowed"
      ? gt`Allowed`
      : permission === "off"
        ? gt`Off`
        : permission === "undetermined"
          ? gt`Not set`
          : gt`Checking…`;

  const actionLabel =
    permission === "undetermined" ? gt`Allow notifications` : gt`Open notification settings`;

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_SETTINGS_PAGE_TITLES.notifications)}
        onBack={() => navigation.goBack()}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <SettingsSection footer={AVALON_NOTIFICATIONS_OPENS}>
            <ListRowLayout icon="bell.badge" label={gt`Phone alerts`} detail={statusLabel} />
            <View className="border-t border-border-subtle">
              <ListActionRow
                tone="accent"
                label={actionLabel}
                onPress={() => void openAvalonNotificationSettings().then(checkPermission)}
              />
            </View>
          </SettingsSection>
          {here === null ? null : (
            <AvalonBriefsSection
              {...here}
              checkIns={!scheduled && checkIns}
              personalOnly={scheduled}
            />
          )}
          {here !== null && profiles !== null && myPersonId !== null ? (
            <>
              <AvalonQuietHoursRows {...here} profiles={profiles} personId={myPersonId} />
              <AvalonChatsSettleRows {...here} profiles={profiles} personId={myPersonId} />
            </>
          ) : null}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
