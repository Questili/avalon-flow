import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import {
  AVALON_RETRY,
  AVALON_CHECK_CONNECTION,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  AVALON_SUBSCRIPTIONS,
  avalonSubscriptionActions,
  avalonSubscriptionsList,
  type AvalonFigureLine,
  type AvalonSubscriptionRow,
  type AvalonSubscriptionUndo,
  type AvalonSubscriptionsView,
} from "@t3tools/client-runtime/avalon/avalonSubscriptions";
import { avalonRateDay, type AvalonRates } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import { EnvironmentId, AvalonOrgId, type AvalonListDefinition } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AvalonFoldSection,
  AvalonWorkLoading,
  AvalonWorkStaleNotice,
} from "./components/AvalonWorkPieces";
import { AvalonEstimateText, AvalonSetRateLink } from "./AvalonMoneyEstimate";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected } from "./state/useAvalonHost";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import {
  avalonListsOf,
  useAvalonAskAgent,
  useAvalonLists,
  useAvalonRates,
  useAvalonSubscriptions,
} from "./state/useAvalonMoney";
import {
  refreshAvalonWorkLive,
  useAvalonWork,
  useAvalonWorkDirectory,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";

/** A figure with a line per currency, each foreign one with its estimate under it. */
function Lines(props: {
  readonly label: string;
  readonly lines: ReadonlyArray<AvalonFigureLine>;
  readonly basis: ReadonlyArray<string>;
  readonly note?: string;
}) {
  return (
    <View className="min-w-0 flex-1 gap-0.5">
      <Text textRole="footnote" className="text-foreground-muted">
        {props.label}
      </Text>
      {props.lines.length === 0 ? (
        <Text textRole="title" className="font-t3-bold text-foreground">
          Nothing
        </Text>
      ) : (
        props.lines.map((line) => (
          <View key={line.currency}>
            <Text textRole="title" selectable className="font-t3-bold tabular-nums text-foreground">
              {line.text}
            </Text>
            {line.estimate === null ? null : (
              <AvalonEstimateText text={line.estimate} basis={props.basis} />
            )}
          </View>
        ))
      )}
      {props.note === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {props.note}
        </Text>
      )}
    </View>
  );
}

/** One subscription: what and what for on the left; its amount, estimate and renewal on the right. */
function SubscriptionRow(props: {
  readonly row: AvalonSubscriptionRow;
  readonly busy: boolean;
  readonly canChange: boolean;
  readonly onOpen: () => void;
  readonly onCancel?: () => void;
  readonly onUndo?: () => void;
}) {
  const grows = useAvalonTextGrows();
  const { row } = props;
  return (
    <View className="flex-row items-center gap-3 bg-grouped-card px-4 py-2.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={row.accessibilityLabel}
        onPress={props.onOpen}
        className="min-w-0 flex-1 flex-row items-start gap-3 active:opacity-60"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text
            textRole="body"
            numberOfLines={avalonLines(1, grows)}
            className={row.cancelled ? "text-foreground-muted" : "text-foreground"}
          >
            {row.title}
          </Text>
          <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
            {[row.purpose, row.cycle, row.who].filter(Boolean).join(" · ")}
          </Text>
          <Text
            textRole="footnote"
            numberOfLines={2}
            className={cn(
              "font-t3-medium",
              row.cancelled ? "text-danger-foreground" : "text-foreground-muted",
            )}
          >
            {row.cancelled ? `${AVALON_SUBSCRIPTIONS.cancelled} · ${row.when}` : row.when}
          </Text>
        </View>
        <View className="items-end gap-0.5">
          {row.amount === null ? null : (
            <Text textRole="body" className="tabular-nums text-foreground">
              {row.amount}
            </Text>
          )}
          {row.estimate === null || row.estimateBasis === null ? null : (
            <AvalonEstimateText text={row.estimate} basis={row.estimateBasis} align="end" />
          )}
        </View>
      </Pressable>
      {!props.canChange ? null : props.onUndo !== undefined ? (
        <Button
          tone="secondary"
          size="compact"
          label={AVALON_SUBSCRIPTIONS.undoCancel}
          disabled={props.busy}
          onPress={props.onUndo}
        />
      ) : null}
      {props.canChange && props.onCancel !== undefined ? (
        <Button
          tone="secondary"
          size="compact"
          label="Cancel"
          accessibilityLabel={`${AVALON_SUBSCRIPTIONS.cancel}: ${row.title}`}
          disabled={props.busy}
          onPress={props.onCancel}
        />
      ) : null}
    </View>
  );
}

