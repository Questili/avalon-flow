import { AVALON_HOST_STATUS_COPY } from "@t3tools/client-runtime/avalon/avalonHostStatus";
import { useMessages } from "gt-react-native";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar as NativeAppBar } from "../../../components/ui/AppBar";
import type { AppBarProps } from "../../../components/ui/AppBar.types";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Toolbar } from "../../../components/ui/Toolbar";

export const AvalonComputerAttention = createContext(false);

/** The native action has no badge slot. Replace only a badged gear, leaving the other actions native. */
export function AppBar(props: AppBarProps) {
  const attention = use(AvalonComputerAttention);
  const m = useMessages();
  const settings = props.actions?.find((item) => item.icon === "gearshape");
  if (!attention || settings === undefined) return <NativeAppBar {...props} />;
  const gear = (
    <Pressable
      className="size-11 items-center justify-center"
      accessibilityRole="button"
      accessibilityLabel={m(AVALON_HOST_STATUS_COPY.settingsAttention)}
      onPress={settings.onPress}
    >
      <SymbolView name="gearshape" size={22} tintColorClassName="accent-icon" />
      <View className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger-foreground" />
    </Pressable>
  );
  return (
    <NativeAppBar
      {...props}
      actions={props.actions?.filter((item) => item !== settings) ?? []}
      trailing={Platform.OS === "ios" ? <Toolbar.Custom>{gear}</Toolbar.Custom> : gear}
    />
  );
}
