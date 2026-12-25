import type { KeyboardEvents } from "react-native-keyboard-controller";

/**
 * Android can lose the keyboard's hide on backgrounding. Says true once the app is back with no
 * field focused, as a keyboard still said to be up is then gone, and false once one reports that it
 * shows. A focused field may still hold its keyboard, which then reports nothing new.
 */
export function followAvalonDockKeyboard(
  keyboard: Pick<typeof KeyboardEvents, "addListener">,
  onAppActive: (listener: () => void) => () => void,
  isInputFocused: () => boolean,
  setSuspect: (suspect: boolean) => void,
): () => void {
  const reports = (["keyboardWillShow", "keyboardDidShow"] as const).map((name) =>
    keyboard.addListener(name, () => setSuspect(false)),
  );
  const stop = onAppActive(() => setSuspect(!isInputFocused()));
  return () => {
    stop();
    for (const report of reports) report.remove();
  };
}
