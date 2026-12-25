import { useState, type ComponentProps } from "react";
import {
  Platform,
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import { AvalonKeyboardRoom } from "./AvalonKeyboardRoom";
import { AvalonUnderSheet } from "./AvalonSheetTyping";
import { useAvalonTab } from "./AvalonTab";

/**
 * The room a page adds under its last row for Android's gesture bar, which draws over the page
 * edge to edge. iOS insets a scroll view itself, and a tab's dock takes that room, so both get 0.
 */
export function useAvalonBottomInset(): number {
  const inset = useUnadjustedBottomInset();
  return useAvalonTab() === null ? inset : 0;
}

/**
 * Each time the keyboard moves, React Native scrolls to where the page already is, but no higher
 * than 0. A page at its top rests at less than that, below the header, so it jumped up under it.
 * Once scrolled the limit is wanted: it closes the gap the keyboard leaves at the page's end.
 */
function useKeepsTop(onScroll: ComponentProps<typeof ScreenScrollView>["onScroll"]) {
  const [atTop, setAtTop] = useState(true);
  return {
    scrollToOverflowEnabled: atTop,
    scrollEventThrottle: 16,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      setAtTop(event.nativeEvent.contentOffset.y <= 0);
      onScroll?.(event);
    },
  };
}

/**
 * Every Avalon page's scroll view: its own bottom padding, plus Android's gesture bar.
 * A page with fields says so with `automaticallyAdjustKeyboardInsets`, on both platforms.
 * `underFooter` is for a page whose pinned footer already clears that bar.
 */
export function AvalonScrollView(
  props: ComponentProps<typeof ScreenScrollView> & { readonly underFooter?: boolean },
) {
  const { underFooter, ...rest } = props;
  const inset = useAvalonBottomInset();
  const style = StyleSheet.flatten(rest.contentContainerStyle) ?? {};
  const own = style.paddingBottom ?? style.paddingVertical ?? style.padding ?? 0;
  const page =
    underFooter === true || inset === 0
      ? rest
      : {
          ...rest,
          contentContainerStyle: {
            ...style,
            paddingBottom: (typeof own === "number" ? own : 0) + inset,
          },
        };
  const typing = rest.automaticallyAdjustKeyboardInsets === true;
  const keepsTop = useKeepsTop(rest.onScroll);
  const underHeader =
    typing && Platform.OS === "ios" && rest.contentInsetAdjustmentBehavior === "automatic";
  const scroll = (
    <AvalonUnderSheet>
      {(touches) => <ScreenScrollView {...page} {...touches} {...(underHeader ? keepsTop : {})} />}
    </AvalonUnderSheet>
  );
  return typing ? <AvalonKeyboardRoom>{scroll}</AvalonKeyboardRoom> : scroll;
}
