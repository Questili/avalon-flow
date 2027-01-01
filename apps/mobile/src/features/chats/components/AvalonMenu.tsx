import type { MenuAction } from "@react-native-menu/menu";
import { useContext } from "react";

import { Menu as NativeMenu } from "../../../components/ui/Menu";
import type { MenuProps } from "../../../components/ui/Menu.types";
import { AvalonPressCounts } from "../../../lib/avalonPress";
import type { AvalonMenuActions } from "./avalonMenus";

/** The app's menu, whose rows all have an icon or, being choices, all have none. */
export function Menu(props: Omit<MenuProps, "actions"> & { readonly actions: AvalonMenuActions }) {
  const counts = useContext(AvalonPressCounts);
  return (
    <NativeMenu
      {...props}
      actions={props.actions as MenuAction[]}
      // A pick is a press of its own, some time after the one on a card's "…" that opened the menu.
      onPressAction={(event) => {
        if (counts?.(performance.now()) !== false) props.onPressAction?.(event);
      }}
    />
  );
}