/** Money's Subscriptions: one row of what they cost a month, opening the full view. */
export function AvalonSubscriptionsSection(
  props: AvalonWorkTarget & {
    readonly lists: ReadonlyArray<AvalonListDefinition>;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly rates: AvalonRates | null;
  },
) {
  const def = avalonSubscriptionsList(props.lists);
  const navigation = useNavigation();
  const agent = useAvalonAskAgent(props);
  // Before there is a list, only the way to ask an agent to start one.
  if (def === null)
    return agent === null ? null : (
      <ListSection title={AVALON_SUBSCRIPTIONS.title}>
        <ListActionRow
          icon="plus"
          label={AVALON_SUBSCRIPTIONS.add}
          onPress={() => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)}
        />
      </ListSection>
    );
  return (
    <AvalonSubscriptionsLine
      {...props}
      def={def}
      onOpen={() =>
        navigation.navigate("AvalonSubscriptions", {
          environmentId: String(props.environmentId),
          orgId: String(props.orgId),
        })
      }
    />
  );
}

function AvalonSubscriptionsLine(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly rates: AvalonRates | null;
    readonly onOpen: () => void;
  },
) {
  const { view, state } = useAvalonSubscriptions(
    props,
    props.def,
    props.directory,
    props.seq,
    props.rates,
  );
  return (
    <AvalonFoldSection
      title={AVALON_SUBSCRIPTIONS.title}
      summary={state.loading && state.records.length === 0 ? null : view.summary}
      onOpen={props.onOpen}
    />
  );
}

export type AvalonSubscriptionsParams = { readonly environmentId: string; readonly orgId: string };
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Subscriptions as their own view: figures per currency, what renews, every active and cancelled one. */
export function AvalonSubscriptionsScreen({ route }: StaticScreenProps<AvalonSubscriptionsParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <Frame target={null} onBack={() => navigation.goBack()}>
        <EmptyState
          variant="plain"
          title="This link doesn't open Subscriptions"
          detail="Open Money from Avalon Flow."
        />
      </Frame>
    );
  return <AvalonSubscriptionsGate environmentId={environmentId} orgId={orgId} />;
}

