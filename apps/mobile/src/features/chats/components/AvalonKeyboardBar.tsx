import type { ReactNode } from "react";
import { View } from "react-native";
import { KeyboardStickyView, useKeyboardState } from "react-native-keyboard-controller";

import { GlassSurface } from "../../../components/ui/GlassSurface";

/** What stands on the keyboard while it is up: a number pad has no key that goes on. */
export function AvalonKeyboardBar(props: { readonly children: ReactNode }) {
  const shown = useKeyboardState((state) => state.isVisible);
  if (!shown) return null;
  return (
    <KeyboardStickyView
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}
    >
      <View className="items-end px-4 pb-2" pointerEvents="box-none">
        <GlassSurface>
          <View className="flex-row items-center gap-1 px-1">{props.children}</View>
        </GlassSurface>
      </View>
    </KeyboardStickyView>
  );
}
