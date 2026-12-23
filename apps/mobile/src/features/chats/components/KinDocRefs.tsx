import { useNavigation } from "@react-navigation/native";
import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { kinDocRefLabel } from "@t3tools/client-runtime/kin/kinDocs";
import type { EnvironmentId, KinMessageRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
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
  const m = useMessages();
  const navigation = useNavigation();
  const at = { environmentId: props.environmentId, orgId: props.orgId };
  const open = (ref: KinMessageRef) => {
    if (ref._tag === "space") {
      // Files is a screen of its own, not a Space.
      if (ref.space === "files") navigation.navigate("KinFiles", at);
      // A Space's page opens only with one of its records, which a reference never names.
      else navigation.navigate("KinSpace", { ...at, space: ref.space });
    } else if (ref._tag === "doc")
      navigation.navigate("KinDoc", {
        ...at,
        doc: ref.key,
        ...(ref.section === null ? {} : { section: ref.section }),
      });
    else if (ref.space !== undefined)
      navigation.navigate("KinEngineRecord", { ...at, space: ref.space, record: ref.key });
    // One this reader may no longer open says only that it is private.
    else if (ref.kind === "record") return;
    else if (ref.kind === "doc") navigation.navigate("KinDoc", { ...at, doc: ref.key });
    else if (kinIsDealKey(ref.key)) navigation.navigate("KinDeal", { ...at, deal: ref.key });
    else navigation.navigate("KinRecordLanding", { ...at, kind: ref.kind, key: ref.key });
  };
  return (
    <View
      className={cn("max-w-[85%] flex-row flex-wrap gap-x-1 gap-y-5.5", props.own && "justify-end")}
    >
      {props.refs.map((ref) => {
        const label = kinDocRefLabel(ref, m);
        return (
          <Chip
            key={
              ref._tag === "space"
                ? `space:${ref.space}:${ref.page ?? ""}`
                : ref._tag === "record"
                  ? `record:${ref.key}`
                  : `${ref.key}:${ref.section ?? ""}`
            }
            size="small"
            icon={ref._tag === "space" ? "square.grid.2x2" : "doc.text"}
            label={label}
            accessibilityLabel={gt`Open ${{ label }}`}
            onPress={() => open(ref)}
          />
        );
      })}
    </View>
  );
}
