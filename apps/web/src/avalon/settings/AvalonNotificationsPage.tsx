import {
  AVALON_MESSAGE_ALERTS,
  avalonAlertSettingsNotice,
} from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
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
import { hasDesktopWindowChrome } from "../avalonDesktopWindow";
import {
  requestAvalonNotificationPermission,
  useNotificationPermission,
} from "../AvalonNotifications";
import { AvalonBriefsSetting } from "../AvalonBriefs";
import { AvalonChatsSettleSetting } from "./AvalonChatsSettleSetting";
import { AvalonQuietHoursSetting } from "./AvalonQuietHoursSetting";
import { AvalonSettingsChoice } from "./AvalonSettingsControls";
import {
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
  AvalonSettingsStatus,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/** Settings → You → Notifications: this computer's alerts for Avalon messages, your check-ins and quiet hours. */
export function AvalonSettingsNotifications(props: AvalonSettingsTarget) {
  return (
    // This device's own setting: the app-wide scope, which the Avalon modal doesn't otherwise hold.
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <AvalonSettingsPage>
        <MessageAlerts />
        <AvalonBriefsSetting {...props} />
        <AvalonQuietHoursSetting {...props} />
        <AvalonChatsSettleSetting {...props} />
      </AvalonSettingsPage>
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
  const notice = avalonAlertSettingsNotice({ mode, permission, desktop: hasDesktopWindowChrome });
  const blockedCopy = hasDesktopWindowChrome
    ? AVALON_MESSAGE_ALERTS.blockedDesktop
    : AVALON_MESSAGE_ALERTS.blocked;
  const askPermission = async () => {
    if (typeof Notification === "undefined" || !window.isSecureContext) {
      setProblem(AVALON_MESSAGE_ALERTS.needsSecure);
      return false;
    }
    setAsking(true);
    const result = await requestAvalonNotificationPermission();
    setAsking(false);
    if (result._tag === "Failure") {
      setProblem(AVALON_MESSAGE_ALERTS.unavailable);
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
    <AvalonSettingsSection
      searchId={searchableSetting("thread-notifications").id}
      problem={problem ?? notice.problem}
    >
      <AvalonSettingsRow
        title={AVALON_MESSAGE_ALERTS.label}
        detail={AVALON_MESSAGE_ALERTS.detail}
        wrap
        stack
        status={
          notice.status === null ? null : (
            <AvalonSettingsStatus tone="attention">{notice.status}</AvalonSettingsStatus>
          )
        }
        control={
          <AvalonSettingsChoice
            label={AVALON_MESSAGE_ALERTS.label}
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
        <AvalonSettingsRow
          title={AVALON_MESSAGE_ALERTS.needsPermissionTitle}
          detail={AVALON_MESSAGE_ALERTS.needsPermissionDetail}
          wrap
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={asking}
              onClick={() => void allowAlerts()}
            >
              {AVALON_MESSAGE_ALERTS.allow}
            </Button>
          }
        />
      ) : null}
    </AvalonSettingsSection>
  );
}
