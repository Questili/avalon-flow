import { LegendList } from "@legendapp/list/react-native";
import { AVALON_TIME_ZONE_PLACEHOLDER } from "@t3tools/client-runtime/avalon/avalonTimeZone";
import {
  AVALON_PROFILE_COPY,
  avalonTimeZoneChoices,
} from "@t3tools/client-runtime/avalon/avalonProfiles";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SearchField } from "../../../components/ui/SearchField";
import { useHardwareBack } from "../../../lib/backHandler";

// About seven rows: the picker scrolls within the screen rather than lengthening it.
const LIST_MAX_HEIGHT = 340;
// Four rows: with the search field, they fit above the keyboard on the smallest iPhone.
const KEYBOARD_LIST_MAX_HEIGHT = 192;

/** A time zone, picked from a searchable virtualized list rather than typed. */
export function AvalonTimeZonePicker(props: {
  readonly value: string;
  readonly footer?: string;
  readonly disabled?: boolean;
  readonly onChange: (timeZone: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const keyboardUp = useKeyboardState((keyboard) => keyboard.isVisible);
  const disabled = props.disabled === true;
  const shownOpen = open && !disabled;

  useHardwareBack(shownOpen, () => {
    setOpen(false);
    setQuery("");
    return true;
  });

  const choices = shownOpen ? avalonTimeZoneChoices(props.value, query) : [];

  return (
    <ListSection
      title={AVALON_PROFILE_COPY.timeZoneLabel}
      {...(props.footer === undefined ? {} : { footer: props.footer })}
    >
      <ListRow
        icon="clock"
        label={props.value === "" ? gt`Pick a time zone` : props.value.replace(/_/g, " ")}
        detail={shownOpen ? gt`Done` : gt`Change`}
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
              accessibilityLabel={gt`Search time zones`}
              clearAccessibilityLabel={gt`Clear search`}
              placeholder={AVALON_TIME_ZONE_PLACEHOLDER}
              value={query}
              onChangeText={setQuery}
            />
          </View>
          {choices.length === 0 ? (
            <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
              {gt`No matching time zones`}
            </Text>
          ) : (
            /* oxlint-disable-next-line t3code/require-registered-list-scroll -- nested in the screen's own registered scroll view */
            <LegendList<string>
              style={{ maxHeight: keyboardUp ? KEYBOARD_LIST_MAX_HEIGHT : LIST_MAX_HEIGHT }}
              nestedScrollEnabled
              keyboardShouldPersistTaps="always"
              data={choices}
              keyExtractor={(zone) => zone}
              extraData={props.value}
              estimatedItemSize={48}
              recycleItems
              renderItem={({ item: zone }) => (
                <ListChoiceRow
                  label={zone.replace(/_/g, " ")}
                  selected={zone === props.value}
                  separated
                  disabled={disabled}
                  onPress={() => {
                    if (disabled) return;
                    props.onChange(zone);
                    setOpen(false);
                    setQuery("");
                  }}
                />
              )}
            />
          )}
        </>
      )}
    </ListSection>
  );
}
