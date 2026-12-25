import { useEffectEvent, useState, type ReactNode } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

// Before a Pressable's own half second, so a file's long press (Share) gives way to this one.
const HOLD_MS = 400;

/**
 * Holds anywhere on `children`, over whatever they do with a tap: a native gesture, since a press
 * handler around a file never hears a touch the file has taken. A tap still goes to the file.
 */
export function AvalonHold(props: { readonly onHold: () => void; readonly children: ReactNode }) {
  const onHold = useEffectEvent(() => props.onHold());
  const [gesture] = useState(() =>
    Gesture.LongPress()
      .minDuration(HOLD_MS)
      .runOnJS(true)
      .onStart(() => onHold()),
  );
  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} className="max-w-full">
        {props.children}
      </View>
    </GestureDetector>
  );
}
