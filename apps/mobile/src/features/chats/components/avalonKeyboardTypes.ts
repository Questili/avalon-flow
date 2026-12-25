import type { AvalonAskInputView } from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import type { KeyboardTypeOptions } from "react-native";

/** Android shows letters for the type only iOS knows; its own number keyboard has a minus and a comma. */
export const avalonNumbersKeyboard = (os: string): KeyboardTypeOptions =>
  os === "android" ? "numeric" : "numbers-and-punctuation";

type AskValue = Extract<AvalonAskInputView, { kind: "value" }>;

interface AskKeyboard {
  readonly keyboardType: KeyboardTypeOptions;
  /** An address, which starts with no capital. */
  readonly address?: true;
  /** A date typed year first, which the field says under it. */
  readonly yearFirst?: true;
}

const KEYBOARD: Record<Exclude<AskValue["format"], "date">, AskKeyboard> = {
  text: { keyboardType: "default" },
  amount: { keyboardType: "decimal-pad" },
  number: { keyboardType: "number-pad" },
  email: { keyboardType: "email-address", address: true },
};

/** The native keyboard for an ask's value, by its format and the phone's system. */
export function avalonAskKeyboard(
  input: Pick<AskValue, "format" | "suggestion">,
  os: string,
): AskKeyboard {
  if (input.format !== "date") return KEYBOARD[input.format];
  // A date the host suggests in words ("4 December") needs the letters.
  return input.suggestion === null || /^\d{4}-\d{2}-\d{2}$/.test(input.suggestion)
    ? { keyboardType: avalonNumbersKeyboard(os), yearFirst: true }
    : KEYBOARD.text;
}
