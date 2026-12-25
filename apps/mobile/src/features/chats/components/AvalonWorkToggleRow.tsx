import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { cn } from "../../../lib/cn";
import { useAvalonTextGrows } from "./avalonTextGrows";

/**
 * A switch row the whole of which flips its switch, not only the switch drawn at its end. Set
 * larger, the switch goes under the label, so the label keeps the chosen size and whole words.
 */
export function AvalonWorkToggleRow(props: React.ComponentProps<typeof ListToggleRow>) {
  const { value, disabled, onValueChange } = props;
  const stacked = useAvalonTextGrows() && value !== null;
  return (
    <Pressable
      accessible={false}
      disabled={disabled || value === null}
      onPress={() => {
        if (value !== null) onValueChange(!value);
      }}
    >
      {stacked ? (
        <View
          collapsable={Platform.OS !== "android"}
          className={cn("gap-2 px-4 py-3", disabled && "opacity-45")}
        >
          <View className="flex-row items-start gap-3">
            {props.icon === undefined ? null : (
              <SymbolView name={props.icon} size={22} tintColorClassName="accent-icon" />
            )}
            <View className="min-w-0 flex-1 gap-1">
              <Text textRole="body" className="text-foreground">
                {props.label}
              </Text>
              {props.description ? (
                <Text textRole="footnote" className="text-foreground-muted">
                  {props.description}
                </Text>
              ) : null}
            </View>
          </View>
          <ThemedSwitch
            accessibilityLabel={props.label}
            accessibilityHint={props.description}
            disabled={disabled}
            style={{ alignSelf: "flex-end" }}
            onValueChange={onValueChange}
            value={value}
          />
        </View>
      ) : (
        <ListToggleRow {...props} />
      )}
    </Pressable>
  );
}
