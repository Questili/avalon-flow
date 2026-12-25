import { useNavigation } from "@react-navigation/native";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_HOME } from "@t3tools/client-runtime/avalon/avalonHome";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { AvalonListBanner } from "./AvalonListBanner";

/** The ways to Home, Spaces and Files above the chat list, where there is no bottom bar to hold them. */
export function AvalonPlaceEntries({
  waiting,
  ...target
}: AvalonWorkTarget & {
  /** How many things need this person. */
  readonly waiting: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const spaces = m(AVALON_GUIDE_COPY.allSpaces);
  const files = gt`Files`;
  const home = m(AVALON_HOME.title);
  const needs = waiting === 0 ? null : gt`${{ count: waiting }} waiting on you`;
  return (
    <>
      <AvalonListBanner
        title={home}
        {...(needs === null ? {} : { summary: needs })}
        symbol="house"
        accessibilityLabel={needs === null ? home : `${home}, ${needs}`}
        onPress={() => navigation.navigate("AvalonWaiting", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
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
