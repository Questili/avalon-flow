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

/** At the largest sizes a time goes above its line, where it keeps a whole line of its own. */
export function useAvalonTimeStacks(): boolean {
  return useWindowDimensions().fontScale >= 1.5;
}
