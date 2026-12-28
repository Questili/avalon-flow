import { AVALON_APPEARANCE_MODES } from "@t3tools/client-runtime/avalon/avalonNavigation";
import { useGT, useMessages } from "gt-react";

import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useTheme } from "../../hooks/useTheme";
import { AvalonChatOpensSetting } from "./AvalonChatOpensSetting";
import { AvalonChatsSettleSetting } from "./AvalonChatsSettleSetting";
import {
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

/**
 * Settings → Appearance & chats: light, dark or the device's own, for this browser (the app's theme
 * library is under This computer); and for this person everywhere, where details open and how long
 * a read chat stays up.
 */
export function AvalonAppearancePage(props: AvalonSettingsTarget) {
  const gt = useGT();
  const m = useMessages();
  const { appearanceMode, setAppearanceMode } = useTheme();
  return (
    <AvalonSettingsPage>
      <AvalonSettingsSection searchId="avalon-theme">
        <AvalonSettingsRow
          title="Theme"
          detail={gt`On this browser only. Your other devices keep their own.`}
          wrap
          control={
            <ToggleGroup
              aria-label="Theme"
              value={[appearanceMode]}
              onValueChange={(values) => {
                const picked = AVALON_APPEARANCE_MODES.find((one) => one.mode === values[0]);
                if (picked !== undefined) setAppearanceMode(picked.mode);
              }}
            >
              {AVALON_APPEARANCE_MODES.map(({ mode, label }) => (
                <Toggle key={mode} value={mode}>
                  {m(label)}
                </Toggle>
              ))}
            </ToggleGroup>
          }
        />
      </AvalonSettingsSection>
      <AvalonChatOpensSetting {...props} />
      <AvalonChatsSettleSetting {...props} />
    </AvalonSettingsPage>
  );
}
