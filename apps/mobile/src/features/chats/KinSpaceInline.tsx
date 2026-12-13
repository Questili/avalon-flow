import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useMessages } from "gt-react-native";
import { Fragment, useRef, useState, type ReactNode } from "react";
import { View, type TextInputInstance } from "react-native";

import type { AppBarMenu, AppBarProps } from "../../components/ui/AppBar.types";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { IconButton } from "../../components/ui/IconButton";
import { Menu } from "../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../components/ui/menuActionItems";
import { SearchField } from "../../components/ui/SearchField";

export function KinSpaceInlineMenus({ menus }: { menus: readonly AppBarMenu[] }) {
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
        <View className="min-h-11 justify-center">
          <Chip label={menu.title} icon={menu.icon} trailingIcon="chevron.down" wrap />
        </View>
      </Menu>
    ),
  );
}

/** In a composed Space the page owns the native header and scroll. Keep each list's own controls. */
export function KinSpaceInlineBar({
  title,
  subtitle,
  actions,
  menus,
  search,
  refresh,
}: AppBarProps) {
  const inputRef = useRef<TextInputInstance>(null);
  return (
    <View className="gap-2 px-4">
      <View className="flex-row flex-wrap items-center">
        <View className="grow basis-32">
          <Text accessibilityRole="header" textRole="headline" className="text-foreground">
            {title}
          </Text>
          {subtitle ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {subtitle}
            </Text>
          ) : null}
        </View>
        {actions?.map((action) => (
          <IconButton key={action.accessibilityLabel} {...action} />
        ))}
        {refresh && <IconButton {...refresh} icon="arrow.clockwise" />}
      </View>
      {search && (
        <View className="flex-row">
          <SearchField
            inputRef={inputRef}
            autoFocus={false}
            accessibilityLabel={search.accessibilityLabel ?? search.placeholder}
            clearAccessibilityLabel={search.clearAccessibilityLabel ?? search.placeholder}
            value={search.value}
            placeholder={search.placeholder}
            onChangeText={search.onChangeText}
          />
        </View>
      )}
      <View className="flex-row flex-wrap items-center gap-x-2">
        <KinSpaceInlineMenus menus={menus ?? []} />
      </View>
    </View>
  );
}

export function KinSpaceInlineContent({ children }: { children: ReactNode }) {
  return children;
}

// Mount a short prefix; the canonical footer requests another host page only after it is shown.
const STEP = 10;
export function KinSpaceInlineList<T>(props: {
  readonly data: readonly T[];
  readonly keyExtractor: (item: T) => string;
  readonly renderItem: (row: { item: T }) => ReactNode;
  readonly ListHeaderComponent: ReactNode;
  readonly ListEmptyComponent: ReactNode;
  readonly ListFooterComponent: ReactNode;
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
            label={m(KIN_SPACE_COPY.showMore)}
            onPress={() => setLimit(limit + STEP)}
          />
        </View>
      ) : (
        props.ListFooterComponent
      )}
    </>
  );
}
