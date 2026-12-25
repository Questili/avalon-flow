import type { KeyboardEvents } from "react-native-keyboard-controller";

/**
 * Android can lose the keyboard's hide on backgrounding. Says true once the app is back, when a
 * keyboard still said to be up may be gone, and false once a keyboard reports that it shows.
 */
export function followAvalonDockKeyboard(
  keyboard: Pick<typeof KeyboardEvents, "addListener">,
  onAppActive: (listener: () => void) => () => void,
  setSuspect: (suspect: boolean) => void,
): () => void {
  const reports = (["keyboardWillShow", "keyboardDidShow"] as const).map((name) =>
    keyboard.addListener(name, () => setSuspect(false)),
  );
  const stop = onAppActive(() => setSuspect(true));
  return () => {
    stop();
    for (const report of reports) report.remove();
  };
}
