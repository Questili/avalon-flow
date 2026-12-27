import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { GlassView } from "expo-glass-effect";
import { useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { withUniwind } from "uniwind";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ControlPill } from "../../../components/ui/ControlPill";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../native/native-glass";

const CONTROL_OVERLAY_OFFSET = (Platform.OS === "android" ? 48 : 44) + 10 - 6;

const UniwindGlassView = withUniwind(GlassView, {
  style: { fromClassName: "className" },
});

export function AvalonScrollToEndButton(props: {
  readonly colorScheme: "light" | "dark";
  readonly showScrollToEnd: boolean;
  readonly unseen: number;
  readonly onScrollToEnd: () => void;
}) {
  const gt = useGT();
  const hasUnseen = props.unseen > 0;
  if (!props.showScrollToEnd && !hasUnseen) return null;
  const label = props.unseen === 1 ? gt`New message` : gt`New messages`;
  const accessibilityLabel = hasUnseen ? AVALON_CHAT_COPY.unseen(props.unseen) : gt`Scroll to end`;

  return (
    <View
      pointerEvents="box-none"
      className="absolute inset-x-4 z-20 items-end"
      style={{ top: -CONTROL_OVERLAY_OFFSET }}
    >
      {NATIVE_LIQUID_GLASS_SUPPORTED ? (
        <UniwindGlassView
          colorScheme={props.colorScheme}
          glassEffectStyle="regular"
          isInteractive
          className={
            hasUnseen
              ? "h-11 items-center justify-center rounded-full"
              : "h-11 w-11 items-center justify-center rounded-full"
          }
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            onPress={props.onScrollToEnd}
            className={
              hasUnseen
                ? "h-11 flex-row items-center justify-center gap-1.5 px-4 active:opacity-70"
                : "h-11 w-11 items-center justify-center active:opacity-70"
            }
          >
            <SymbolView
              name={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
              size={hasUnseen ? 14 : 17}
              tintColorClassName="accent-foreground"
            />
            {hasUnseen ? (
              <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
                {label}
              </Text>
            ) : null}
          </Pressable>
        </UniwindGlassView>
      ) : hasUnseen ? (
        <ControlPill
          variant="pill"
          className="h-11 android:h-12 border border-border bg-glass-fallback shadow-md shadow-black/10"
          icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
          label={label}
          accessibilityLabel={accessibilityLabel}
          onPress={props.onScrollToEnd}
        />
      ) : (
        <ControlPill
          accessibilityLabel={accessibilityLabel}
          className="h-11 w-11 android:h-12 android:w-12 border border-border bg-glass-fallback shadow-md shadow-black/10"
          icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
          onPress={props.onScrollToEnd}
        />
      )}
    </View>
  );
}
