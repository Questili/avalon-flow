import { createContext, useContext } from "react";

/** Asks the row of card buttons around a button whether the press it just got counts; null outside one. */
export const AvalonPressCounts = createContext<(() => boolean) | null>(null);

/**
 * A button's press, dropped where its row says it came too soon. Android's buttons are native and
 * take the touch from React Native, so the row can't keep it from them as it does on iOS.
 */
export function useAvalonPress(onPress: () => void): () => void {
  const counts = useContext(AvalonPressCounts);
  return counts === null ? onPress : () => void (counts() && onPress());
}
