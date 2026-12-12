import { KIN_UNDO_MS, KIN_WORK_COPY } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { useEffect } from "react";
import { View } from "react-native";

import { Toast } from "../../../components/ui/Toast";

/**
 * A Files change with its Undo, under the list rather than over its rows. Its sentence wraps, so
 * the folder it names is read whole, and it goes after the usual eight seconds.
 */
export function KinFilesUndoToast(props: {
  readonly paused: boolean;
  readonly text: string;
  readonly bottom: number;
  readonly onUndo: (() => void) | null;
  readonly onDismiss: () => void;
}) {
  const { onDismiss, paused } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Undo stays eight seconds, then the change only lives in the file's versions
  useEffect(
    () =>
      paused
        ? undefined
        : scheduleKinBounded({ delayMs: KIN_UNDO_MS, maxRuns: 1 }, () => onDismiss()),
    [onDismiss, paused],
  );
  return (
    <View collapsable={false} className="px-4 pt-2" style={{ paddingBottom: props.bottom }}>
      <Toast
        opaque
        message={props.text}
        {...(props.onUndo === null
          ? {}
          : { action: { label: KIN_WORK_COPY.undo, onPress: props.onUndo } })}
        dismissMode="swipe"
        onDismiss={onDismiss}
      />
    </View>
  );
}
