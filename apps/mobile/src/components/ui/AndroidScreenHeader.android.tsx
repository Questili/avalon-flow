import { AppActivityIndicator } from "./AppActivityIndicator";
import { Column, Text as NativeText, RNHostView } from "@expo/ui/jetpack-compose";
import { useGT } from "gt-react-native";
import { Fragment, use, useState, type ReactElement, type ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import type { AppSymbolName } from "./AppSymbol";
import { NativeAppBar } from "./NativeAppBar.android";
import { IconButton } from "./IconButton";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import {
  fitHeader,
  headerButtonRoom,
  headerMenuHeading,
  headerOverflowItems,
  headerTitleScale,
} from "./headerFit";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "./menuActionItems";
import type { AppBarMenu, AppBarMenuItem } from "./AppBar.types";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useToolbarLayout } from "./useToolbarLayout";
import { useControlTheme } from "./useControlTheme";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

export interface AndroidHeaderAction {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly iconScale?: number;
  readonly overflowOnly?: boolean;
  readonly primary?: boolean;
  readonly drawn?: ReactElement;
}

export function AndroidHeaderIconButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly iconScale?: number;
}) {
  return <IconButton {...props} tintColorClassName="accent-header-foreground" />;
}

export function AndroidScreenHeader(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly subtitleAccent?: boolean;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly leading?: ReactNode;
  /** Drawn first among the buttons while there is room. */
  readonly search?: AndroidHeaderAction;
  /** Menu buttons; an `ellipsis` one is the bar's one overflow (`headerFit.ts`). */
  readonly menus?: ReadonlyArray<AppBarMenu>;
  readonly trailing?: ReactNode;
  readonly onBack?: () => void;
  readonly embedded?: boolean;
  readonly hideBottomBorder?: boolean;
}) {
  const gt = useGT();
  const { colors } = useControlTheme();
  const titleTypography = useScaledTextRole("title");
  const subtitleTypography = useScaledTextRole("label");
  const inFormSheet = use(RoutedFormSheetContext);
  const { paddingTop, paddingBottom } = useToolbarLayout(props.embedded || inFormSheet);
  const [headerWidth, setHeaderWidth] = useState(0);
  const screen = useWindowDimensions();
  // Compose sizes text in sp, which the system scales again; this stops the title at 1.5×.
  const titleFit = headerTitleScale(screen.fontScale) / Math.max(screen.fontScale, 1);
  const titleStyle = {
    fontSize: titleTypography.fontSize * titleFit,
    lineHeight: titleTypography.lineHeight * titleFit,
  };
  const fit = fitHeader({
    search: props.search,
    actions: props.actions ?? [],
    menus: props.menus ?? [],
    platform: "android",
    room: headerButtonRoom({
      width: headerWidth || screen.width,
      fontScale: screen.fontScale,
      title: props.title,
      leading: (props.onBack ? 1 : 0) + (props.leading ? 1 : 0),
      trailing: props.trailing ? 1 : 0,
      // Material's 4dp bar insets and 16dp after the title.
      inset: 24,
    }),
  });
  const overflowItems = fit.overflow === null ? [] : headerOverflowItems(fit.overflow, "android");
  const buttons = [
    ...fit.shown,
    ...fit.primaryMenus.map((item) => ({ kind: "menu" as const, item })),
    ...fit.primaryActions.map((item) => ({ kind: "action" as const, item })),
  ];

  return (
    <View
      onLayout={(event) => setHeaderWidth(event.nativeEvent.layout.width)}
      className="border-b border-header-border bg-header"
      style={{
        paddingTop,
        paddingBottom,
        borderBottomWidth: props.hideBottomBorder ? 0 : undefined,
      }}
    >
      {inFormSheet ? (
        <View
          pointerEvents="none"
          className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
        />
      ) : null}
      <NativeAppBar
        navigationIcon={
          props.onBack || props.leading ? (
            <View collapsable={false} className="flex-row items-center">
              {props.onBack ? (
                <IconButton
                  accessibilityLabel={gt`Navigate up`}
                  icon="arrow.left"
                  tintColorClassName="accent-header-foreground"
                  onPress={props.onBack}
                />
              ) : null}

              {props.leading}
            </View>
          ) : undefined
        }
        title={
          props.titleContent ? (
            <RNHostView matchContents={{ vertical: true }}>
              <View collapsable={false}>{props.titleContent}</View>
            </RNHostView>
          ) : !props.subtitle ? (
            <NativeText
              color={colors["--color-header-foreground"]}
              maxLines={1}
              overflow="ellipsis"
              style={titleStyle}
            >
              {props.title}
            </NativeText>
          ) : (
            <Column>
              <NativeText
                color={colors["--color-header-foreground"]}
                maxLines={1}
                overflow="ellipsis"
                style={titleStyle}
              >
                {props.title}
              </NativeText>
              {props.subtitle ? (
                <NativeText
                  color={
                    props.subtitleAccent
                      ? colors["--color-primary-text"]
                      : colors["--color-foreground-muted"]
                  }
                  maxLines={1}
                  overflow="ellipsis"
                  style={subtitleTypography}
                >
                  {props.subtitle}
                </NativeText>
              ) : null}
            </Column>
          )
        }
        actions={
          buttons.length > 0 || fit.overflow !== null || props.trailing ? (
            <View collapsable={false} className="flex-row items-center">
              {buttons.map((entry) =>
                entry.kind === "menu" && entry.item.drawn ? (
                  <entry.item.drawn key={entry.item.title} {...entry.item} />
                ) : entry.kind === "menu" ? (
                  <HeaderMenuButton
                    key={entry.item.title}
                    title={headerMenuHeading(entry.item)}
                    accessibilityLabel={entry.item.title}
                    icon={entry.item.icon}
                    items={entry.item.items}
                  />
                ) : entry.item.drawn ? (
                  <Fragment key={entry.item.accessibilityLabel}>{entry.item.drawn}</Fragment>
                ) : entry.item.loading ? (
                  <View
                    key={entry.item.accessibilityLabel}
                    accessibilityLabel={entry.item.accessibilityLabel}
                    className="size-12 items-center justify-center"
                  >
                    <AppActivityIndicator colorClassName="accent-header-foreground" />
                  </View>
                ) : (
                  <AndroidHeaderIconButton
                    key={entry.item.accessibilityLabel}
                    accessibilityLabel={entry.item.accessibilityLabel}
                    disabled={entry.item.disabled}
                    selected={entry.item.selected}
                    icon={entry.item.icon}
                    iconScale={entry.item.iconScale}
                    onPress={entry.item.onPress}
                  />
                ),
              )}
              {fit.overflow === null ? null : fit.overflow.drawn ? (
                <fit.overflow.drawn
                  title={fit.overflow.more?.title ?? gt`More actions`}
                  icon="ellipsis"
                  items={overflowItems}
                />
              ) : (
                <HeaderMenuButton
                  title={fit.overflow.more?.status}
                  accessibilityLabel={fit.overflow.more?.title ?? gt`More actions`}
                  icon="ellipsis"
                  items={overflowItems}
                />
              )}
              {props.trailing}
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

function HeaderMenuButton(props: {
  readonly title: string | undefined;
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}) {
  return (
    <AndroidAnchoredMenu
      actions={menuActionsFromAppBarItems(props.items)}
      {...(props.title === undefined ? {} : { title: props.title })}
      onPressAction={({ nativeEvent }) => {
        const item = findAppBarMenuItem(props.items, nativeEvent.event);
        if (item && !item.disabled) item.onPress();
      }}
    >
      {(open) => (
        <AndroidHeaderIconButton
          accessibilityLabel={props.accessibilityLabel}
          icon={props.icon}
          onPress={open}
        />
      )}
    </AndroidAnchoredMenu>
  );
}
