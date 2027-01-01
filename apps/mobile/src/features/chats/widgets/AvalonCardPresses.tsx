import { useAvalonPressGuard } from "@t3tools/client-runtime/avalon/react/avalonPressGuard";
import type { ReactNode } from "react";
import { View } from "react-native";

/**
 * A row of card buttons that takes no tap until they have stood a moment (`avalonCardPress.ts`).
 * The row itself takes a tap that comes too soon, so the button under it neither dims nor acts. A
 * screen reader's own press isn't a touch and always counts.
 */
export function AvalonCardPresses(props: {
  /** Names the buttons in the row; another name is another row. */
  readonly row: string;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const guard = useAvalonPressGuard(props.row);
  return (
    <View
      className={props.className}
      onStartShouldSetResponderCapture={() => !guard.takes(performance.now())}
    >
      {props.children}
    </View>
  );
}
