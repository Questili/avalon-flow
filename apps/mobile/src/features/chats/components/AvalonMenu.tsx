import type { MenuAction } from "@react-native-menu/menu";

import { Menu as NativeMenu } from "../../../components/ui/Menu";
import type { MenuProps } from "../../../components/ui/Menu.types";
import type { AvalonMenuActions } from "./avalonMenus";

/** The app's menu, whose rows all have an icon or, being choices, all have none. */
export const Menu = (
  props: Omit<MenuProps, "actions"> & { readonly actions: AvalonMenuActions },
) => <NativeMenu {...props} actions={props.actions as MenuAction[]} />;