function Frame(props: {
  readonly target: AvalonWorkTarget | null;
  readonly onBack: () => void;
  readonly onRefresh?: () => void;
  readonly onAdd?: () => void;
  readonly children: React.ReactNode;
}) {
  const agent = useAvalonAskAgent(
    props.target ?? { environmentId: "" as EnvironmentId, orgId: "" as AvalonOrgId },
  );
  const onAdd =
    props.onAdd ??
    (agent !== null && props.target !== null
      ? () => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)
      : undefined);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={AVALON_SUBSCRIPTIONS.title}
        onBack={props.onBack}
        {...(props.onRefresh === undefined
          ? {}
          : { refresh: { accessibilityLabel: "Refresh", onPress: props.onRefresh } })}
        {...(onAdd === undefined
          ? {}
          : {
              actions: [
                {
                  accessibilityLabel: AVALON_SUBSCRIPTIONS.add,
                  icon: "plus" as const,
                  primary: true,
                  onPress: onAdd,
                },
              ],
            })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 24 }}
        >
          {props.children}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonSubscriptionsGate(props: AvalonWorkTarget) {
  const m = useMessages();
  const navigation = useNavigation();
  const work = useAvalonWork(props);
  const ready = work._tag === "ready";
  const directory = useAvalonWorkDirectory(props, ready);
  const seq = ready && !work.stale ? work.live.seq : null;
  const lists = useAvalonLists(props, { enabled: ready });
  const rates = useAvalonRates(props, ready);
  const back = () => navigation.goBack();
  const agent = useAvalonAskAgent(props);
  const def = avalonSubscriptionsList(avalonListsOf(lists));
  if (work._tag === "refused" || lists.state._tag === "refused")
    return (
      <Frame target={props} onBack={back}>
        <EmptyState variant="plain" {...AVALON_MONEY.onlyOwner} />
      </Frame>
    );
  if (!ready || lists.state._tag !== "ready")
    return (
      <Frame target={props} onBack={back}>
        {lists.state._tag === "failed" ? (
          <EmptyState
            variant="plain"
            title={AVALON_SUBSCRIPTIONS.loadFailed}
            detail={m(AVALON_CHECK_CONNECTION)}
            action={<Button tone="secondary" label={m(AVALON_RETRY)} onPress={lists.refresh} />}
          />
        ) : (
          <AvalonWorkLoading label="Loading subscriptions" />
        )}
      </Frame>
    );
  if (def === null)
    return (
      <Frame target={props} onBack={back}>
        <EmptyState
          variant="plain"
          {...AVALON_SUBSCRIPTIONS.none}
          action={
            agent === null ? undefined : (
              <Button
                tone="primary"
                label={AVALON_SUBSCRIPTIONS.add}
                onPress={() => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)}
              />
            )
          }
        />
      </Frame>
    );
  return (
    <AvalonSubscriptionsBody
      {...props}
      def={def}
      directory={directory}
      seq={seq}
      stale={work.stale}
      rates={rates}
    />
  );
}

