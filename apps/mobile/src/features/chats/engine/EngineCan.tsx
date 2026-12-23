import type { AvalonEngineCan, AvalonEngineNeed } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";

/** What a Space can do once live, as the last thing read before the tap. */
export function EngineCan(props: {
  readonly can: AvalonEngineCan;
  readonly onConnect: () => void;
}) {
  const gt = useGT();
  const { can } = props;
  return (
    <>
      <ListSection title={gt`Who sees it`}>
        <ListRowLayout label={can.sees} />
      </ListSection>
      <ListSection title={can.itself.length === 0 ? gt`By itself` : gt`By itself, as you`}>
        {can.itself.length === 0 ? (
          <ListRowLayout label={gt`Nothing.`} />
        ) : (
          can.itself.map((line) => <ListRowLayout key={line} label={line} />)
        )}
      </ListSection>
      <ListSection title={gt`Connects to`}>
        {can.connects.length === 0 ? (
          <ListRowLayout label={gt`Nothing outside the app.`} />
        ) : (
          can.connects.map((need) => (
            <EngineNeedRow key={need.need} need={need} onConnect={props.onConnect} />
          ))
        )}
      </ListSection>
    </>
  );
}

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
