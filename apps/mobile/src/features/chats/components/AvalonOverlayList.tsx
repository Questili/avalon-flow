import type { ReactNode } from "react";
import { ScrollView, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { avalonOverlayRoom } from "./avalonOverlayRoom";

/** Rows that open over the composer: as tall as they are, up to `avalonOverlayRoom`, then they scroll. */
export function AvalonOverlayList(props: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  return (
    <ScrollView
      nestedScrollEnabled
      keyboardShouldPersistTaps="handled"
      alwaysBounceVertical={false}
      style={{ flexGrow: 0, maxHeight: avalonOverlayRoom(height, keyboard) }}
      contentContainerClassName={props.className}
    >
      {props.children}
    </ScrollView>
  );
}
