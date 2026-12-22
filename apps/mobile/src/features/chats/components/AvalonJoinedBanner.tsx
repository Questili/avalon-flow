import { AVALON_JOINED } from "@t3tools/client-runtime/avalon/avalonJoin";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAvalonTextGrows } from "./avalonTextGrows";

/**
 * "Joined as <name>", to keep or change. Keeps icon, label, action and dismiss aligned on one axis;
 * at larger text sizes, Change name moves cleanly underneath so the name never wraps awkwardly.
 */
export function AvalonJoinedBanner(props: {
  readonly name: string;
  readonly onKeep: () => void;
  readonly onChange: () => void;
}) {
  const large = useAvalonTextGrows();
  const message = AVALON_JOINED.banner(props.name);
  return (
    <View className="px-4 pb-2 pt-2">
      <View className="gap-2.5 rounded-2xl border border-border bg-card px-3.5 py-3">
        <View className="flex-row items-center gap-3">
          <SymbolView name="person.crop.circle" size={18} tintColorClassName="accent-icon-muted" />
          <Text
            textRole="footnote"
            accessibilityLiveRegion="polite"
            className="min-w-0 flex-1 font-t3-medium text-foreground"
          >
            {message}
          </Text>
          {large ? null : (
            <Button
              tone="secondary"
              size="compact"
              label={AVALON_JOINED.change}
              onPress={props.onChange}
            />
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={AVALON_JOINED.keep}
            onPress={props.onKeep}
            hitSlop={10}
            className="size-7 items-center justify-center rounded-full active:opacity-60"
          >
            <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
          </Pressable>
        </View>
        {large ? (
          <View className="items-start pl-7">
            <Button
              tone="secondary"
              size="compact"
              label={AVALON_JOINED.change}
              onPress={props.onChange}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
