import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { useMessages } from "gt-react-native";
import { Fragment, useState, type ReactNode } from "react";
import { View } from "react-native";

import type { AppBarMenu, AppBarMenuItem, AppBarProps } from "../../components/ui/AppBar.types";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";

export function AvalonSpaceInlineMenus({
  menus,
  compact,
}: {
  menus: readonly AppBarMenu[];
  compact?: boolean;
}) {
  return menus.map((menu) =>
    menu.items.length === 0 ? null : (
      <Menu
        key={menu.title}
        accessible
        accessibilityRole="button"
        accessibilityLabel={menu.title}
        actions={menuActionsFromAppBarItems(menu.items)}
        onPressAction={({ nativeEvent }) => {
          const action = findAppBarMenuItem(menu.items, nativeEvent.event);
          if (action && !action.disabled) action.onPress();
        }}
      >
        {compact ? (
          <View className="size-11 items-center justify-center">
            <SymbolView name={menu.icon} size={22} tintColorClassName="accent-foreground" />
          </View>
        ) : (
          <View className="min-h-11 justify-center">
            <Chip label={menu.title} icon={menu.icon} trailingIcon="chevron.down" wrap />
          </View>
        )}
      </Menu>
    ),
  );
}

/**
 * In a composed Space the page owns the native header, scroll and its one search field; a list
 * keeps its other controls and follows that search through `useAvalonSpacePageQuery`.
 */
export function AvalonSpaceInlineBar({ title, subtitle, actions, menus, refresh }: AppBarProps) {
  const m = useMessages();
  const items: AppBarMenuItem[] = (actions ?? []).map((action, index) => ({
    id: "action:" + index,
    title: action.accessibilityLabel,
    disabled: !!(action.disabled || action.loading),
    onPress: action.onPress,
  }));
  for (const menu of menus ?? []) {
    if (menu.items.length === 0) continue;
    if (menu.icon === "ellipsis") items.push(...menu.items);
    else items.push({ id: "menu:" + items.length, title: menu.title, items: menu.items });
  }
  if (refresh)
    items.push({
      id: "refresh-list",
      title: refresh.accessibilityLabel,
      disabled: !!refresh.disabled,
      onPress: refresh.onPress,
    });
  return (
    <View className="flex-row items-center px-4">
      <View className="min-w-0 flex-1">
        <Text accessibilityRole="header" textRole="headline" className="text-foreground">
          {title}
        </Text>
        {subtitle ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {subtitle}
          </Text>
        ) : null}
      </View>
      <AvalonSpaceInlineMenus
        menus={[
          { title: title + " · " + m(AVALON_SPACE_COPY.moreActions), icon: "ellipsis", items },
        ]}
        compact
      />
    </View>
  );
}

export function AvalonSpaceInlineContent({ children }: { children: ReactNode }) {
  return children;
}

// Mount a short prefix; the canonical footer requests another host page only after it is shown.
const STEP = 10;
export function AvalonSpaceInlineList<T>(props: {
  readonly data: readonly T[];
  readonly keyExtractor: (item: T) => string;
  readonly renderItem: (row: { item: T }) => ReactNode;
  readonly ListHeaderComponent?: ReactNode;
  readonly ListEmptyComponent?: ReactNode;
  readonly ListFooterComponent?: ReactNode;
}) {
  const m = useMessages();
  const [limit, setLimit] = useState(STEP);
  return (
    <>
      {props.ListHeaderComponent}
      {props.data.length === 0 ? props.ListEmptyComponent : null}
      {props.data.slice(0, limit).map((item) => (
        <Fragment key={props.keyExtractor(item)}>{props.renderItem({ item })}</Fragment>
      ))}
      {limit < props.data.length ? (
        <View className="px-4 pt-2">
          <Button
            tone="text"
            label={m(AVALON_SPACE_COPY.showMore)}
            onPress={() => setLimit(limit + STEP)}
          />
        </View>
      ) : (
        props.ListFooterComponent
      )}
    </>
  );
}
