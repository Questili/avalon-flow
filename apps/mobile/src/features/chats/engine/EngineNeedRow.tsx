import type { AvalonEngineNeed } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";

/** A connected app a Space works with: there already, or the way to connect it. */
export function EngineNeedRow(props: {
  readonly need: AvalonEngineNeed;
  readonly onConnect: () => void;
}) {
  const gt = useGT();
  const { need } = props;
  return need.ready ? (
    <ListRowLayout icon="checkmark.circle" label={gt`Connected to ${{ app: need.label }}`} />
  ) : (
    <ListActionRow
      icon="cable.connector"
      tone="accent"
      label={gt`Connect ${{ app: need.label }}`}
      description={gt`What needs it waits until it is connected.`}
      onPress={props.onConnect}
    />
  );
}
