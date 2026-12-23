import { useNavigation } from "@react-navigation/native";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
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
  const spacesLine = gt`Everything your team tracks`;
  const files = gt`Files`;
  const filesLine = m(AVALON_FILES.entryLine);
  return (
    <>
      <AvalonListBanner
        title={spaces}
        summary={spacesLine}
        symbol="square.grid.2x2"
        accessibilityLabel={`${spaces}. ${spacesLine}`}
        accessibilityHint={m(AVALON_GUIDE_COPY.allSpacesHint)}
        onPress={() => navigation.navigate("AvalonAllSpaces", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
      <AvalonListBanner
        title={files}
        summary={filesLine}
        symbol="folder"
        accessibilityLabel={`${files}. ${filesLine}`}
        accessibilityHint={gt`Opens every file and doc`}
        onPress={() => navigation.navigate("AvalonFiles", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}
