import type { AvalonRecordState } from "@t3tools/contracts/avalonWork";

import { View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";

const STATE: Record<AvalonRecordState, { readonly name: AppSymbolName; readonly tint: string }> = {
  open: { name: "circle", tint: "accent-icon-muted" },
  doing: { name: "ellipsis.circle", tint: "accent-primary" },
  waiting: { name: "clock", tint: "accent-warning-foreground" },
  done: { name: "checkmark.circle.fill", tint: "accent-icon-muted" },
  dropped: { name: "circle.dashed", tint: "accent-icon-muted" },
};

/** Where a task stands, at a glance. The words beside it say the same, so it is decoration. */
export function AvalonWorkStateSymbol(props: {
  readonly state: AvalonRecordState;
  readonly size?: number;
  /** A late task's mark turns red, as its due date does. */
  readonly late?: boolean;
}) {
  const { name } = STATE[props.state];
  const tint = props.late === true ? "accent-danger-foreground" : STATE[props.state].tint;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView name={name} size={props.size ?? 20} tintColorClassName={tint} type="monochrome" />
    </View>
  );
}

/** The avatar box a task chat's mark fills, at AvalonAvatar's sizes for the same places. */
export const AVALON_TASK_MARK_SIZE = { regular: 40, bar: 44, large: 48 } as const;

/** A task chat's face where other chats show who they are with: its task's state, in the avatar's box. */
export function AvalonTaskChatMark(props: {
  readonly state: AvalonRecordState;
  readonly late?: boolean;
  readonly size: number;
}) {
  return (
    <View className="items-center justify-center" style={{ width: props.size, height: props.size }}>
      <AvalonWorkStateSymbol
        state={props.state}
        size={Math.round(props.size * 0.7)}
        {...(props.late === undefined ? {} : { late: props.late })}
      />
    </View>
  );
}
