import { expect, it } from "vite-plus/test";

import { followAvalonDockKeyboard } from "./avalonDockKeyboard";

it("shows the bar once the app is back without the keyboard's hide, unless a field still holds it", () => {
  const keyboard = new Map<string, () => void>();
  const active = new Set<() => void>();
  // The keyboard was up when the app left, and nothing has said since that it went.
  const isVisible = true;
  let suspect = false;
  let focused = false;
  const hidden = () => isVisible && !suspect;
  const stop = followAvalonDockKeyboard(
    {
      addListener: (name, listener) => {
        keyboard.set(name, listener as () => void);
        return { remove: () => void keyboard.delete(name) };
      },
    },
    (listener) => {
      active.add(listener);
      return () => void active.delete(listener);
    },
    () => focused,
    (next) => {
      suspect = next;
    },
  );
  expect(hidden()).toBe(true);
  for (const listener of active) listener();
  expect(hidden()).toBe(false);
  // Either report counts: Android's inset repair sends only the second.
  for (const name of ["keyboardWillShow", "keyboardDidShow"]) {
    for (const listener of active) listener();
    keyboard.get(name)?.();
    expect(hidden()).toBe(true);
  }
  // Back with the field still focused: its keyboard stays up and says nothing new.
  focused = true;
  for (const listener of active) listener();
  expect(hidden()).toBe(true);
  stop();
  expect([active.size, keyboard.size]).toEqual([0, 0]);
});
