import { useResolveClassNames } from "uniwind";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";

/** A row of a list several can be ticked in: each shows its circle, ticked or not. */
export function AvalonTickRow(props: {
  readonly label: string;
  readonly description?: string;
  readonly selected: boolean;
  readonly separated?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  return (
    <RowPressable
      accessibilityRole="checkbox"
      accessibilityLabel={props.label}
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
