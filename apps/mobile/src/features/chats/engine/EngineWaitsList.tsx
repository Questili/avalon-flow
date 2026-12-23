import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import {
  type AvalonOpenBillBatch,
  avalonSpaceWaitDetail,
  type AvalonSpaceWaitRow,
} from "@t3tools/client-runtime/avalon/engine/waits";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";

/** Waiting records from live Spaces and scanned bills to decide on, drawn with the phone's own list components. */
export function EngineWaitsList(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly rows: ReadonlyArray<AvalonSpaceWaitRow>;
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
  readonly nowMs: number;
  readonly onUnfold: (key: string) => void;
  readonly onOpen: (space: string, recordId: string) => void;
  readonly onOpenBatch: (batchId: string) => void;
}) {
  const gt = useGT();
  if (props.rows.length === 0 && props.batches.length === 0) return null;
  const now = new Date(props.nowMs);
  return (
    <ListSection>
      {props.rows.map((row) =>
        row._tag === "rest" ? (
          <ListRow
            key={row.key}
            leading={
              <SymbolView
                name="chevron.down"
                size={20}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            }
            label={
              row.count === null
                ? gt`Show more in ${{ space: row.spaceName }}`
                : gt`Show ${{ count: row.count }} more in ${{ space: row.spaceName }}`
            }
            onPress={() => props.onUnfold(row.key)}
          />
        ) : (
          <ListRow
            key={row.key}
            leading={
              <SymbolView
                name={row.item.late ? "exclamationmark.circle" : "clock"}
                size={20}
                tintColorClassName={
                  row.item.late ? "accent-danger-foreground" : "accent-icon-muted"
                }
                type="monochrome"
              />
            }
            label={row.item.title}
            description={avalonSpaceWaitDetail(row.item, now)}
            onPress={() => props.onOpen(row.item.space, row.item.recordId)}
          />
        ),
      )}
      {props.batches.map((batch) => (
        <ListRow
          key={batch.batchId}
          leading={
            <SymbolView
              name="doc.text"
              size={20}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
          label={AVALON_BILLS.batchTitle(batch.addedAt, now)}
          description={AVALON_BILLS.toLookAt(batch.bills)}
          onPress={() => props.onOpenBatch(batch.batchId)}
        />
      ))}
    </ListSection>
  );
}
