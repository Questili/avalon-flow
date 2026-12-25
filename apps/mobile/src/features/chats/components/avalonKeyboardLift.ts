import type { ComponentRef } from "react";
import { Dimensions, type View } from "react-native";

import type { AvalonScrollView } from "./AvalonScrollView";

/**
 * Scrolls `scroll` so `node` sits above the keyboard and `below` points more. React Native's lift
 * reads the field as if the scroll view began at the screen's top; a sheet's views measure from
 * the sheet, which ends at the screen's bottom, so its offset on screen is added.
 */
export function avalonLiftAboveKeyboard(
  scroll: ComponentRef<typeof AvalonScrollView> | null,
  node: ComponentRef<typeof View>,
  below: number,
  sheet: boolean,
) {
  scroll?.measureInWindow((_x, top, _width, height) =>
    scroll.scrollResponderScrollNativeHandleToKeyboard(
      node,
      below + 8 + (sheet ? Dimensions.get("screen").height - top - height : top),
      true,
    ),
  );
}
