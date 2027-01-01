import { useWindowDimensions } from "react-native";

/**
 * Above the default text size an Avalon row grows to more lines rather than cut a name or a date to
 * nothing; at the default size it keeps its line caps.
 */
export function useAvalonTextGrows(): boolean {
  return useWindowDimensions().fontScale > 1;
}

/** A line cap that lifts when the text is set larger than the default. */
export function avalonLines(lines: number, grows: boolean): number | undefined {
  return grows ? undefined : lines;
}

export const avalonWholeWords = (text: string, grows: boolean) =>
  grows ? { numberOfLines: text.trim().split(/\s+/).length, adjustsFontSizeToFit: true } : {};

/**
 * At the largest sizes what sits beside a line (a time, a state, a button) goes on a line of its
 * own: beside large words it leaves them a few letters a line, or is pushed off the screen.
 */
export function useAvalonTextStacks(): boolean {
  return useWindowDimensions().fontScale >= 1.5;
}
