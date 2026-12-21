import { useNavigation } from "@react-navigation/native";
import {
  KIN_NOTIFICATIONS_OPENS,
  KIN_SETTINGS_PAGE_TITLES,
} from "@t3tools/client-runtime/kin/kinNavigation";
import * as Notifications from "expo-notifications";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { subscribeAppActive } from "../../lib/appState";
import { SettingsSection } from "../settings/components/SettingsSection";
import { KinScrollView } from "./components/KinScrollView";
import { KinChatsSettleRows } from "./KinChatsSettleRows";
import { KinQuietHoursRows } from "./KinQuietHoursRows";
import { openKinNotificationSettings } from "./notifications/installKinNotifications";
import { useKinInbox } from "./state/useKinInbox";
import { useKinProfiles } from "./state/useKinProfiles";
import { useKinLeaving } from "./state/useKinReconnect";

type AlertPermission = "loading" | "allowed" | "off" | "undetermined";

function readAlertStatus(status: Notifications.NotificationPermissionsStatus): AlertPermission {
  if (status.granted) return "allowed";
  return status.status === Notifications.PermissionStatus.UNDETERMINED ? "undetermined" : "off";
}

/** Settings › Notifications: phone alert status, OS notification settings, and quiet hours. */
export function KinNotificationsScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  const [permission, setPermission] = useState<AlertPermission>("loading");
  const inbox = useKinInbox();
  const { leaving } = useKinLeaving();
  const host =
    inbox.host._tag === "host" && !leaving.includes(inbox.host.environmentId) ? inbox.host : null;
  const probe = host !== null && host.probe._tag === "ready" ? host.probe : null;
  const orgId = probe?.orgs.me[0]?.orgId ?? null;
  const myPersonId = probe?.orgs.me[0]?.personId ?? null;
  const { held: profiles } = useKinProfiles(host?.environmentId ?? null, orgId);
  const here =
    host !== null && orgId !== null ? { environmentId: host.environmentId, orgId } : null;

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
      <AppBar title={KIN_SETTINGS_PAGE_TITLES.notifications} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <SettingsSection footer={KIN_NOTIFICATIONS_OPENS}>
            <ListRowLayout icon="bell.badge" label={gt`Phone alerts`} detail={statusLabel} />
            <View className="border-t border-border-subtle">
              <ListActionRow
                tone="accent"
                label={actionLabel}
                onPress={() => void openKinNotificationSettings().then(checkPermission)}
              />
            </View>
          </SettingsSection>
          {here !== null && profiles !== null && myPersonId !== null ? (
            <>
              <KinQuietHoursRows {...here} profiles={profiles} personId={myPersonId} />
              <KinChatsSettleRows {...here} profiles={profiles} personId={myPersonId} />
            </>
          ) : null}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
