import { KIN_JOINED } from "@t3tools/client-runtime/kin/kinJoin";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { useKinTextGrows } from "./kinTextGrows";

/**
 * "Joined as <name>", to keep or change. Set larger, Change name goes under the notice, so the
 * name keeps the notice's whole width instead of breaking mid-word beside the button.
 */
export function KinJoinedBanner(props: {
  readonly name: string;
  readonly onKeep: () => void;
  readonly onChange: () => void;
}) {
  const large = useKinTextGrows();
  const change = { label: KIN_JOINED.change, onPress: props.onChange };
  return (
    <View className="gap-2 px-4 pb-2 pt-2">
      <Notice
        icon="person.crop.circle"
        message={KIN_JOINED.banner(props.name)}
        dismissLabel={KIN_JOINED.keep}
        onDismiss={props.onKeep}
        {...(large ? {} : { action: change })}
      />
      {large ? (
        <View className="items-start">
          <Button tone="secondary" size="compact" label={change.label} onPress={change.onPress} />
        </View>
      ) : null}
    </View>
  );
}
