import { GlassView } from "expo-glass-effect";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { withUniwind } from "uniwind";

import { cn } from "../../lib/cn";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";

const ChipGlass = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

export function Chip(props: {
  readonly label: string;
  readonly selected?: boolean;
  readonly icon?: AppSymbolName;
  /** Drawn before the label in place of an icon, such as a person's picture. */
  readonly leading?: ReactNode;
  readonly trailingIcon?: AppSymbolName;
  readonly size?: "small" | "default";
  readonly glass?: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  /** Lets a long label wrap instead of cutting at the chip's width, as at large text. */
  readonly wrap?: boolean;
  /** Shows the whole label on its one line, for a row that scrolls sideways. */
  readonly whole?: boolean;
  /** Plain words until it is the selected one, for a row under another row of chips. */
  readonly quiet?: boolean;
}) {
  const small = props.size === "small";
  const filled = props.selected && !props.quiet;
  const layout = cn(
    "flex-row items-center gap-1.5 rounded-2xl px-3",
    small ? "py-1" : "min-h-8 py-1.5",
  );
  const iconColor = props.selected ? "accent-primary-foreground" : "accent-icon-muted";
  const content = (
    <>
      {props.leading}
      {props.icon ? (
        <SymbolView name={props.icon} size={15} tintColorClassName={iconColor} />
      ) : null}
      <AppText
        textRole={small ? "caption" : "footnote"}
        numberOfLines={small || props.wrap ? undefined : 1}
        className={cn(
          "shrink",
          !small && !props.wrap && !props.whole && "max-w-[180px]",
          !small && "font-t3-medium",
          filled ? "text-primary-foreground" : "text-foreground-muted",
          props.quiet && props.selected && "text-foreground",
        )}
      >
        {props.label}
      </AppText>
      {props.trailingIcon ? (
        <SymbolView name={props.trailingIcon} size={11} tintColorClassName={iconColor} />
      ) : null}
    </>
  );
  const body =
    props.glass && NATIVE_LIQUID_GLASS_SUPPORTED ? (
      <ChipGlass
        isInteractive
        colorScheme={props.colorScheme}
        tintColorClassName={props.selected ? "accent-primary" : undefined}
        className={layout}
      >
        {content}
      </ChipGlass>
    ) : (
      <View
        className={cn(
          layout,
          filled ? "bg-primary" : small ? "bg-grouped-card" : "bg-subtle",
          props.quiet && (props.selected ? "bg-foreground/12" : "bg-transparent"),
        )}
      >
        {content}
      </View>
    );
  return props.onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      // A small chip draws about 24 tall: the slop makes its touch area 44.
      hitSlop={small ? { top: 11, bottom: 11, left: 6, right: 6 } : 6}
      className={props.disabled ? "opacity-45" : "active:opacity-70"}
    >
      {body}
    </Pressable>
  ) : (
    body
  );
}
