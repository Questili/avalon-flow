/**
 * Scroll props for a sheet with a field. On iOS a tap in a sheet with a header arrives twice (the
 * sheet and the screen inside it each attach a touch handler), and with "handled" the second one
 * takes the press from the button and only closes the keyboard. Dragging still closes it.
 */
export const AVALON_SHEET_TYPING = {
  keyboardShouldPersistTaps: "always",
  keyboardDismissMode: "on-drag",
  automaticallyAdjustKeyboardInsets: true,
} as const;
