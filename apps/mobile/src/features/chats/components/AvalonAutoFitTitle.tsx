import { use } from "react";
import { useWindowDimensions, View } from "react-native";

import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { AppText } from "../../../components/ui/AppText";
import {
  isAvalonHeaderRoute,
  avalonHeaderOptions,
  shouldAutoFitAvalonTitle,
} from "../../../components/ui/headerFit";
import { HeaderItemsWidthContext } from "../../../native/header-items-width";

function AvalonAutoFitTitle(props: {
  readonly title: string;
  readonly style: ReturnType<typeof avalonHeaderOptions>["headerTitleStyle"];
  readonly reservedWidth: number;
}) {
  const { width } = useWindowDimensions();
  const itemsWidth = use(HeaderItemsWidthContext) ?? 0;
  const maxWidth = Math.max(112, width - Math.max(itemsWidth + 28, props.reservedWidth));
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={props.title}
      style={{ width: maxWidth, overflow: "hidden" }}
    >
      <AppText
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.58}
        ellipsizeMode="tail"
        allowFontScaling={false}
        style={[props.style, { maxWidth }]}
        className="font-t3-bold text-foreground"
      >
        {props.title}
      </AppText>
    </View>
  );
}

export function avalonAutoFitHeader(input: {
  readonly route: string | undefined;
  readonly fontScale: number;
  readonly title: string | undefined;
  readonly subtitle: string | null | undefined;
  readonly props: AppBarProps;
  readonly entriesCount: number;
  readonly closeInspector: boolean;
  readonly topSearch: boolean;
  readonly leadingCount: number;
}) {
  const base = avalonHeaderOptions(input.fontScale, input.route);
  const autoFit = shouldAutoFitAvalonTitle({
    route: input.route,
    title: input.title,
    subtitle: input.subtitle,
    hasTitleMenu: Boolean(input.props.titleMenu?.items.length),
    hasTitleContent: input.props.titleContent !== undefined,
  });
  const trailingCount =
    input.entriesCount +
    (input.props.trailing ? 1 : 0) +
    (input.props.confirm ? 1 : 0) +
    (input.closeInspector ? 1 : 0) +
    (input.topSearch ? 1 : 0);
  const reservedWidth =
    (input.leadingCount > 0 ? 16 + input.leadingCount * 48 + 8 : 16) +
    (trailingCount > 0 ? 24 + trailingCount * 48 + 16 : 16);
  const title = input.title;
  return {
    key: autoFit ? `fit:${reservedWidth}` : "native",
    options: {
      ...base,
      ...(isAvalonHeaderRoute(input.route) && input.props.titleContent === undefined
        ? {
            headerTitle:
              autoFit && title !== undefined
                ? () => (
                    <AvalonAutoFitTitle
                      title={title}
                      style={base.headerTitleStyle}
                      reservedWidth={reservedWidth}
                    />
                  )
                : undefined,
          }
        : undefined),
    },
  };
}
