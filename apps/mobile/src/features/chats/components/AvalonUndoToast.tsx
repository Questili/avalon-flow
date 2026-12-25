import { AVALON_UNDO_MS, AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { Toast } from "../../../components/ui/Toast";
import { useAppActive } from "../../../lib/appState";

/**
 * What was just done, with its Undo, for eight seconds: under a list, or floating `over` a page
 * at `bottom`. The next thing done takes its place where it stands, and has its own eight seconds.
 */
export function AvalonUndoToast(props: {
  /** Which act this is about. */
  readonly id: string | number;
  readonly text: string;
  /** On one line, cut where it ends: for a record's name, not for why something went wrong. */
  readonly brief?: boolean;
  readonly bottom: number;
  readonly over?: boolean;
  /** Stays while its Undo is on its way. */
  readonly paused?: boolean;
  readonly onUndo: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const { bottom, id, onDismiss, onUndo } = props;
  const focused = useIsFocused();
  const active = useAppActive();
  const waits = !focused || !active || props.paused === true;
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const dismiss = useEffectEvent((of: string | number) => {
    if (of === id) onDismiss();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- give Undo its full window again after a sheet or the app switcher covered it
  useEffect(() => {
    if (waits) return;
    return scheduleAvalonBounded({ delayMs: AVALON_UNDO_MS, maxRuns: 1 }, () => dismiss(id));
  }, [waits, id]);
  return (
    <View
      collapsable={false}
      className={props.over === true ? "absolute right-4 left-4 z-[100]" : "px-4 pt-2"}
      style={
        props.over === true
          ? { bottom: Math.max(bottom, keyboard + 12) }
          : { paddingBottom: bottom }
      }
      pointerEvents="box-none"
    >
      <Toast
        opaque
        singleLine={props.brief === true}
        message={props.text}
        {...(onUndo === null ? {} : { action: { label: AVALON_WORK_COPY.undo, onPress: onUndo } })}
        dismissMode="swipe"
        onDismiss={onDismiss}
      />
    </View>
  );
}
