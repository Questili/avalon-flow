import { StackActions, useNavigation } from "@react-navigation/native";
import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import type { AvalonEngineCard } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { Notice } from "../../../components/ui/Notice";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** Offered once, where an update that can read mail just went live: which sender it reads. */
export function EngineMailNext(props: {
  readonly target: AvalonWorkTarget;
  readonly space: Pick<AvalonEngineCard, "space" | "name">;
  readonly onDone: () => void;
}) {
  const { space, name } = props.space;
  const navigation = useNavigation();
  const m = useMessages();
  return (
    <Notice
      icon="envelope"
      message={m(AVALON_ENGINE_CHANGE_COPY.mailNext(name))}
      action={{
        label: m(AVALON_ENGINE_CHANGE_COPY.mailNextAct),
        onPress: () => {
          props.onDone();
          navigation.dispatch(
            StackActions.push("AvalonEngineManage", { ...props.target, space, name, part: "mail" }),
          );
        },
      }}
      onDismiss={props.onDone}
    />
  );
}
