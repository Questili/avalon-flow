import { useAvalonPressGuard } from "@t3tools/client-runtime/avalon/react/avalonPressGuard";
import { type ComponentProps, type ReactNode, useCallback, useRef } from "react";
import { Pressable, View } from "react-native";

import { AvalonPressCounts, useAvalonPress } from "../../../lib/avalonPress";

/**
 * A row of card buttons that takes no tap until they have stood a moment (`avalonCardPress.ts`). It
 * keeps an early touch from them, and each asks again as it acts: the card may have changed under
 * the finger. VoiceOver's tap arrives as a touch and waits like one; TalkBack's doesn't.
 */
export function AvalonCardPresses(props: {
  /** Names the buttons in the row; another name is another row. */
  readonly row: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const guard = useAvalonPressGuard(props.row);
  /** When the touch now on the row began, until a control asks about it. */
  const touched = useRef<number | null>(null);
  const counts = useCallback(
    (began = touched.current) => {
      touched.current = null;
      return began === null || guard.takes(began);
    },
    [guard],
  );
  return (
    <AvalonPressCounts value={counts}>
      <View
        className={props.className}
        onStartShouldSetResponderCapture={({ nativeEvent }) => {
          // The touch's own time, on `performance.now()`'s clock: a busy app hears of it late.
          touched.current = nativeEvent.timestamp;
          return !guard.stands(nativeEvent.timestamp);
        }}
        // Let go on the row, which kept it: no button will ask. A native button's touch ends here
        // as cancelled instead, before it asks.
        onResponderRelease={() => {
          touched.current = null;
        }}
      >
        {props.children}
      </View>
    </AvalonPressCounts>
  );
}

/** A plain pressable inside a row of card buttons. */
export function AvalonCardPressable({
  onPress,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "onPress"> & { readonly onPress: () => void }) {
  return <Pressable {...props} onPress={useAvalonPress(onPress)} />;
}
