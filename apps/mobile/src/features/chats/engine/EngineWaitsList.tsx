import { kinSpaceWaitDetail } from "@t3tools/client-runtime/kin/engine/waits";
import type { EnvironmentId, KinEngineWaitItem, KinOrgId } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { KinStatusChip } from "../components/KinStatusChip";

/** Waiting records from live Spaces, drawn with the phone's own list components. */
export function EngineWaitsList(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly items: ReadonlyArray<KinEngineWaitItem>;
  readonly nowMs: number;
  readonly onOpen: (space: string, recordId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  if (props.items.length === 0) return null;
  return (
    <ListSection>
      {props.items.map((item) => (
        <ListRow
          key={`${item.recordId}:${item.wait}`}
          leading={
            <SymbolView
              name={item.late ? "exclamationmark.circle" : "clock"}
              size={20}
              tintColorClassName={item.late ? "accent-warning-foreground" : "accent-icon-muted"}
              type="monochrome"
            />
          }
          label={item.title}
          description={kinSpaceWaitDetail(item, { now: props.nowMs, locale, m })}
          {...(item.late
            ? {
                meta: (
                  <View className="flex-row pt-0.5">
                    <KinStatusChip tone="warning" label={gt`Late`} />
                  </View>
                ),
              }
            : {})}
          onPress={() => props.onOpen(item.space, item.recordId)}
        />
      ))}
    </ListSection>
  );
}
