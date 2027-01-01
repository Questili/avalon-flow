import { createContext, useContext } from "react";

/**
 * Asks the row of card buttons around a control whether the press it just got counts: the touch now
 * on the row, or a press that began at the time given. Null outside a row.
 */
export const AvalonPressCounts = createContext<((began?: number) => boolean) | null>(null);

/**
 * A control's press, dropped where its row says it came too soon, or that the card changed while the
 * finger was down. Android's buttons are native and take the touch from React Native, so the row
 * can't keep an early one from them as it does elsewhere; they hear it only here.
 */
export function useAvalonPress<Press extends (() => void) | undefined>(
  onPress: Press,
): Press | (() => void) {
  const counts = useContext(AvalonPressCounts);
  return counts === null || onPress === undefined ? onPress : () => void (counts() && onPress());
}
