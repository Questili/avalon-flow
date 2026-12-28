import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useState } from "react";
import { Platform } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type { AppSymbolName } from "./AppSymbol";
import { ListRow } from "./ListRow";

const CLOCK = /^(\d\d):(\d\d)$/;

/** Native pickers read local hours, and 2000-01-01 has no clock change in any zone. */
function pickerValue(time: string | null) {
  const found = CLOCK.exec(time ?? "");
  return new Date(2000, 0, 1, Number(found?.[1] ?? 9), Number(found?.[2] ?? 0));
}

/** A time of day as "HH:MM": the row says it, and a tap opens the platform's own clock. */
export function TimeField(props: {
  readonly label: string;
  readonly icon?: AppSymbolName;
  readonly time: string | null;
  /** The time as the reader's clock writes it. */
  readonly shown: string | undefined;
  /** Whether that clock counts to 24, for Android's dial. */
  readonly is24Hour?: boolean;
  readonly disabled?: boolean;
  readonly onPick: (time: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  return (
    <>
      <ListRow
        label={props.label}
        {...(props.icon === undefined ? {} : { icon: props.icon })}
        detail={props.shown}
        disabled={props.disabled}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <DateTimePicker
          value={pickerValue(props.time)}
          mode="time"
          is24Hour={props.is24Hour}
          display={Platform.OS === "ios" ? "spinner" : "default"}
          accentColor={colors["--color-prominent-action"]}
          themeVariant={themeAppearance}
          onDismiss={() => setOpen(false)}
          onValueChange={(_, picked) => {
            if (Platform.OS === "android") setOpen(false);
            const two = (value: number) => String(value).padStart(2, "0");
            props.onPick(`${two(picked.getHours())}:${two(picked.getMinutes())}`);
          }}
        />
      ) : null}
    </>
  );
}
