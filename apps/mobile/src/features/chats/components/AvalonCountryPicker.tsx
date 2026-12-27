import { LegendList } from "@legendapp/list/react-native";
import {
  AVALON_COMPANY,
  avalonCountryChoices,
  avalonCountryName,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { useGT } from "gt-react-native";
import { type ComponentRef, use, useEffect, useRef, useState } from "react";
import { View, type TextInputInstance } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { SearchField } from "../../../components/ui/SearchField";
import { useHardwareBack } from "../../../lib/backHandler";
import { AvalonWorkAboveKeyboard } from "./AvalonWorkPieces";

// About seven rows: the picker scrolls within the screen rather than lengthening it.
const LIST_MAX_HEIGHT = 340;
// Four rows: with the search field, they fit above the keyboard on the smallest iPhone.
const KEYBOARD_LIST_MAX_HEIGHT = 192;

interface Coded {
  readonly code: string;
  readonly name: string;
}

interface CodeListProps {
  readonly find: string;
  readonly clear: string;
  readonly none: string;
  readonly choices: (query: string) => ReadonlyArray<Coded>;
  readonly chosen: (choice: Coded) => boolean;
  readonly onPick: (choice: Coded) => void;
}

/** One of a long list, found by typing its name or code and picking from the matches. */
export function AvalonCodePicker(
  props: CodeListProps & {
    readonly label: string;
    readonly icon?: "globe";
    /** What is picked now, or the ask to pick. */
    readonly detail: string;
    readonly disabled: boolean;
    /** Opens on its search and matches, as in a sheet that holds nothing else. */
    readonly startOpen?: boolean;
  },
) {
  const [open, setOpen] = useState(props.startOpen === true);
  useHardwareBack(open && !props.disabled, () => {
    setOpen(false);
    return true;
  });
  return (
    <>
      <ListRow
        {...(props.icon === undefined ? {} : { icon: props.icon })}
        label={props.label}
        detail={props.detail}
        detailEllipsizeMode="tail"
        disabled={props.disabled}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <AvalonCodeList
          {...props}
          autoFocus
          onPick={(choice) => {
            props.onPick(choice);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

/** The search and its matches, in the page. Without `autoFocus` the likeliest are read first. */
export function AvalonCodeList(props: CodeListProps & { readonly autoFocus?: boolean }) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<TextInputInstance>(null);
  const found = useRef<ComponentRef<typeof View>>(null);
  const aboveKeyboard = use(AvalonWorkAboveKeyboard);
  const keyboardUp = useKeyboardState((keyboard) => keyboard.isVisible);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native scroll view so the search and its rows clear the keyboard once it is up
  useEffect(() => {
    if (keyboardUp && found.current !== null) aboveKeyboard?.(found.current);
  }, [keyboardUp, aboveKeyboard]);
  const choices = props.choices(query);
  return (
    <View ref={found} collapsable={false}>
      <View className="flex-row px-4 py-2">
        <SearchField
          autoFocus={props.autoFocus === true}
          inputRef={inputRef}
          accessibilityLabel={props.find}
          clearAccessibilityLabel={props.clear}
          placeholder={props.find}
          value={query}
          onChangeText={setQuery}
        />
      </View>
      {choices.length === 0 ? (
        <Text textRole="footnote" className="px-4 py-3 text-foreground-muted">
          {props.none}
        </Text>
      ) : (
        /* oxlint-disable-next-line t3code/require-registered-list-scroll -- nested in the screen's own registered scroll view */
        <LegendList<Coded>
          style={{ maxHeight: keyboardUp ? KEYBOARD_LIST_MAX_HEIGHT : LIST_MAX_HEIGHT }}
          nestedScrollEnabled
          // "handled" would lose a sheet's first tap to the keyboard: see AvalonSheetTyping.
          keyboardShouldPersistTaps="always"
          data={choices}
          keyExtractor={(choice) => choice.code}
          extraData={props.chosen}
          estimatedItemSize={48}
          recycleItems
          renderItem={({ item: choice }) => (
            <ListChoiceRow
              label={choice.name}
              meta={
                <Text textRole="footnote" className="text-foreground-muted">
                  {choice.code}
                </Text>
              }
              selected={props.chosen(choice)}
              separated
              onPress={() => props.onPick(choice)}
            />
          )}
        />
      )}
    </View>
  );
}

/** A company's country. */
export function AvalonCountryPicker(props: {
  readonly label: string;
  readonly value: string | null;
  readonly disabled: boolean;
  readonly startOpen?: boolean;
  readonly onPick: (code: string) => void;
}) {
  const gt = useGT();
  const { value, onPick, ...rest } = props;
  return (
    <AvalonCodePicker
      {...rest}
      icon="globe"
      detail={value === null ? AVALON_COMPANY.countryPick : avalonCountryName(value)}
      find={AVALON_COMPANY.countrySearch}
      clear={gt`Clear search`}
      none={AVALON_COMPANY.countryNoMatch}
      choices={avalonCountryChoices}
      chosen={(choice) => choice.code === value}
      onPick={(choice) => onPick(choice.code)}
    />
  );
}
