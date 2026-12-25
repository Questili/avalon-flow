import { useGT } from "gt-react";

import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useTheme } from "../../hooks/useTheme";
import type { ThemePreferenceMode } from "../../themePalette";
import { AvalonChatOpensSetting } from "./AvalonChatOpensSetting";
import { AvalonChatsSettleSetting } from "./AvalonChatsSettleSetting";
import {
  AvalonSettingsPage,
  AvalonSettingsRow,
  AvalonSettingsSection,
} from "./AvalonSettingsLayout";
import type { AvalonSettingsTarget } from "./avalonSettingsTarget";

// The phone's Appearance names and orders the three the same way.
const APPEARANCE_MODES: ReadonlyArray<{
  readonly mode: ThemePreferenceMode;
  readonly label: string;
}> = [
  { mode: "system", label: "System" },
  { mode: "light", label: "Light" },
  { mode: "dark", label: "Dark" },
];

/**
 * Settings → Appearance & chats: light, dark or the device's own, for this browser (the app's theme
 * library is under This computer); and for this person everywhere, where details open and how long
 * a read chat stays up.
 */
export function AvalonAppearancePage(props: AvalonSettingsTarget) {
  const gt = useGT();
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
                const picked = APPEARANCE_MODES.find((one) => one.mode === values[0]);
                if (picked !== undefined) setAppearanceMode(picked.mode);
              }}
            >
              {APPEARANCE_MODES.map(({ mode, label }) => (
                <Toggle key={mode} value={mode}>
                  {label}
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
