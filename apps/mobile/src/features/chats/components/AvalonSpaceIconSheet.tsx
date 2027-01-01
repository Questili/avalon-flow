import { AVALON_ENGINE_ICONS, type AvalonEngineIcon } from "@t3tools/contracts/avalonEngineIcon";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";
import { engineIcon } from "../engine/engineIcon";
import { AvalonPlainSheet } from "./AvalonPlainSheet";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";

function spaceIconLabel(gt: ReturnType<typeof useGT>, icon: AvalonEngineIcon): string {
  switch (icon) {
    case "people":
      return gt`People`;
    case "person":
      return gt`Person`;
    case "briefcase":
      return gt`Briefcase`;
    case "building":
      return gt`Building`;
    case "home":
      return gt`Home`;
    case "shop":
      return gt`Shop`;
    case "money":
      return gt`Money`;
    case "bank":
      return gt`Bank`;
    case "document":
      return gt`Document`;
    case "cart":
      return gt`Cart`;
    case "chart":
      return gt`Chart`;
    case "target":
      return gt`Target`;
    case "flag":
      return gt`Flag`;
    case "tasks":
      return gt`Tasks`;
    case "board":
      return gt`Board`;
    case "calendar":
      return gt`Calendar`;
    case "book":
      return gt`Book`;
    case "mail":
      return gt`Mail`;
    case "phone":
      return gt`Phone`;
    case "box":
      return gt`Box`;
    case "truck":
      return gt`Truck`;
    case "car":
      return gt`Car`;
    case "plane":
      return gt`Plane`;
    case "map":
      return gt`Map`;
    case "globe":
      return gt`Globe`;
    case "tools":
      return gt`Tools`;
    case "leaf":
      return gt`Leaf`;
    case "food":
      return gt`Food`;
    case "heart":
      return gt`Heart`;
    case "medical":
      return gt`Medical`;
    case "school":
      return gt`School`;
    case "camera":
      return gt`Camera`;
    case "music":
      return gt`Music`;
    case "scissors":
      return gt`Scissors`;
    case "key":
      return gt`Key`;
    case "star":
      return gt`Star`;
    case "gift":
      return gt`Gift`;
    case "ticket":
      return gt`Ticket`;
    case "laptop":
      return gt`Laptop`;
    case "paw":
      return gt`Paw`;
    case "bed":
      return gt`Bed`;
    case "gym":
      return gt`Gym`;
    case "idea":
      return gt`Idea`;
    case "squares":
      return gt`Grid`;
  }
}

/** Every icon a Space can have, as a grid to tap, with the one it has now filled in. */
export function AvalonSpaceIconSheet(props: {
  readonly title: string;
  readonly icon: AvalonEngineIcon;
  readonly onPick: (icon: AvalonEngineIcon) => void;
  readonly onClose: () => void;
}) {
  const grows = useAvalonTextGrows();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const maxHeight = Math.min(460, Math.max(200, Math.floor(height * 0.55)));
  return (
    <AvalonPlainSheet title={props.title} onClose={props.onClose}>
      <View className="gap-3 px-4 pt-4">
        <View className="flex-row items-center justify-between gap-2 pl-1">
          <Text
            textRole="headline"
            numberOfLines={avalonLines(1, grows)}
            className="min-w-0 flex-1 font-t3-semibold text-foreground"
          >
            {props.title}
          </Text>
          <IconButton icon="xmark" accessibilityLabel={gt`Close`} onPress={props.onClose} />
        </View>
        <ScrollView
          style={{ maxHeight }}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <View accessibilityRole="radiogroup" className="flex-row flex-wrap">
            {AVALON_ENGINE_ICONS.map((icon) => (
              <Pressable
                key={icon}
                accessibilityRole="radio"
                accessibilityLabel={spaceIconLabel(gt, icon)}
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
