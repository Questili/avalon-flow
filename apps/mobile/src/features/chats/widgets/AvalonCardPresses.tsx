import { useAvalonPressGuard } from "@t3tools/client-runtime/avalon/react/avalonPressGuard";
import { type ReactNode, useCallback, useRef } from "react";
import { View } from "react-native";

import { AvalonPressCounts } from "../../../lib/avalonPress";

/**
 * A row of card buttons that takes no tap until they have stood a moment (`avalonCardPress.ts`).
 * The row itself takes a tap that comes too soon, so the button under it neither dims nor acts;
 * Android's native buttons get it all the same and ask when they are let go (`avalonPress.ts`).
 * A screen reader's own press isn't a touch and always counts.
 */
export function AvalonCardPresses(props: {
  /** Names the buttons in the row; another name is another row. */
  readonly row: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const guard = useAvalonPressGuard(props.row);
  /** When the touch now on the row began, until a button asks about it. */
  const began = useRef<number | null>(null);
  const counts = useCallback(() => {
    const at = began.current;
    began.current = null;
    return at === null || guard.takes(at);
  }, [guard]);
  return (
    <AvalonPressCounts value={counts}>
      <View
        className={props.className}
        onStartShouldSetResponderCapture={() => {
          began.current = performance.now();
          return !guard.takes(began.current);
        }}
        // Let go on the row, which kept it: no button will ask. A native button's touch ends here
        // as cancelled instead, before it asks.
        onResponderRelease={() => {
          began.current = null;
        }}
      >
        {props.children}
      </View>
    </AvalonPressCounts>
  );
}
