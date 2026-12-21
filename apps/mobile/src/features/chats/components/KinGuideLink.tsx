import { useNavigation } from "@react-navigation/native";
import {
  KIN_GUIDE_CONTEXT_TOPIC,
  KIN_GUIDE_COPY,
  type KinGuideContext,
} from "@t3tools/client-runtime/kin/kinGuides";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/** Quiet contextual link that opens Guides straight at the matching topic. */
export function KinGuideLink(props: {
  readonly context: KinGuideContext;
  readonly environmentId?: EnvironmentId | null;
  readonly orgId?: KinOrgId | null;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const topic = KIN_GUIDE_CONTEXT_TOPIC[props.context];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m(KIN_GUIDE_COPY.howThisWorks)}
      onPress={() =>
        navigation.navigate("KinGuides", {
          topic,
          ...(props.environmentId ? { environmentId: props.environmentId } : {}),
          ...(props.orgId ? { orgId: props.orgId } : {}),
        })
      }
      className="flex-row items-center gap-1.5 self-start py-1 active:opacity-70"
    >
      <SymbolView name="questionmark.bubble" size={14} tintColorClassName="accent-icon-muted" />
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {m(KIN_GUIDE_COPY.howThisWorks)}
      </Text>
    </Pressable>
  );
}
