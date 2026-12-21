import { useNavigation } from "@react-navigation/native";
import { kinDocRefLabel } from "@t3tools/client-runtime/kin/kinDocs";
import type { EnvironmentId, KinMessageRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";

/** The doc sections, records, or Spaces a message points at; each opens in place. */
export function KinDocRefs(props: {
  readonly refs: ReadonlyArray<KinMessageRef>;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly own: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View
      className={cn("max-w-[85%] flex-row flex-wrap gap-x-1 gap-y-5.5", props.own && "justify-end")}
    >
      {props.refs.map((ref) => {
        const label = kinDocRefLabel(ref);
        const openLabel = gt`Open ${{ label }}`;
        if (ref._tag === "space")
          return (
            <Chip
              key={`space:${ref.space}:${ref.page ?? ""}`}
              size="small"
              icon="square.grid.2x2"
              label={label}
              accessibilityLabel={openLabel}
              onPress={() =>
                navigation.navigate("KinSpace", {
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                  space: ref.space,
                  ...(ref.page === undefined ? {} : { page: ref.page }),
                })
              }
            />
          );
        if (ref._tag === "record")
          return (
            <Chip
              key={`record:${ref.key}`}
              size="small"
              icon="doc.text"
              label={label}
              accessibilityLabel={openLabel}
              onPress={() =>
                navigation.navigate("KinRecordLanding", {
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                  kind: ref.kind,
                  key: ref.key,
                })
              }
            />
          );
        return (
          <Chip
            key={`${ref.key}:${ref.section ?? ""}`}
            size="small"
            icon="doc.text"
            label={label}
            accessibilityLabel={openLabel}
            onPress={() =>
              navigation.navigate("KinDoc", {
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
