import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { cn } from "../../../lib/cn";

/** A task row's first column: 48 wide, so its tick is a full touch target (classes count rem 14). */
export const AVALON_TICK_COLUMN = 48;

/** The circle that marks a task done or open again, a 48×48 touch target beside the row's own. */
export function AvalonTick(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      accessibilityState={{ disabled: props.disabled, busy: props.disabled }}
      onPress={props.onPress}
      className={cn(
        "items-center rounded-full active:bg-subtle-strong active:opacity-60",
        props.className,
      )}
      style={{ width: AVALON_TICK_COLUMN, minHeight: AVALON_TICK_COLUMN }}
    >
      {props.children}
    </Pressable>
  );
}
