import { useNavigation } from "@react-navigation/native";
import { avalonIsDealKey } from "@t3tools/client-runtime/avalon/avalonDeals";
import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import type { EnvironmentId, AvalonMessageRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";

/** The doc sections, records, or Spaces a message points at; each opens in place. */
export function AvalonDocRefs(props: {
  readonly refs: ReadonlyArray<AvalonMessageRef>;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly own: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const at = { environmentId: props.environmentId, orgId: props.orgId };
  const open = (ref: AvalonMessageRef) => {
    if (ref._tag === "space") {
      // Files is a screen of its own, not a Space.
      if (ref.space === "files") navigation.navigate("AvalonFiles", at);
      // A Space's page opens only with one of its records, which a reference never names.
      else navigation.navigate("AvalonSpace", { ...at, space: ref.space });
    } else if (ref._tag === "doc")
      navigation.navigate("AvalonDoc", {
        ...at,
        doc: ref.key,
        ...(ref.section === null ? {} : { section: ref.section }),
      });
    else if (ref.space !== undefined)
      navigation.navigate("AvalonEngineRecord", { ...at, space: ref.space, record: ref.key });
    // One this reader may no longer open says only that it is private.
    else if (ref.kind === "record") return;
    else if (ref.kind === "doc") navigation.navigate("AvalonDoc", { ...at, doc: ref.key });
    else if (avalonIsDealKey(ref.key)) navigation.navigate("AvalonDeal", { ...at, deal: ref.key });
    else navigation.navigate("AvalonRecordLanding", { ...at, kind: ref.kind, key: ref.key });
  };
  return (
    <View
      className={cn("max-w-[85%] flex-row flex-wrap gap-x-1 gap-y-5.5", props.own && "justify-end")}
    >
      {props.refs.map((ref) => {
        const label = avalonDocRefLabel(ref, m);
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
