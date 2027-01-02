import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { GlassSurface } from "../../../components/ui/GlassSurface";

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
      // Held by its foot, so large words grow it up over the feed and never down over the box.
      className="absolute inset-x-4 z-20 mb-1 items-end"
      style={{ bottom: "100%" }}
    >
      <GlassSurface
        glassEffectStyle="regular"
        style={{ borderRadius: 999 }}
        className={
          hasUnseen
            ? "min-h-11 max-w-full android:min-h-12 items-center justify-center"
            : "h-11 w-11 android:h-12 android:w-12 items-center justify-center"
        }
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          onPress={props.onScrollToEnd}
          className={
            hasUnseen
              ? "min-h-11 max-w-full android:min-h-12 flex-row items-center justify-center gap-1.5 px-4 py-1 active:opacity-70"
              : "h-11 w-11 android:h-12 android:w-12 items-center justify-center active:opacity-70"
          }
        >
          <SymbolView
            name={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
            size={hasUnseen ? 14 : 17}
            tintColorClassName="accent-foreground"
          />
          {hasUnseen ? (
            <Text className="shrink font-t3-medium text-xs text-foreground">{label}</Text>
          ) : null}
        </Pressable>
      </GlassSurface>
    </View>
  );
}
