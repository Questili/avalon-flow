import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useMessages } from "gt-react-native";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar as NativeAppBar } from "../../../components/ui/AppBar";
import type { AppBarAction, AppBarProps } from "../../../components/ui/AppBar.types";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Toolbar } from "../../../components/ui/Toolbar";

export const KinComputerAttention = createContext(false);

export interface KinBarAction extends AppBarAction {
  /** A count over its corner. */
  readonly count?: string;
}

/**
 * The native action has no badge slot. From the first badged one on, actions are drawn here, so
 * they keep their order; the ones before it stay native.
 */
export function AppBar(props: AppBarProps) {
  const attention = use(KinComputerAttention);
  const m = useMessages();
  const actions: ReadonlyArray<KinBarAction> = props.actions ?? [];
  const marked = (item: KinBarAction) =>
    item.count !== undefined || (attention && item.icon === "gearshape");
  const first = actions.findIndex(marked);
  if (first < 0) return <NativeAppBar {...props} />;
  const drawn = actions.slice(first).map((item) => {
    const button = (
      <Pressable
        key={item.icon.toString()}
        className="size-11 items-center justify-center"
        accessibilityRole="button"
        accessibilityLabel={
          marked(item) && item.count === undefined
            ? m(KIN_HOST_STATUS_COPY.settingsAttention)
            : item.accessibilityLabel
        }
        onPress={item.onPress}
      >
        <SymbolView name={item.icon} size={22} tintColorClassName="accent-icon" />
        {item.count !== undefined ? (
          <View className="absolute end-0.5 top-0.5 h-4.5 min-w-4.5 items-center justify-center rounded-full bg-primary px-1">
            <Text
              allowFontScaling={false}
              className="font-t3-semibold text-2xs text-primary-foreground"
            >
              {item.count}
            </Text>
          </View>
        ) : marked(item) ? (
          <View className="absolute end-1.5 top-1.5 size-2 rounded-full bg-danger-foreground" />
        ) : null}
      </Pressable>
    );
    return Platform.OS === "ios" ? (
      <Toolbar.Custom key={item.icon.toString()}>{button}</Toolbar.Custom>
    ) : (
      button
    );
  });
  return <NativeAppBar {...props} actions={actions.slice(0, first)} trailing={<>{drawn}</>} />;
}
