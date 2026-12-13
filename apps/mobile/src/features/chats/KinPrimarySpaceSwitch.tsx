import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { kinPrimarySpace } from "@t3tools/client-runtime/kin/kinNavigation";
import { KIN_SPACE_COPY } from "@t3tools/client-runtime/kin/kinSpace";
import { useMessages } from "gt-react-native";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { useKinTab } from "./components/KinTab";
import { kinBarAtom } from "./state/useKinBar";
import type { KinWorkTarget } from "./state/useKinWork";

export function KinPrimarySpaceSwitch(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly full?: boolean;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const tab = useKinTab();
  const { environmentId, orgId } = props.target;
  const { choices } = useAtomValue(kinBarAtom({ environmentId, orgId }));
  const space = kinPrimarySpace(props.space);
  if (!space || !choices.some((choice) => choice.id === space && (props.full || choice.layout)))
    return null;
  // A tab stays mounted underneath. On a pushed page swap views without growing the stack.
  const open = tab ? StackActions.push : StackActions.replace;
  return (
    <ListActionRow
      tone="accent"
      icon={props.full ? "list.bullet" : "square.grid.2x2"}
      label={m(props.full ? KIN_SPACE_COPY.fullView : KIN_SPACE_COPY.spaceLayout)}
      onPress={() =>
        navigation.dispatch(
          props.full
            ? open("KinWork", { environmentId, orgId, show: space })
            : open("KinSpace", { environmentId, orgId, space }),
        )
      }
    />
  );
}
