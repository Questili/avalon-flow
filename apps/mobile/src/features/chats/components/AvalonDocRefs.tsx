import { useNavigation } from "@react-navigation/native";
import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import { cn } from "../../../lib/cn";
import { resolveAvalonDocRefChip, type AvalonDocRefDestination } from "./avalonDocRefsState";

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
  const open = (destination: AvalonDocRefDestination) => {
    switch (destination.screen) {
      case "AvalonFiles":
        navigation.navigate("AvalonFiles", destination.params);
        break;
      case "AvalonEngine":
        navigation.navigate("AvalonEngine", destination.params);
        break;
      case "AvalonDoc":
        navigation.navigate("AvalonDoc", destination.params);
        break;
      case "AvalonEngineRecord":
        navigation.navigate("AvalonEngineRecord", destination.params);
        break;
      case "AvalonRecordLanding":
        navigation.navigate("AvalonRecordLanding", destination.params);
        break;
    }
  };
  return (
    <View
      className={cn("max-w-[85%] flex-row flex-wrap gap-x-1 gap-y-5.5", props.own && "justify-end")}
    >
      {props.refs.map((ref) => {
        const chip = resolveAvalonDocRefChip(ref, at, m);
        if (!chip.interactive) {
          const unavailableLabel =
            chip.reason === "privateDoc"
              ? gt`Private document (unavailable)`
              : chip.reason === "privateSpace"
                ? gt`Private Space (unavailable)`
                : chip.reason === "privateRecord"
                  ? gt`Private record (unavailable)`
                  : gt`${{ label: chip.label }} (unavailable)`;
          return <Chip key={chip.key} size="small" icon={chip.icon} label={unavailableLabel} />;
        }
        return (
          <Chip
            key={chip.key}
            size="small"
            icon={chip.icon}
            label={chip.label}
            accessibilityLabel={gt`Open ${{ label: chip.label }}`}
            onPress={() => open(chip.destination)}
          />
        );
      })}
    </View>
  );
}
