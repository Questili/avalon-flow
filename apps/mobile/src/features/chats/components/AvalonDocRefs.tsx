import { useNavigation } from "@react-navigation/native";
import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { EnvironmentId, AvalonMessageRef } from "@t3tools/contracts";
import { View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";

/** The doc sections a message points at; each opens the doc there. */
export function AvalonDocRefs(props: {
  readonly refs: ReadonlyArray<AvalonMessageRef>;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly own: boolean;
}) {
  const navigation = useNavigation();
  return (
    <View
      className={cn("max-w-[85%] flex-row flex-wrap gap-x-1 gap-y-5.5", props.own && "justify-end")}
    >
      {props.refs.map((ref) => {
        const label = avalonDocRefLabel(ref);
        return (
          <Chip
            key={`${ref.key}:${ref.section ?? ""}`}
            size="small"
            icon="doc.text"
            label={label}
            accessibilityLabel={`Open ${label}`}
            onPress={() =>
              navigation.navigate("AvalonDoc", {
                environmentId: props.environmentId,
                orgId: props.orgId,
                doc: ref.key,
                ...(ref.section === null ? {} : { section: ref.section }),
              })
            }
          />
        );
      })}
    </View>
  );
}