function AvalonSubscriptionsBody(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly directory: AvalonWorkDirectory;
    readonly seq: number | null;
    readonly stale: boolean;
    readonly rates: AvalonRates | null;
  },
) {
  const m = useMessages();
  const navigation = useNavigation();
  const { environmentId, orgId } = props;
  const { view, state, entries } = useAvalonSubscriptions(
    props,
    props.def,
    props.directory,
    props.seq,
    props.rates,
  );
  const update = useAtomCommand(avalonClient.workUpdate, { reportFailure: false });
  const canChange = useAtomValue(avalonClient.workUpdate.permissionAtom(environmentId));
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(environmentId));
  const agent = useAvalonAskAgent(props);
  const onAdd =
    canCreate && props.def.archivedAt === null
      ? () =>
          navigation.navigate("AvalonListEntryNew", {
            environmentId,
            orgId,
            list: props.def.list,
          })
      : agent !== null
        ? () => agent.ask(AVALON_SUBSCRIPTIONS.addMessage)
        : undefined;
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [undo, setUndo] = useState<AvalonSubscriptionUndo | null>(null);
  const actions = avalonSubscriptionActions({
    environmentId,
    orgId,
    def: props.def,
    online: () => avalonHostConnected(environmentId),
    update,
    refresh: entries.refresh,
    set: { busy: setBusy, problem: setProblem, undo: setUndo },
  });
  const open = (key: string) =>
    navigation.navigate("AvalonWorkItem", {
      environmentId: String(environmentId),
      orgId: String(orgId),
      task: key,
    });
  const refresh = () => {
    refreshAvalonWorkLive(props);
    entries.refresh();
    appAtomRegistry.refresh(avalonClient.companyProfile({ environmentId, input: { orgId } }));
  };
  const basis = view.monthly.flatMap((line) => (line.estimate === null ? [] : [line.estimate]));
  const rateBasis = (props.rates?.rates ?? []).map(
    (rate) => `${rate.currency}: ${rate.rate} as of ${avalonRateDay(rate.asOf)}`,
  );
  const rows = (list: ReadonlyArray<AvalonSubscriptionRow>, cancelled: boolean) =>
    list.map((row) => (
      <SubscriptionRow
        key={row.key}
        row={row}
        busy={busy !== null}
        canChange={canChange && actions.cancellable}
        onOpen={() => open(row.key)}
        {...(cancelled
          ? { onUndo: () => void actions.restore(row) }
          : { onCancel: () => void actions.cancel(row) })}
      />
    ));
  return (
    <Frame target={props} onBack={() => navigation.goBack()} onRefresh={refresh} onAdd={onAdd}>
      {props.stale || state.stale ? (
        <AvalonWorkStaleNotice environmentId={environmentId} onRetry={refresh} />
      ) : null}
      {problem === null ? null : (
        <Notice tone="danger" message={problem} onDismiss={() => setProblem(null)} />
      )}
      {undo === null ? null : (
        <Notice
          message={`Marked ${undo.title} cancelled.`}
          action={{
            label: "Undo",
            onPress: () => actions.undo(undo, view.cancelled),
          }}
          onDismiss={() => setUndo(null)}
        />
      )}
      {state.loading && state.records.length === 0 ? (
        <AvalonWorkLoading label="Loading subscriptions" />
      ) : state.records.length === 0 ? (
        <EmptyState
          variant="plain"
          {...AVALON_SUBSCRIPTIONS.none}
          action={
            onAdd === undefined ? undefined : (
              <Button tone="primary" label={AVALON_SUBSCRIPTIONS.add} onPress={onAdd} />
            )
          }
        />
      ) : (
        <SubscriptionsFigures
          view={view}
          basis={basis.length > 0 ? rateBasis : []}
          target={props}
        />
      )}
      {view.renewing.length === 0 ? null : (
        <ListSection title={AVALON_SUBSCRIPTIONS.renewing}>
          {rows(view.renewing, false)}
        </ListSection>
      )}
      {view.active.length === 0 ? null : (
        <ListSection title={`${AVALON_SUBSCRIPTIONS.active} · ${view.active.length}`}>
          {rows(view.active, false)}
        </ListSection>
      )}
      {view.cancelled.length === 0 ? null : (
        <ListSection title={`${AVALON_SUBSCRIPTIONS.cancelled} · ${view.cancelled.length}`}>
          {rows(view.cancelled, true)}
        </ListSection>
      )}
      {state.more ? (
        <Button
          tone="secondary"
          label="Show more"
          loading={state.loadingMore}
          onPress={() => void entries.loadMore()}
        />
      ) : null}
      {state.loading && state.records.length === 0 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {m(AVALON_MODEL_COST.signIns)}
        </Text>
      )}
    </Frame>
  );
}

function SubscriptionsFigures(props: {
  readonly view: AvalonSubscriptionsView;
  readonly basis: ReadonlyArray<string>;
  readonly target: AvalonWorkTarget;
}) {
  const { view } = props;
  return (
    <View className="gap-4 px-2">
      <View className="flex-row gap-4">
        <Lines
          label={AVALON_SUBSCRIPTIONS.monthly}
          lines={view.monthly}
          basis={props.basis}
          note={AVALON_SUBSCRIPTIONS.monthlyNote}
        />
        <Lines label={AVALON_SUBSCRIPTIONS.runRate} lines={view.runRate} basis={props.basis} />
      </View>
      {view.monthlyAll === null ? null : (
        <AvalonEstimateText text={`${view.monthlyAll} a month (estimate)`} basis={props.basis} />
      )}
      {view.missingRates.length === 0 ? null : (
        <AvalonSetRateLink {...props.target} currencies={view.missingRates} />
      )}
      <View className="flex-row gap-4">
        <Lines label={AVALON_SUBSCRIPTIONS.thisMonth} lines={view.thisMonth} basis={props.basis} />
        <Lines label={AVALON_SUBSCRIPTIONS.yearSoFar} lines={view.yearSoFar} basis={props.basis} />
      </View>
      {view.uncounted === 0 ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {view.uncounted === 1
            ? "1 subscription has no cycle, so it isn't in these figures."
            : `${view.uncounted} subscriptions have no cycle, so they aren't in these figures.`}
        </Text>
      )}
    </View>
  );
}
