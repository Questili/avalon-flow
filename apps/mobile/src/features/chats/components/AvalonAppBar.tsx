import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useMessages } from "gt-react-native";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar as NativeAppBar } from "../../../components/ui/AppBar";
import type { AppBarAction } from "../../../components/ui/AppBar.types";
import { AppText as Text } from "../../../components/ui/AppText";
import { Toolbar } from "../../../components/ui/Toolbar";
import { Menu } from "../../../components/ui/Menu";
import {
  menuActionsFromAppBarItems,
  findAppBarMenuItem,
} from "../../../components/ui/menuActionItems";
import type { AvalonBarProps } from "./avalonMenus";
import { SymbolView } from "../../../components/ui/AppSymbol";

export const AvalonComputerAttention = createContext(false);

export interface AvalonBarAction extends AppBarAction {
  /** A count over its corner; "" is a dot. */
  readonly count?: string;
}

/**
 * A button's count, and the dot on Settings when a computer needs a look. Native buttons have no
 * badge, so a marked one is drawn here: iOS puts it in its own place, and Android draws every one
 * after it too, so they keep their order.
 */
export function AppBar(props: AvalonBarProps) {
  const attention = use(AvalonComputerAttention);
  const m = useMessages();
  const actions = (props.actions ?? []).map((item: AvalonBarAction): AvalonBarAction =>
    attention && item.icon === "gearshape"
      ? { ...item, count: "", accessibilityLabel: m(AVALON_HOST_STATUS_COPY.settingsAttention) }
      : item,
  );
  const marked = props.menus?.find((menu) => menu.marked);
  if (marked) {
    const menu = (
      <Menu
        accessible
        accessibilityRole="button"
        accessibilityLabel={marked.title}
        actions={menuActionsFromAppBarItems(marked.items)}
        onPressAction={({ nativeEvent }) => {
          const item = findAppBarMenuItem(marked.items, nativeEvent.event);
          if (item && !item.disabled) item.onPress();
        }}
      >
        <View className="size-11 items-center justify-center android:size-12">
          <SymbolView
            name={marked.icon}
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
    return (
      <NativeAppBar
        {...props}
        menus={props.menus?.filter((item) => item !== marked) ?? []}
        trailing={Platform.OS === "ios" ? <Toolbar.Custom>{menu}</Toolbar.Custom> : menu}
      />
    );
  }
  const first = actions.findIndex((item) => item.count !== undefined);
  if (first < 0) return <NativeAppBar {...props} />;
  if (Platform.OS === "ios")
    return (
      <NativeAppBar
        {...props}
        actions={actions.map((item) =>
          item.count === undefined ? item : { ...item, drawn: <MarkedButton item={item} /> },
        )}
      />
    );
  return (
    <NativeAppBar
      {...props}
      actions={actions.slice(0, first)}
      trailing={actions.slice(first).map((item) => (
        <MarkedButton key={item.icon.toString()} item={item} />
      ))}
    />
  );
}

function MarkedButton({ item }: { readonly item: AvalonBarAction }) {
  return (
    <Pressable
      accessible
      className="size-11 items-center justify-center"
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
