import { AVALON_CARD_BAR_COPY } from "@t3tools/client-runtime/avalon/avalonCardBar";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "./AvalonMenu";
import type { AvalonMenuActions } from "./avalonMenus";

/** A card's other actions, under "…" beside its buttons. */
export function AvalonMoreMenu(props: {
  readonly actions: AvalonMenuActions;
  readonly onPress: (id: string) => void;
}) {
  const m = useMessages();
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={m(AVALON_CARD_BAR_COPY.more)}
      actions={props.actions}
      onPressAction={({ nativeEvent }) => props.onPress(nativeEvent.event)}
    >
      <View className="size-11 items-center justify-center">
        <SymbolView
          name="ellipsis"
          size={18}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </Menu>
  );
}
