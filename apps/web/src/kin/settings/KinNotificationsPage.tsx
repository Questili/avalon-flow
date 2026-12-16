import {
  KIN_MESSAGE_ALERTS,
  kinAlertSettingsNotice,
} from "@t3tools/client-runtime/kin/kinMessageAlerts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { SettingsScopeProvider } from "../../components/settings/SettingsScopeContext";
import { useSearchableSetting } from "../../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../../components/settings/useScopedSettings";
import { Button } from "../../components/ui/button";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  NOTIFICATION_MODE_LABELS,
  unlockNotificationAudio,
} from "../../threadNotifications";
import { hasDesktopWindowChrome } from "../kinDesktopWindow";
import { requestKinNotificationPermission, useNotificationPermission } from "../KinNotifications";
import { KinChatsSettleSetting } from "./KinChatsSettleSetting";
import { KinQuietHoursSetting } from "./KinQuietHoursSetting";
import { KinSettingsChoice } from "./KinSettingsControls";
import {
  KinSettingsPage,
  KinSettingsRow,
  KinSettingsSection,
  KinSettingsStatus,
} from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

/** Settings → You → Notifications: this computer's alerts for Kin messages, and your quiet hours. */
export function KinSettingsNotifications(props: KinSettingsTarget) {
  return (
    // This device's own setting: the app-wide scope, which the Kin modal doesn't otherwise hold.
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <KinSettingsPage purpose={KIN_MESSAGE_ALERTS.purpose}>
        <MessageAlerts />
        <KinQuietHoursSetting {...props} />
        <KinChatsSettleSetting {...props} />
      </KinSettingsPage>
    </SettingsScopeProvider>
  );
}

const NOTIFICATION_MODES = ["off", "notifications", "sound", "notifications-and-sound"] as const;

/** Alerts and sound need the browser's leave first; until it gives it, the choice stays put. */
function MessageAlerts() {
  const searchableSetting = useSearchableSetting();
  const m = useMessages();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const permission = useNotificationPermission();
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const notice = kinAlertSettingsNotice({ mode, permission, desktop: hasDesktopWindowChrome });
  const blockedCopy = hasDesktopWindowChrome
    ? KIN_MESSAGE_ALERTS.blockedDesktop
    : KIN_MESSAGE_ALERTS.blocked;
  const askPermission = async () => {
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setProblem(KIN_MESSAGE_ALERTS.needsSecure);
      return false;
    }
    setAsking(true);
    const result = await requestKinNotificationPermission();
    setAsking(false);
    if (result._tag === "Failure") {
      setProblem(KIN_MESSAGE_ALERTS.unavailable);
      return false;
    }
    if (result.value !== "granted") {
      setProblem(blockedCopy);
      return false;
    }
    return true;
  };
  const choose = async (next: (typeof NOTIFICATION_MODES)[number]) => {
    setProblem(null);
    if (hasNotificationSound(next)) unlockNotificationAudio();
    if (hasDesktopNotifications(next) && !(await askPermission())) return;
    updateSettings({ notificationMode: next });
  };
  const allowAlerts = async () => {
    setProblem(null);
    if (hasNotificationSound(mode)) unlockNotificationAudio();
    await askPermission();
  };
  return (
    <KinSettingsSection
      searchId={searchableSetting("thread-notifications").id}
      problem={problem ?? notice.problem}
    >
      <KinSettingsRow
        title={KIN_MESSAGE_ALERTS.label}
        detail={KIN_MESSAGE_ALERTS.detail}
        wrap
        stack
        status={
          notice.status === null ? null : (
            <KinSettingsStatus tone="attention">{notice.status}</KinSettingsStatus>
          )
        }
        control={
          <KinSettingsChoice
            label={KIN_MESSAGE_ALERTS.label}
            value={mode}
            disabled={asking}
            options={NOTIFICATION_MODES.map((value) => ({
              value,
              label: m(NOTIFICATION_MODE_LABELS[value]),
            }))}
            onChange={(next) => void choose(next)}
          />
        }
      />
      {notice.canAsk ? (
        <KinSettingsRow
          title={KIN_MESSAGE_ALERTS.needsPermissionTitle}
          detail={KIN_MESSAGE_ALERTS.needsPermissionDetail}
          wrap
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={asking}
              onClick={() => void allowAlerts()}
            >
              {KIN_MESSAGE_ALERTS.allow}
            </Button>
          }
        />
      ) : null}
    </KinSettingsSection>
  );
}
