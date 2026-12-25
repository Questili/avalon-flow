import { AVALON_TIME_ZONE_PLACEHOLDER } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import {
  AVALON_PROFILE_COPY,
  avalonTimeZoneChoices,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";

import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SearchField } from "../../../components/ui/SearchField";

/** A time zone, picked from a searchable list rather than typed. */
export function AvalonTimeZonePicker(props: {
  readonly value: string;
  readonly footer?: string;
  readonly disabled?: boolean;
  readonly onChange: (timeZone: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const disabled = props.disabled === true;
  const shownOpen = open && !disabled;
  return (
    <ListSection
      title={AVALON_PROFILE_COPY.timeZoneLabel}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      <ListRow
        icon="clock"
        label={props.value === "" ? "Pick a time zone" : props.value.replace(/_/g, " ")}
        detail={shownOpen ? "Done" : "Change"}
        disabled={disabled}
        onPress={() => {
          if (disabled) return;
          setOpen(!open);
          setQuery("");
        }}
      />
      {!shownOpen ? null : (
        <>
          <View className="flex-row px-4 py-2">
            {/* Unfocused: the keyboard would cover the zones it lists. */}
            <SearchField
              autoFocus={false}
              inputRef={inputRef}
              accessibilityLabel="Search time zones"
              clearAccessibilityLabel="Clear search"
              placeholder={AVALON_TIME_ZONE_PLACEHOLDER}
              value={query}
              onChangeText={setQuery}
            />
          </View>
          {avalonTimeZoneChoices(props.value, query).map((zone) => (
            <ListChoiceRow
              key={zone}
              label={zone.replace(/_/g, " ")}
              selected={zone === props.value}
              separated
              disabled={disabled}
              onPress={() => {
                if (disabled) return;
                props.onChange(zone);
                setOpen(false);
              }}
            />
          ))}
        </>
      )}
    </ListSection>
  );
}
