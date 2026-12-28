import { useNavigation } from "@react-navigation/native";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonListBanner } from "./AvalonListBanner";

/** The ways to Spaces and Files above the chat list, where there is no bottom bar to hold them. */
export function AvalonPlaceEntries(target: AvalonWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const spaces = m(AVALON_GUIDE_COPY.allSpaces);
  const files = gt`Files`;
  return (
    <>
      <AvalonListBanner
        title={spaces}
        symbol="square.grid.2x2"
        accessibilityLabel={spaces}
        accessibilityHint={m(AVALON_GUIDE_COPY.allSpacesHint)}
        onPress={() => navigation.navigate("AvalonAllSpaces", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
      <AvalonListBanner
        title={files}
        symbol="folder"
        accessibilityLabel={files}
        accessibilityHint={gt`Opens every file and doc`}
        onPress={() => navigation.navigate("AvalonFiles", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}
