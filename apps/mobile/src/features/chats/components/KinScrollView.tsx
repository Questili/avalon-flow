import { type ComponentProps } from "react";
import { StyleSheet } from "react-native";

import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import { useKinTab } from "./KinTab";

/**
 * The room a page adds under its last row for Android's gesture bar, which draws over the page
 * edge to edge. iOS insets a scroll view itself, and a tab's dock takes that room, so both get 0.
 */
export function useKinBottomInset(): number {
  const inset = useUnadjustedBottomInset();
  return useKinTab() === null ? inset : 0;
}

/**
 * Every Kin page's scroll view: its own bottom padding, plus Android's gesture bar.
 * `underFooter` is for a page whose pinned footer already clears that bar.
 */
export function KinScrollView(
  props: ComponentProps<typeof ScreenScrollView> & { readonly underFooter?: boolean },
) {
  const { underFooter, ...rest } = props;
  const inset = useKinBottomInset();
  if (underFooter === true || inset === 0) return <ScreenScrollView {...rest} />;
  const style = StyleSheet.flatten(rest.contentContainerStyle) ?? {};
  const own = style.paddingBottom ?? style.paddingVertical ?? style.padding ?? 0;
  return (
    <ScreenScrollView
      {...rest}
      contentContainerStyle={{
        ...style,
        paddingBottom: (typeof own === "number" ? own : 0) + inset,
      }}
    />
  );
}
