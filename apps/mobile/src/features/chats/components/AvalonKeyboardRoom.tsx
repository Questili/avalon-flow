import type { ReactNode } from "react";

/** iOS makes room for the keyboard with the scroll view's own `automaticallyAdjustKeyboardInsets`. */
export function AvalonKeyboardRoom(props: { readonly children: ReactNode }) {
  return props.children;
}
