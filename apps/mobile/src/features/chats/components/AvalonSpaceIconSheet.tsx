import { AVALON_ENGINE_ICONS, type AvalonEngineIcon } from "@t3tools/contracts";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { engineIcon } from "../engine/engineIcon";
import { AvalonPlainSheet } from "./AvalonPlainSheet";

/** Every icon a Space can have, as a grid to tap, with the one it has now filled in. */
export function AvalonSpaceIconSheet(props: {
  readonly title: string;
  readonly icon: AvalonEngineIcon;
  readonly onPick: (icon: AvalonEngineIcon) => void;
  readonly onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <AvalonPlainSheet title={props.title} onClose={props.onClose}>
      <View className="gap-3 px-4 pt-5">
        <Text textRole="headline" className="px-1 font-t3-semibold text-foreground">
          {props.title}
        </Text>
        <ScrollView
          style={{ maxHeight: 460 }}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <View accessibilityRole="radiogroup" className="flex-row flex-wrap">
            {AVALON_ENGINE_ICONS.map((icon) => (
              <Pressable
                key={icon}
                accessibilityRole="radio"
                accessibilityLabel={icon}
                accessibilityState={{ checked: icon === props.icon }}
                onPress={() => props.onPick(icon)}
                // An exact sixth rounds up on some widths and leaves room for only five.
                className="h-14 w-[16.6%] items-center justify-center active:opacity-60"
              >
                <View
                  className={
                    icon === props.icon
                      ? "size-12 items-center justify-center rounded-full bg-primary"
                      : "size-12 items-center justify-center rounded-full"
                  }
                >
                  <SymbolView
                    name={engineIcon(icon)}
                    size={24}
                    tintColorClassName={
                      icon === props.icon ? "accent-primary-foreground" : "accent-icon"
                    }
                    type="monochrome"
                  />
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </View>
    </AvalonPlainSheet>
  );
}
