import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useGT, useMessages } from "gt-react-native";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar as NativeAppBar } from "../../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import {
  menuActionsFromAppBarItems,
  findAppBarMenuItem,
} from "../../../components/ui/menuActionItems";
import type { AvalonBarAct, AvalonBarMenu, AvalonBarProps } from "./avalonMenus";
import { SymbolView } from "../../../components/ui/AppSymbol";

export const AvalonComputerAttention = createContext(false);

/**
 * What every tab of the Avalon home carries in its bar, beside the tab's own: the Bell and Settings
 * as buttons, and in its "…" the places that aren't on the dock.
 */
export const AvalonRootBar = createContext<{
  readonly actions: ReadonlyArray<AvalonBarAction>;
  readonly places: ReadonlyArray<AvalonBarAct>;
} | null>(null);

/** Hears each title a page's bar draws, for the boundary that stands in for the page if it breaks. */
export const AvalonDrawnTitle = createContext<((title: string) => void) | null>(null);

export interface AvalonBarAction extends AppBarAction {
  /** A count over its corner; "" is a dot. */
  readonly count?: string;
}

/** The page's own "…" with the places after its rows, or one that holds only them. */
function withPlaces(
  menus: ReadonlyArray<AvalonBarMenu>,
  places: ReadonlyArray<AvalonBarAct>,
  title: string,
): ReadonlyArray<AvalonBarMenu> {
  if (places.length === 0) return menus;
  const more = menus.find((menu) => menu.icon === "ellipsis");
  if (more === undefined) return [...menus, { title, icon: "ellipsis", items: places }];
  const items = [...more.items, { id: "places", inline: true, items: places }];
  return menus.map((menu) =>
    menu === more ? { ...menu, items: items as ReadonlyArray<AvalonBarAct> } : menu,
  );
}

/**
 * A button's count, and the dot on Settings when a computer needs a look. Native buttons have no
 * badge, so a marked one is drawn here in its own place.
 */
export function AppBar(bar: AvalonBarProps) {
  const attention = use(AvalonComputerAttention);
  const home = use(AvalonRootBar);
  // As it draws, not after: a page that breaks under its bar never finishes drawing.
  if (bar.title !== "") use(AvalonDrawnTitle)?.(bar.title);
  const gt = useGT();
  const m = useMessages();
  // A page with a way back isn't a tab's own, such as one list a Space opened alone.
  const root = bar.onBack === undefined && bar.onClose === undefined ? home : null;
  const actions = [...(bar.actions ?? []), ...(root?.actions ?? [])].map(
    (item: AvalonBarAction): AvalonBarAction => {
      const shown =
        attention && item.icon === "gearshape"
          ? { ...item, count: "", accessibilityLabel: m(AVALON_HOST_STATUS_COPY.settingsAttention) }
          : item;
      return shown.count === undefined ? shown : { ...shown, drawn: <MarkedButton item={shown} /> };
    },
  );
  const menus =
    root === null ? bar.menus : withPlaces(bar.menus ?? [], root.places, gt`More actions`);
  const props: AvalonBarProps = {
    ...bar,
    actions,
    ...(menus === undefined
      ? {}
      : {
          menus: menus.map((menu) => (menu.marked ? { ...menu, drawn: MarkedMenu } : menu)),
        }),
  };
  return <NativeAppBar {...props} />;
}

/** `items` are the bar's to say: what doesn't fit beside it joins the page's own rows. */
function MarkedMenu(props: Pick<AppBarMenu, "title" | "icon" | "items">) {
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.title}
      actions={menuActionsFromAppBarItems(props.items)}
      onPressAction={({ nativeEvent }) => {
        const item = findAppBarMenuItem(props.items, nativeEvent.event);
        if (item && !item.disabled) item.onPress();
      }}
    >
      <View className="size-11 items-center justify-center android:size-12">
        <SymbolView
          name={props.icon}
          size={Platform.OS === "ios" ? 25 : 22}
          tintColorClassName="accent-icon"
        />
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary"
        />
      </View>
    </Menu>
  );
}

function MarkedButton({ item }: { readonly item: AvalonBarAction }) {
  return (
    <Pressable
      accessible
      className="size-11 items-center justify-center android:size-12"
      android_ripple={{ borderless: true, radius: 24 }}
      accessibilityRole="button"
      accessibilityLabel={item.accessibilityLabel}
      onPress={item.onPress}
    >
      {/* As large as iOS draws its own bar buttons. */}
      <SymbolView
        name={item.icon}
        size={Platform.OS === "ios" ? 25 : 22}
        tintColorClassName="accent-icon"
      />
      {item.count === undefined ? null : item.count === "" ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute end-1.5 top-1.5 size-2 rounded-full bg-danger-foreground"
        />
      ) : (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute end-0 top-0 h-4.5 min-w-4.5 items-center justify-center rounded-full bg-danger-foreground px-1"
        >
          <Text allowFontScaling={false} className="font-t3-semibold text-2xs text-screen">
            {item.count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
