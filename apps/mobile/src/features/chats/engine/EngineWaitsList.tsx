import { avalonSpaceWaitDetail } from "@t3tools/client-runtime/avalon/engine/waits";
import type { EnvironmentId, AvalonEngineWaitItem, AvalonOrgId } from "@t3tools/contracts";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";

/** Waiting records from live Spaces, drawn with the phone's own list components. */
export function EngineWaitsList(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly items: ReadonlyArray<AvalonEngineWaitItem>;
  readonly nowMs: number;
  readonly onOpen: (space: string, recordId: string) => void;
}) {
  if (props.items.length === 0) return null;
  const now = new Date(props.nowMs);
  return (
    <ListSection>
      {props.items.map((item) => (
        <ListRow
          key={`${item.recordId}:${item.wait}`}
          leading={
            <SymbolView
              name={item.late ? "exclamationmark.circle" : "clock"}
              size={20}
              tintColorClassName={item.late ? "accent-danger-foreground" : "accent-icon-muted"}
              type="monochrome"
            />
          }
          label={item.title}
          description={avalonSpaceWaitDetail(item, now)}
          onPress={() => props.onOpen(item.space, item.recordId)}
        />
      ))}
    </ListSection>
  );
}
