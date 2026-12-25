import { createContext, use, useEffect, useState, type ReactNode } from "react";

const PageUnderSheet = createContext<(() => () => void) | null>(null);

/**
 * Scroll props for a sheet with a field. On iOS a tap in a sheet with a header arrives twice (the
 * sheet and the screen inside it each attach a touch handler), and while the keyboard is up a
 * "handled" scroll view takes the press on the second one. Dragging still closes the keyboard.
 */
export const AVALON_SHEET_TYPING = {
  keyboardShouldPersistTaps: "always",
  keyboardDismissMode: "on-drag",
  automaticallyAdjustKeyboardInsets: true,
} as const;

/** The same for a sheet rendered inside a scrolling page, whose scroll view would take it too. */
export function useAvalonSheetTyping(open = true) {
  const cover = use(PageUnderSheet);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the page's native scroll view lets go of touches only while a sheet is up
  useEffect(() => (open && cover !== null ? cover() : undefined), [cover, open]);
  return AVALON_SHEET_TYPING;
}

/** Tells a page's scroll view when a sheet with a field is open over it. */
export function AvalonUnderSheet(props: {
  readonly children: (touches: { readonly disableScrollViewPanResponder: boolean }) => ReactNode;
}) {
  const [sheets, setSheets] = useState(0);
  const [cover] = useState(() => () => {
    setSheets((count) => count + 1);
    return () => setSheets((count) => count - 1);
  });
  return (
    <PageUnderSheet value={cover}>
      {props.children({ disableScrollViewPanResponder: sheets > 0 })}
    </PageUnderSheet>
  );
}
