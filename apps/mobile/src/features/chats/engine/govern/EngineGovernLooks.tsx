import { AVALON_LOOK_COPY } from "@t3tools/client-runtime/avalon/engine/prints";
import { useMessages } from "gt-react-native";

import { ListActionRow } from "../../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../../components/ui/ListRowLayout";
import { ListSection } from "../../../../components/ui/ListSection";
import type { AvalonWorkTarget } from "../../state/useAvalonWork";
import { useAvalonSpaceLooks } from "./useAvalonEngineGovern";

/** The company's own look for what this Space prints, and the ways back. Nothing when it has none. */
export function EngineGovernLooks(props: {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly online: boolean;
}) {
  const m = useMessages();
  const { looks, gone, may, busy, problem, undo, remove } = useAvalonSpaceLooks(
    props.target,
    props.space,
  );
  if (looks.length === 0 && gone === null) return null;
  const blocked = busy || !props.online || !may;
  return (
    <>
      {looks.map((one) => (
        <ListSection
          key={one.name}
          title={m(AVALON_LOOK_COPY.title)}
          {...(problem === null ? {} : { footer: problem })}
        >
          <ListRowLayout
            label={one.title}
            {...(one.detail === null ? {} : { description: m(one.detail) })}
          />
          <ListActionRow
            tone="accent"
            icon="arrow.uturn.backward"
            label={m(AVALON_LOOK_COPY.undo)}
            disabled={blocked}
            onPress={() => void undo(one.name)}
          />
          <ListActionRow
            tone="accent"
            icon="doc.text"
            label={m(AVALON_LOOK_COPY.usePlain)}
            disabled={blocked}
            onPress={() => void remove(one.name)}
          />
        </ListSection>
      ))}
      {gone === null ? null : (
        <ListSection
          title={m(AVALON_LOOK_COPY.title)}
          {...(problem === null ? {} : { footer: problem })}
        >
          <ListRowLayout label={gone.title} description={m(AVALON_LOOK_COPY.removed)} />
          <ListActionRow
            tone="accent"
            icon="arrow.uturn.backward"
            label={m(AVALON_LOOK_COPY.bringBack)}
            disabled={blocked}
            onPress={() => void undo(gone.name)}
          />
        </ListSection>
      )}
    </>
  );
}
