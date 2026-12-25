import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { Menu } from "./AvalonMenu";
import {
  avalonListPickActions,
  avalonListPickSelection,
  type AvalonListPickChoice,
} from "./avalonListPick";

/** A detail that is one of a few things, picked from a menu right on its row. */
export function AvalonListPickRow(props: {
  readonly label: string;
  readonly shown: string | null;
  readonly current: string | null;
  readonly choices: ReadonlyArray<AvalonListPickChoice>;
  readonly disabled: boolean;
  /** The detail's name first and its value at the end, as in a form. */
  readonly labelFirst?: boolean;
  /** What a detail that must be picked says until it is; there is then no way to pick nothing. */
  readonly needs?: string | undefined;
  readonly onPick: (value: string | null) => void;
}) {
  const gt = useGT();
  const shown = props.shown ?? props.needs ?? AVALON_LISTS.entry.none;
  return (
    <Menu
      title={props.label}
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label: props.label }}: ${{ value: shown }}. Change`}
      actions={avalonListPickActions(props)}
      onPressAction={({ nativeEvent: { event } }) => {
        const next = avalonListPickSelection({
          event,
          current: props.current,
          needs: props.needs,
          disabled: props.disabled,
        });
        if (next !== undefined) props.onPick(next);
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
