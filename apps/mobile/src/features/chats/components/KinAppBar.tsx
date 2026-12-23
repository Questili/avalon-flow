import { KIN_HOST_STATUS_COPY } from "@t3tools/client-runtime/kin/kinHostStatus";
import { useMessages } from "gt-react-native";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppBar as NativeAppBar } from "../../../components/ui/AppBar";
import type { AppBarAction, AppBarProps } from "../../../components/ui/AppBar.types";
import { SymbolView } from "../../../components/ui/AppSymbol";

export const KinComputerAttention = createContext(false);

export interface KinBarAction extends AppBarAction {
  /** A dot over its corner. */
  readonly dot?: true;
}

/**
 * The dot on Settings when a computer needs a look. Native buttons have no badge, so a marked one is drawn here: iOS puts it in its own place, and Android draws every one
 * after it too, so they keep their order.
 */
export function AppBar(props: AppBarProps) {
  const attention = use(KinComputerAttention);
  const m = useMessages();
  const actions = (props.actions ?? []).map((item: KinBarAction): KinBarAction =>
    attention && item.icon === "gearshape"
      ? { ...item, dot: true, accessibilityLabel: m(KIN_HOST_STATUS_COPY.settingsAttention) }
      : item,
  );
  const first = actions.findIndex((item) => item.dot === true);
  if (first < 0) return <NativeAppBar {...props} />;
  if (Platform.OS === "ios")
    return (
      <NativeAppBar
        {...props}
        actions={actions.map((item) =>
          item.dot !== true ? item : { ...item, drawn: <MarkedButton item={item} /> },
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

function MarkedButton({ item }: { readonly item: KinBarAction }) {
  return (
    <Pressable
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
      <View className="absolute end-1.5 top-1.5 size-2 rounded-full bg-danger-foreground" />
    </Pressable>
  );
}
