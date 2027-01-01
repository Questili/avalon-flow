import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

/** A row above the chats that opens a page of its own, such as Home. */
export function AvalonListBanner(props: {
  readonly title: string;
  readonly summary?: string;
  readonly symbol: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly onPress: () => void;
}) {
  const grows = useAvalonTextGrows();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      onPress={props.onPress}
      className="min-h-16 flex-row items-center gap-3 px-5 py-2.5 active:opacity-60"
    >
      <View className="size-10 items-center justify-center">
        <SymbolView
          name={props.symbol}
          size={22}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {props.title}
        </Text>
        {!props.summary ? null : (
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(2, grows)}
            className="text-foreground-muted"
          >
            {props.summary}
          </Text>
        )}
      </View>
      <SymbolView
        name="chevron.right"
        size={13}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );
}
