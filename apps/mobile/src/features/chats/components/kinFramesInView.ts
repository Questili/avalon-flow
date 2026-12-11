import type { ViewAmountToken } from "@legendapp/list/react-native";

type FramesToken = Pick<ViewAmountToken, "scrollSize" | "size" | "sizeVisible">;

/**
 * Whether a row's frames keep their WebView. Offscreen, LegendList reports `sizeVisible` as minus
 * the row's distance from the viewport, and -1 with no size before the row is placed. Frames load a
 * screen ahead and unload only past two, so a fling neither tears them down nor leaves them blank
 * when a skipped token never reports the row back on screen.
 */
export function kinFramesStayMounted(mounted: boolean, token: FramesToken): boolean {
  if (token.scrollSize <= 0 || (token.size === 0 && token.sizeVisible < 0)) return mounted;
  if (token.sizeVisible > -token.scrollSize) return true;
  if (token.sizeVisible < -2 * token.scrollSize) return false;
  return mounted;
}
