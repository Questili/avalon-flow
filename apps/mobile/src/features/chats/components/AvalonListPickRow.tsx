import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { Menu } from "../../../components/ui/Menu";

const PICK = "pick:";
const OPEN = "open";
const NOTHING = "nothing";

/** A detail that is one of a few things, picked from a menu right on its row. */
export function AvalonListPickRow(props: {
  readonly label: string;
  readonly shown: string | null;
  readonly current: string | null;
  readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly disabled: boolean;
  /** The detail's name first and its value at the end, as in a form. */
  readonly labelFirst?: boolean;
  /** What a detail that must be picked says until it is; there is then no way to pick nothing. */
  readonly needs?: string | undefined;
  /** Its own page, when it is a client or a project. */
  readonly onOpen?: (() => void) | undefined;
  readonly onPick: (value: string | null) => void;
}) {
  const gt = useGT();
  const shown = props.shown ?? props.needs ?? AVALON_LISTS.entry.none;
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label: props.label }}: ${{ value: shown }}. Change`}
      actions={[
        ...(props.onOpen === undefined || props.shown === null
          ? []
          : [{ id: OPEN, title: gt`Open ${{ name: props.shown }}`, image: "arrow.up.right" }]),
        ...props.choices.map((choice) => ({
          id: `${PICK}${choice.value}`,
          title: choice.label,
          state: choice.value === props.current ? ("on" as const) : ("off" as const),
        })),
        ...(props.current === null || props.needs !== undefined
          ? []
          : [{ id: NOTHING, title: AVALON_LISTS.entry.none }]),
      ]}
      onPressAction={({ nativeEvent: { event } }) => {
        if (event === OPEN) return props.onOpen?.();
        if (props.disabled) return;
        if (event === NOTHING) return props.onPick(null);
        const value = event.startsWith(PICK) ? event.slice(PICK.length) : null;
        if (value !== null && value !== props.current) props.onPick(value);
      }}
    >
      <View pointerEvents="none">
        <ListRowLayout
          label={props.labelFirst ? props.label : shown}
          detail={props.labelFirst ? shown : props.label}
          disabled={props.disabled}
          {...(props.labelFirst
            ? {
                accessory: (
                  <SymbolView
                    name={{ ios: "chevron.up.chevron.down", android: "keyboard_arrow_down" }}
                    size={14}
                    tintColorClassName="accent-chevron"
                  />
                ),
              }
            : {})}
        />
      </View>
    </Menu>
  );
}
