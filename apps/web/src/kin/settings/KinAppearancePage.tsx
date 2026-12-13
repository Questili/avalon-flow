import { useGT } from "gt-react";

import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { useTheme } from "../../hooks/useTheme";
import type { ThemePreferenceMode } from "../../themePalette";
import { KinChatOpensSetting } from "./KinChatOpensSetting";
import { KinSettingsPage, KinSettingsRow, KinSettingsSection } from "./KinSettingsLayout";
import type { KinSettingsTarget } from "./kinSettingsTarget";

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
 * Light, dark or the device's own, for this browser (the app's theme library is under This
 * computer); and where details open, for this person everywhere.
 */
export function KinAppearancePage(props: KinSettingsTarget) {
  const gt = useGT();
  const { appearanceMode, setAppearanceMode } = useTheme();
  return (
    <KinSettingsPage purpose={gt`Choose a theme and where details open.`}>
      <KinSettingsSection>
        <KinSettingsRow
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
      </KinSettingsSection>
      <KinChatOpensSetting {...props} />
    </KinSettingsPage>
  );
}
