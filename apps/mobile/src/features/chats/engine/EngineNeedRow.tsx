import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import type { KinEngineNeed } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";

/** A connected app a Space works with: there already, or the way to connect it. */
export function EngineNeedRow(props: {
  readonly need: KinEngineNeed;
  readonly onConnect: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { need } = props;
  return need.ready ? (
    <ListRowLayout icon="checkmark.circle" label={gt`Connected to ${{ app: need.label }}`} />
  ) : (
    <ListActionRow
      icon="cable.connector"
      tone="accent"
      label={gt`Connect ${{ app: need.label }}`}
      description={m(KIN_ENGINE_PAGE_COPY.needsWait)}
      onPress={props.onConnect}
    />
  );
}
