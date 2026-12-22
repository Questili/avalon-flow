import { AVALON_UNDO_MS, AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { Toast } from "../../../components/ui/Toast";
import { useAppActive } from "../../../lib/appState";

/**
 * A change with a way back, such as Mark done or a new due date: its Undo, for eight seconds.
 * Over the dock at `bottom`, or in place above a screen's footer when `bottom` is null.
 */
export function AvalonTasksUndoToast(props: {
  readonly text: string;
  readonly bottom: number | null;
  readonly onUndo: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const { onDismiss, onUndo } = props;
  const focused = useIsFocused();
  const active = useAppActive();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const dismiss = useEffectEvent(onDismiss);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- give Undo its full window again after a sheet or the app switcher covered it
  useEffect(() => {
    if (!focused || !active) return;
    return scheduleAvalonBounded({ delayMs: AVALON_UNDO_MS, maxRuns: 1 }, () => dismiss());
  }, [focused, active]);
  const toast = (
    <Toast
      opaque
      message={props.text}
      {...(onUndo === null ? {} : { action: { label: AVALON_WORK_COPY.undo, onPress: onUndo } })}
      dismissMode="swipe"
      onDismiss={onDismiss}
    />
  );
  if (props.bottom === null) return <View className="px-4 pb-2">{toast}</View>;
  return (
    <View
      collapsable={false}
      className="absolute right-4 left-4 z-[100]"
      style={{ bottom: Math.max(props.bottom, keyboard + 12) }}
      pointerEvents="box-none"
    >
      {toast}
    </View>
  );
}
