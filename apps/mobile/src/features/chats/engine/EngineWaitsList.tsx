import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  type AvalonOpenBillBatch,
  avalonSpaceWaitDetail,
  avalonSpaceWaitName,
  avalonSpaceWaitParts,
  type AvalonSpaceWaitRow,
} from "@t3tools/client-runtime/avalon/engine/waits";
import { avalonRowCurrency } from "@t3tools/client-runtime/avalon/engine/forms";
import {
  type AvalonWaitPressed,
  makeAvalonWaitCalls,
  useAvalonWaitSteps,
} from "@t3tools/client-runtime/avalon/engine/waitSteps";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineWaitItem } from "@t3tools/contracts/avalonEngineWaits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLocale, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { AvalonNoticeMark } from "../components/AvalonNoticeMark";
import { avalonHaptics } from "../avalonHaptics";
import { avalonHookApp } from "../state/avalonHookApp";
import { engineLocale, engineWholeNumbers } from "./enginePage";
import { sayAvalonEngineDone, useAvalonEngineAct } from "./useAvalonEngine";

const useAvalonWaitCalls = makeAvalonWaitCalls(avalonHookApp, { useAvalonEngineAct });
export type EngineWaitForm = Extract<AvalonWaitPressed, { readonly _tag: "form" }> & {
  readonly currency: string | undefined;
};

/** Waiting records from live Spaces and scanned bills to decide on, drawn with the phone's own list components. */
export function EngineWaitsList(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly rows: ReadonlyArray<AvalonSpaceWaitRow>;
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
  readonly nowMs: number;
  /** The company's, which says what day it is. */
  readonly zone: string | undefined;
  readonly onUnfold: (key: string) => void;
  readonly onOpen: (space: string, recordId: string) => void;
  /** The form that answers a wait, begun with what the record says. */
  readonly onForm: (opened: EngineWaitForm) => void;
  readonly onOpenBatch: (batchId: string) => void;
}) {
  const m = useMessages();
  const locale = engineLocale(useLocale());
  const { environmentId, orgId } = props;
  const target = { environmentId, orgId };
  const { rows, stepOf } = useAvalonWaitSteps(target, props.rows, useAvalonWaitCalls(target));
  const refuse = (why: string) => {
    avalonHaptics.warning();
    sayAvalonEngineDone(target, why, null);
  };
  const press = async (
    item: AvalonEngineWaitItem,
    run: () => Promise<AvalonWaitPressed | null>,
  ) => {
    const came = await run();
    if (came === null) return;
    if (came._tag === "open") return props.onOpen(item.space, item.recordId);
    if (came._tag === "form")
      return props.onForm({ ...came, currency: avalonRowCurrency(came.about) });
    if (came._tag === "failed") return refuse(came.say);
    const back = async () => {
      const left = await came.undo(m);
      if (typeof left !== "string") return left?.detail ?? null;
      avalonHaptics.warning();
      return left;
    };
    avalonHaptics.success();
    sayAvalonEngineDone(target, came, back);
  };
  if (rows.length === 0 && props.batches.length === 0) return null;
  const now = new Date(props.nowMs);
  const look = { now: props.nowMs, zone: props.zone, locale, m };
  return (
    <ListSection>
      {rows.map((row) =>
        row._tag === "alike" ? (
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
            label={row.title}
            description={row.detail}
            onPress={() => props.onUnfold(row.key)}
          />
        ) : row._tag === "rest" ? (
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
                ? m(AVALON_ENGINE_PAGE_COPY.moreIn(row.spaceName))
                : m(AVALON_ENGINE_PAGE_COPY.countMoreIn(row.count, row.spaceName))
            }
            onPress={() => props.onUnfold(row.key)}
          />
        ) : (
          <WaitRow
            key={row.key}
            step={stepOf(row.item)}
            title={row.item.title}
            onStep={(run) => void press(row.item, run)}
          >
            <ListRow
              leading={
                <AvalonNoticeMark
                  kind="reminder"
                  late={avalonSpaceWaitParts(row.item, look).late !== null}
                />
              }
              label={avalonSpaceWaitName(row.item).title}
              description={engineWholeNumbers(avalonSpaceWaitDetail(row.item, look))}
              spokenDescription={avalonSpaceWaitDetail(row.item, look)}
              {...(row.item.amount === undefined
                ? {}
                : { detail: avalonMoneyText(row.item.amount) })}
              onPress={() => props.onOpen(row.item.space, row.item.recordId)}
            />
          </WaitRow>
        ),
      )}
      {props.batches.map((batch) => (
        <ListRow
          key={batch.batchId}
          leading={<AvalonNoticeMark kind="bill" />}
          label={AVALON_BILLS.batchTitle(batch.addedAt, now)}
          description={AVALON_BILLS.toLookAt(batch.bills)}
          onPress={() => props.onOpenBatch(batch.batchId)}
        />
      ))}
    </ListSection>
  );
}

/** A waiting record's row, with what can be done about it from here under its words. */
function WaitRow(props: {
  readonly step: ReturnType<ReturnType<typeof useAvalonWaitSteps>["stepOf"]>;
  readonly title: string;
  readonly onStep: (run: () => Promise<AvalonWaitPressed | null>) => void;
  readonly children: ReactNode;
}) {
  const { step } = props;
  return (
    <View>
      {props.children}
      {step === undefined ? null : (
        <View className="pl-13 pr-4 pb-3">
          <Button
            size="compact"
            tone="outline"
            label={step.label}
            accessibilityLabel={`${step.label}: ${props.title}`}
            loading={step.busy}
            onPress={() => props.onStep(step.press)}
          />
        </View>
      )}
    </View>
  );
}
