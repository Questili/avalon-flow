import { KIN_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/kin/engine/pageCopy";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import {
  type KinOpenBillBatch,
  kinSpaceWaitDetail,
  type KinSpaceWaitRow,
} from "@t3tools/client-runtime/kin/engine/waits";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";

/** Waiting records from live Spaces and scanned bills to decide on, drawn with the phone's own list components. */
export function EngineWaitsList(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly rows: ReadonlyArray<KinSpaceWaitRow>;
  readonly batches: ReadonlyArray<KinOpenBillBatch>;
  readonly nowMs: number;
  readonly onUnfold: (key: string) => void;
  readonly onOpen: (space: string, recordId: string) => void;
  readonly onOpenBatch: (batchId: string) => void;
}) {
  const m = useMessages();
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
                ? m(KIN_ENGINE_PAGE_COPY.moreIn(row.spaceName))
                : m(KIN_ENGINE_PAGE_COPY.countMoreIn(row.count, row.spaceName))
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
            description={kinSpaceWaitDetail(row.item, now)}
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
          label={KIN_BILLS.batchTitle(batch.addedAt, now)}
          description={KIN_BILLS.toLookAt(batch.bills)}
          onPress={() => props.onOpenBatch(batch.batchId)}
        />
      ))}
    </ListSection>
  );
}
