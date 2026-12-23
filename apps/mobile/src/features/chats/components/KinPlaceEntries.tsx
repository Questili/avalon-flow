import { useNavigation } from "@react-navigation/native";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import type { KinWorkTarget } from "../state/useKinWork";
import { KinListBanner } from "./KinListBanner";

/** The ways to Spaces and Files above the chat list, where there is no bottom bar to hold them. */
export function KinPlaceEntries(target: KinWorkTarget) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const spaces = m(KIN_GUIDE_COPY.allSpaces);
  const spacesLine = gt`Everything your team tracks`;
  const files = gt`Files`;
  const filesLine = m(KIN_FILES.entryLine);
  return (
    <>
      <KinListBanner
        title={spaces}
        summary={spacesLine}
        symbol="square.grid.2x2"
        accessibilityLabel={`${spaces}. ${spacesLine}`}
        accessibilityHint={m(KIN_GUIDE_COPY.allSpacesHint)}
        onPress={() => navigation.navigate("KinAllSpaces", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
      <KinListBanner
        title={files}
        summary={filesLine}
        symbol="folder"
        accessibilityLabel={`${files}. ${filesLine}`}
        accessibilityHint={gt`Opens every file and doc`}
        onPress={() => navigation.navigate("KinFiles", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}
