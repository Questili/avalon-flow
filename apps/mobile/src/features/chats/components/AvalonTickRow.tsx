import { useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";

/** A row of a list several can be ticked in: each shows its circle, ticked or not. */
export function AvalonTickRow(props: {
  readonly label: string;
  readonly description?: string;
  /** At the row's end, as in every list; `also`: the same in another currency. */
  readonly amount: string;
  readonly also?: string | undefined;
  readonly selected: boolean;
  readonly separated?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  // At the largest text sizes nothing fits beside a name.
  const stacks = useWindowDimensions().fontScale >= 1.5;
  const amount = (
    <View className={stacks ? "pt-1" : "shrink-0 items-end self-start"}>
      <Text textRole="body" className="font-t3-medium tabular-nums text-foreground">
        {props.amount}
      </Text>
      {props.also === undefined ? null : (
        <Text textRole="footnote" className="tabular-nums text-foreground-muted">
          {props.also}
        </Text>
      )}
    </View>
  );
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  return (
    <RowPressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${props.label}, ${props.amount}`}
      accessibilityHint={props.description}
      accessibilityState={{ checked: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      android_ripple={{ color: rippleStyle.backgroundColor }}
      className={cn("bg-grouped-card", props.separated && "border-t border-border-subtle")}
    >
      <ListRowLayout
        label={props.label}
        description={props.description}
        disabled={props.disabled}
        {...(stacks ? { meta: amount } : { accessory: amount })}
        leading={
          <SymbolView
            name={props.selected ? "checkmark.circle.fill" : "circle"}
            size={22}
            tintColorClassName={props.selected ? "accent-primary" : "accent-icon-muted"}
            type="monochrome"
          />
        }
      />
    </RowPressable>
  );
}
