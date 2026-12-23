import type { ReactNode } from "react";

/** iOS makes room for the keyboard with the scroll view's own `automaticallyAdjustKeyboardInsets`. */
export function KinKeyboardRoom(props: { readonly children: ReactNode }) {
  return props.children;
}
