import { expect, it } from "vite-plus/test";

import { avalonAskKeyboard } from "./avalonKeyboardTypes";

it.each([
  { os: "ios", suggestion: null, keyboardType: "numbers-and-punctuation", yearFirst: true },
  // Android opens letters for the type only iOS knows.
  { os: "android", suggestion: null, keyboardType: "numeric", yearFirst: true },
  { os: "android", suggestion: "2026-12-04", keyboardType: "numeric", yearFirst: true },
  // A date in words needs the letters a number keyboard hasn't got.
  { os: "android", suggestion: "4 December", keyboardType: "default", yearFirst: undefined },
])(
  "on $os an ask's date suggested as $suggestion opens $keyboardType",
  ({ os, suggestion, keyboardType, yearFirst }) => {
    const keyboard = avalonAskKeyboard({ format: "date", suggestion }, os);
    expect(keyboard.keyboardType).toBe(keyboardType);
    expect(keyboard.yearFirst).toBe(yearFirst);
  },
);
