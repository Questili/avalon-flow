import { useNavigation } from "@react-navigation/native";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { KIN_HOME } from "@t3tools/client-runtime/kin/kinHome";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import type { KinWorkTarget } from "../state/useKinWork";
import { KinListBanner } from "./KinListBanner";

/** The ways to Home, Spaces and Files above the chat list, where there is no bottom bar to hold them. */
export function KinPlaceEntries({
  waiting,
  ...target
}: KinWorkTarget & {
  /** How many things need this person. */
  readonly waiting: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const spaces = m(KIN_GUIDE_COPY.allSpaces);
  const files = gt`Files`;
  const home = m(KIN_HOME.title);
  const needs = waiting === 0 ? null : gt`${{ count: waiting }} waiting on you`;
  return (
    <>
      <KinListBanner
        title={home}
        {...(needs === null ? {} : { summary: needs })}
        symbol="house"
        accessibilityLabel={needs === null ? home : `${home}, ${needs}`}
        onPress={() => navigation.navigate("KinWaiting")}
      />
      <View className="ml-5 h-px bg-border-subtle" />
      <KinListBanner
        title={spaces}
        symbol="square.grid.2x2"
        accessibilityLabel={spaces}
        accessibilityHint={m(KIN_GUIDE_COPY.allSpacesHint)}
        onPress={() => navigation.navigate("KinAllSpaces", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
      <KinListBanner
        title={files}
        symbol="folder"
        accessibilityLabel={files}
        accessibilityHint={gt`Opens every file and doc`}
        onPress={() => navigation.navigate("KinFiles", target)}
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}
