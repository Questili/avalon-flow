import { useNavigation } from "@react-navigation/native";
import {
  AVALON_GUIDE_CONTEXT_TOPIC,
  AVALON_GUIDE_COPY,
  type AvalonGuideContext,
} from "@t3tools/client-runtime/avalon/avalonGuides";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";

/** Quiet contextual link that opens Guides straight at the matching topic. */
export function AvalonGuideLink(props: {
  readonly context: AvalonGuideContext;
  readonly environmentId?: EnvironmentId | null;
  readonly orgId?: AvalonOrgId | null;
}) {
  const navigation = useNavigation();
  const m = useMessages();
  const topic = AVALON_GUIDE_CONTEXT_TOPIC[props.context];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={m(AVALON_GUIDE_COPY.howThisWorks)}
      onPress={() =>
        navigation.navigate("AvalonGuides", {
          topic,
          ...(props.environmentId ? { environmentId: props.environmentId } : {}),
          ...(props.orgId ? { orgId: props.orgId } : {}),
        })
      }
      className="flex-row items-center gap-1.5 self-start py-1 active:opacity-70"
    >
      <SymbolView name="questionmark.bubble" size={14} tintColorClassName="accent-icon-muted" />
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {m(AVALON_GUIDE_COPY.howThisWorks)}
      </Text>
    </Pressable>
  );
}
