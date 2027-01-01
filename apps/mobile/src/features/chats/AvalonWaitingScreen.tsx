import { useAtomValue } from "@effect/atom-react";
import {
  avalonAskedRecord,
  avalonOpenSpaceWaitsSummary,
} from "@t3tools/client-runtime/avalon/engine/waits";
import { avalonChatDirect } from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  avalonChatListGroups,
  avalonChatListRows,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import {
  AVALON_HOME,
  avalonWaitingKind,
  type AvalonHomeFilter,
} from "@t3tools/client-runtime/avalon/avalonHome";
import {
  avalonHostLink,
  type AvalonHost,
  type AvalonRouteHost,
} from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_THREAD_GROUP_COPY,
  avalonWaitsForStalledReason,
  formatAvalonStalledReason,
  selectAvalonInboxView,
  type AvalonWaitsForGroup,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { AVALON_PAUSED_CHAT } from "@t3tools/client-runtime/avalon/avalonPausedChat";
import {
  formatAvalonTime,
  AVALON_WAITS_FOR_COPY,
  avalonDirectory,
  avalonMeIn,
  avalonWaitingRowView,
  avalonWaitsForDetail,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { avalonPausedAgents } from "@t3tools/client-runtime/avalon/avalonStop";
import { avalonWaitingAskView } from "@t3tools/client-runtime/avalon/avalonWaitingAsk";
import {
  AVALON_DISMISS_ALL,
  avalonDismissAllDone,
  avalonDismissAllProblem,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import {
  rereadAvalonHome,
  useAvalonHome,
} from "@t3tools/client-runtime/avalon/react/useAvalonBell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadsListResult } from "@t3tools/contracts/avalonLead";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { AVALON_ACTION_ICONS, type AvalonBarMenu } from "./components/avalonMenus";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useAppActive } from "../../lib/appState";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonHomeFilters } from "./components/AvalonHomeFilters";
import { AvalonHomeDismissed, useAvalonDismissedToast } from "./components/AvalonHomeDismissed";
import { AvalonHomeHeading, AvalonHomeNews } from "./components/AvalonHomeNews";
import { NO_LINK } from "./components/AvalonFormShell";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonNoticeMark } from "./components/AvalonNoticeMark";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonScreenState } from "./components/AvalonScreenState";
import { AvalonWaitingAsk } from "./components/AvalonWaitingAsk";
import { AvalonWaitsForRow } from "./components/AvalonWaitsForRow";
import { AvalonFoldSection, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { EngineDoneToast } from "./engine/EngineDoneToast";
import { EngineWaitsList } from "./engine/EngineWaitsList";
import {
  freezeAvalonWaitingTarget,
  isAvalonWaitingNewsRendered,
  parseAvalonWaitingParams,
  resolveAvalonWaitingTargetState,
  type AvalonWaitingParams,
} from "./avalonWaitingTarget";
import { useAvalonAppShell, useAvalonSignedOut } from "./state/avalonChatOnly";
import { avalonBell, avalonClient } from "./state/avalonClient";
import { selectAvalonOverlaidCounts, useAvalonOpenState } from "./state/useAvalonAttention";
import { useAvalonHost } from "./state/useAvalonHost";
import { useAvalonInboxAt, useAvalonInboxOf } from "./state/useAvalonInbox";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import type { AvalonInboxScreenState } from "@t3tools/client-runtime/avalon/avalonScreenState";

const NO_ENVIRONMENT = EnvironmentId.make("avalon:none");
type LeadsResult = AsyncResult.AsyncResult<AvalonLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

export type { AvalonWaitingParams };

/**
 * Home: single-tap cards for approvals, questions and decisions with what waits in Spaces, what
 * waits on others, then what is new. Dismiss all lives in `...`.
 */
export function AvalonWaitingScreen({ route }: StaticScreenProps<AvalonWaitingParams | undefined>) {
  const navigation = useNavigation();
  const m = useMessages();
  const parsed = parseAvalonWaitingParams(route?.params);
  if (parsed.kind === "invalid") {
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={m(AVALON_HOME.title)} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <View className="flex-1 px-4 pt-4">{NO_LINK}</View>
        </ScreenContent>
      </View>
    );
  }
  if (parsed.kind === "target") {
    return (
      <AvalonWaitingForTarget
        key={`${parsed.target.environmentId}:${parsed.target.orgId}`}
        target={parsed.target}
      />
    );
  }
  return <AvalonWaitingForDefault />;
}

/** Parameterless legacy `/kin/waiting`: resolves once from the active host and freezes that target for the visit. */
function AvalonWaitingForDefault() {
  const defaultHost = useAvalonHost();
  const [frozenTarget, setFrozenTarget] = useState<AvalonWorkTarget | null>(() =>
    freezeAvalonWaitingTarget(null, defaultHost),
  );
  const nextTarget = freezeAvalonWaitingTarget(frozenTarget, defaultHost);
  if (nextTarget !== frozenTarget) {
    setFrozenTarget(nextTarget);
  }
  if (nextTarget !== null) {
    return (
      <AvalonWaitingForTarget
        key={`${nextTarget.environmentId}:${nextTarget.orgId}`}
        target={nextTarget}
      />
    );
  }
  return <AvalonWaitingUnresolved host={defaultHost} />;
}

function AvalonWaitingUnresolved({ host }: { readonly host: AvalonHost }) {
  const inbox = useAvalonInboxAt(host);
  return (
    <AvalonWaitingBody
      host={host}
      routeHost={host}
      openTarget={null}
      viewerPersonId={null}
      inboxState={inbox.state}
      retry={inbox.retry}
      reread={inbox.reread}
    />
  );
}

function AvalonWaitingForTarget({ target }: { readonly target: AvalonWorkTarget }) {
  const { routeHost, state: rawState, retry, reread } = useAvalonInboxOf(target.environmentId);
  const resolved = resolveAvalonWaitingTargetState({
    target,
    routeHost,
    rawInboxState: rawState,
  });
  return (
    <AvalonWaitingBody
      key={`${target.environmentId}:${target.orgId}:${resolved.viewerPersonId ?? ""}`}
      host={resolved.host}
      routeHost={routeHost}
      openTarget={resolved.openTarget}
      viewerPersonId={resolved.viewerPersonId}
      inboxState={resolved.inboxState}
      retry={retry}
      reread={reread}
    />
  );
}

function AvalonWaitingBody({
  host,
  routeHost,
  openTarget,
  viewerPersonId,
  inboxState,
  retry,
  reread,
}: {
  readonly host: AvalonHost;
  readonly routeHost: AvalonRouteHost;
  readonly openTarget: AvalonWorkTarget | null;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly inboxState: AvalonInboxScreenState;
  readonly retry: () => void;
  readonly reread: () => Promise<void>;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const orgId = openTarget?.orgId ?? null;
  const environmentId = openTarget?.environmentId ?? NO_ENVIRONMENT;
  const openState = useAvalonOpenState(openTarget);
  const open = openState.value;
  const counts = selectAvalonOverlaidCounts(inboxState, orgId, open);
  const state = counts.state;
  const spaceWaits = avalonOpenSpaceWaitsSummary(open);
  const mayRead = useAtomValue(avalonBell.listRead.permissionAtom(environmentId));
  const readNews = useAtomCommand(avalonBell.read, { reportFailure: false });
  const teammate = useAvalonAppShell() === "chatOnly";
  const signedOut = useAvalonSignedOut();
  const newsRendered = isAvalonWaitingNewsRendered({
    openTarget,
    host,
    routeHost,
    state,
    teammate,
    signedOut,
  });
  const [filter, setFilter] = useState<AvalonHomeFilter>("all");
  const onTop = useIsFocused();
  const appActive = useAppActive();
  const online = avalonHostLink(host) === "connected";
  const home = useAvalonHome(avalonBell, mayRead ? openTarget : null, {
    waits: spaceWaits,
    // News filtered off the page was not seen, so it stays unread.
    looking: onTop && appActive && newsRendered && filter !== "needsYou",
    newsAlone: filter === "news",
    online,
    read: async (upTo, target) => {
      const result = await readNews({
        environmentId: target.environmentId,
        input: { orgId: target.orgId, upTo },
      });
      return result._tag === "Success";
    },
  });
  const hasNews = home.news.length > 0 || home.end !== "all";
  const tapped = useAvalonDismissedToast(openTarget);
  const directory = avalonDirectory(host);
  const { agentNames } = directory;
  const leadsResult = useAtomValue(
    openTarget !== null
      ? avalonClient.leads({
          environmentId: openTarget.environmentId,
          input: { orgId: openTarget.orgId },
        })
      : noLeadsAtom,
  );
  const leads = leadsResult === null ? null : Option.getOrNull(AsyncResult.value(leadsResult));
  const paused = leads === null ? null : avalonPausedAgents(leads.leads);
  const dismissPermission = avalonClient.asksDismissAll.permissionAtom(environmentId);
  const canDismissAll = useAtomValue(dismissPermission);
  const dismissAllCommand = useAtomCommand(avalonClient.asksDismissAll, { reportFailure: false });
  const [dismissing, setDismissing] = useState(false);
  const [dismissDone, setDismissDone] = useState<string | null>(null);
  const [dismissProblem, setDismissProblem] = useState<string | null>(null);
  const nowMs = useNowMinuteMs();

  const readyView = state._tag === "ready" ? selectAvalonInboxView(state.inbox.value) : null;
  const waitingTotal = counts.totalWaiting;
  const resolvedViewer = viewerPersonId ?? (orgId === null ? null : avalonMeIn(host, orgId));
  // The questions Dismiss all would take: the viewer's own, not what waits on someone else.
  const questions =
    readyView === null || orgId === null || resolvedViewer === null
      ? 0
      : readyView.waiting.filter(
          (item) =>
            item.orgId === orgId && item.reason === "question" && item.personId === resolvedViewer,
        ).length;
  // One question has its own Dismiss on its card; two or more can go at once.
  const offerDismiss = newsRendered && canDismissAll && orgId !== null && questions >= 2;

  const runDismissAll = async (targetEnvId: EnvironmentId, targetOrgId: AvalonOrgId) => {
    if (!appAtomRegistry.get(avalonClient.asksDismissAll.permissionAtom(targetEnvId))) {
      setDismissProblem(m(AVALON_DISMISS_ALL.refused));
      return;
    }
    if (avalonHostLink(host) !== "connected") {
      setDismissProblem(m(AVALON_DISMISS_ALL.offline));
      return;
    }
    setDismissing(true);
    setDismissProblem(null);
    setDismissDone(null);
    const result = await dismissAllCommand({
      environmentId: targetEnvId,
      input: { orgId: targetOrgId },
    });
    setDismissing(false);
    if (result._tag === "Success") {
      setDismissDone(avalonDismissAllDone(result.value, m));
      reread();
    } else {
      setDismissProblem(avalonDismissAllProblem(squashAtomCommandFailure(result), m).text);
    }
  };

  const askDismissAll = () => {
    if (state._tag !== "ready" || orgId === null) return;
    if (avalonHostLink(host) !== "connected") {
      Dialog.alert(m(AVALON_DISMISS_ALL.title), m(AVALON_DISMISS_ALL.offline));
      return;
    }
    void Dialog.confirm({
      title: m(AVALON_DISMISS_ALL.title),
      message: `${m(AVALON_DISMISS_ALL.open(questions))} ${m(AVALON_DISMISS_ALL.detail)}`,
      cancelText: m(AVALON_DISMISS_ALL.cancel),
      confirmText: m(AVALON_DISMISS_ALL.dismiss),
      destructive: true,
      onConfirm: () => {
        void runDismissAll(state.environmentId, orgId);
      },
    });
  };

  const headerMenus: ReadonlyArray<AvalonBarMenu> = offerDismiss
    ? [
        {
          title: gt`More actions`,
          icon: "ellipsis",
          items: [
            {
              id: "dismiss-all",
              title: m(AVALON_DISMISS_ALL.action),
              icon: AVALON_ACTION_ICONS.drop,
              destructive: true,
              disabled: dismissing,
              onPress: askDismissAll,
            },
          ],
        },
      ]
    : [];

  const actions: ReadonlyArray<AppBarAction> =
    openTarget === null
      ? []
      : [
          {
            accessibilityLabel: m(AVALON_GUIDE_COPY.allSpaces),
            icon: "square.grid.2x2",
            primary: true,
            onPress: () => navigation.navigate("AvalonAllSpaces", openTarget),
          },
        ];
  const pull = useAvalonListPull(false, () =>
    Promise.all([
      reread(),
      openTarget !== null &&
        rereadAvalonHome(appAtomRegistry, avalonClient, avalonBell, openTarget),
    ]),
  );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_HOME.title)}
        onBack={() => navigation.goBack()}
        {...(actions.length === 0 ? {} : { actions })}
        {...(headerMenus.length === 0 ? {} : { menus: headerMenus })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: 28,
            gap: 12,
          }}
          {...pull}
        >
          <AvalonScreenState state={state} host={routeHost} onRetry={retry}>
            {(ready) => {
              const view = readyView ?? selectAvalonInboxView(ready.inbox.value);
              const statusNowMs = toServerClock(ready.environmentId, nowMs);
              const rows = avalonChatListRows(view, directory, paused);
              const chatGroups = avalonChatListGroups(rows, view, statusNowMs);
              const waitingOnOthersChats = chatGroups.waitingOnOthers.flatMap((row) => {
                const status = chatGroups.statuses.get(row);
                return status === "stalled" || status === "covered"
                  ? [{ row, status, stalledReason: chatGroups.stalledReasons.get(row) }]
                  : [];
              });
              const isWaitsForStalled = (group: AvalonWaitsForGroup) =>
                avalonWaitsForStalledReason(group, statusNowMs) !== null;
              const orderedWaitsFor = [...view.waitsFor].sort(
                (a, b) => Number(isWaitsForStalled(b)) - Number(isWaitsForStalled(a)),
              );
              const othersCount =
                waitingOnOthersChats.length +
                orderedWaitsFor.reduce((total, group) => total + group.items.length, 0);
              const anyOthersStalled =
                waitingOnOthersChats.some(({ status }) => status === "stalled") ||
                orderedWaitsFor.some(isWaitsForStalled);
              const othersSection =
                othersCount === 0 || filter !== "all" ? null : (
                  <View className="gap-3 pt-2">
                    <View accessibilityRole="header" className="flex-row items-center gap-2 px-1">
                      <Text
                        textRole="caption"
                        className={cn(
                          "min-w-0 flex-1 font-t3-semibold",
                          anyOthersStalled ? "text-warning-foreground" : "text-foreground-muted",
                        )}
                      >
                        {AVALON_THREAD_GROUP_COPY.waitingOnOthers}
                      </Text>
                      <Text
                        textRole="caption"
                        className={cn(
                          "tabular-nums",
                          anyOthersStalled
                            ? "font-t3-medium text-warning-foreground"
                            : "text-foreground-muted",
                        )}
                      >
                        {othersCount}
                      </Text>
                    </View>
                    {waitingOnOthersChats.length === 0 ? null : (
                      <ListSection>
                        {waitingOnOthersChats.map(({ row, status, stalledReason }) => {
                          const stalled = status === "stalled";
                          const reasonText =
                            stalledReason === undefined
                              ? null
                              : formatAvalonStalledReason(stalledReason, statusNowMs, m);
                          const description = row.paused
                            ? m(AVALON_PAUSED_CHAT.label)
                            : reasonText !== null
                              ? reasonText
                              : row.working
                                ? "Working…"
                                : row.author === null
                                  ? row.preview
                                  : `${row.author}: ${row.preview}`;
                          return (
                            <ListRow
                              key={row.chat.chatId}
                              leading={
                                <SymbolView
                                  name={stalled ? "exclamationmark.triangle" : "clock"}
                                  size={20}
                                  tintColorClassName={
                                    stalled ? "accent-warning-foreground" : "accent-icon-muted"
                                  }
                                  type="monochrome"
                                />
                              }
                              label={row.view.title ?? row.chat.title ?? ""}
                              description={description}
                              {...(stalled
                                ? {
                                    spokenDescription:
                                      reasonText === null
                                        ? AVALON_THREAD_GROUP_COPY.stalled
                                        : `${AVALON_THREAD_GROUP_COPY.stalled}: ${reasonText}`,
                                  }
                                : { detail: AVALON_THREAD_GROUP_COPY.covered })}
                              onPress={() =>
                                navigation.navigate("AvalonChat", {
                                  environmentId: ready.environmentId,
                                  orgId: row.chat.orgId,
                                  chatId: row.chat.chatId,
                                })
                              }
                            />
                          );
                        })}
                      </ListSection>
                    )}
                    {orderedWaitsFor.map((group) => {
                      const stalled = avalonWaitsForStalledReason(group, statusNowMs);
                      const reasonText =
                        stalled === null
                          ? null
                          : formatAvalonStalledReason(stalled, statusNowMs, m);
                      const title = AVALON_WAITS_FOR_COPY.fold(group.name, group.items.length);
                      return (
                        <AvalonFoldSection
                          key={group.personId}
                          title={title}
                          summary={reasonText ?? AVALON_THREAD_GROUP_COPY.covered}
                          {...(reasonText === null
                            ? {}
                            : {
                                accessibilityLabel: `${title}. ${AVALON_THREAD_GROUP_COPY.stalled}: ${reasonText}.`,
                              })}
                        >
                          {group.items.map((item) => {
                            const row = avalonWaitingRowView(
                              item,
                              ready.inbox.value.chats,
                              agentNames,
                            );
                            return (
                              <AvalonWaitsForRow
                                key={item.waitingId}
                                row={row}
                                detail={avalonWaitsForDetail(item, row.asking !== null)}
                                when={formatAvalonTime(new Date(item.createdAt))}
                              />
                            );
                          })}
                        </AvalonFoldSection>
                      );
                    })}
                  </View>
                );
              const dismissFeedback = (
                <>
                  {dismissDone === null ? null : (
                    <Text
                      textRole="footnote"
                      accessibilityLiveRegion="polite"
                      className="px-1 text-foreground-muted"
                    >
                      {dismissDone}
                    </Text>
                  )}
                  {dismissProblem === null ? null : <ErrorBanner message={dismissProblem} />}
                </>
              );
              const openSpaceWait = (space: string, record: string) => {
                if (orgId === null) return;
                navigation.navigate("AvalonEngineRecord", {
                  environmentId: ready.environmentId,
                  orgId,
                  space,
                  from: null,
                  record,
                });
              };
              const spaceSection =
                orgId === null || spaceWaits.total === 0 ? null : (
                  <EngineWaitsList
                    environmentId={ready.environmentId}
                    orgId={orgId}
                    rows={home.waits}
                    batches={spaceWaits.batches}
                    nowMs={nowMs}
                    onUnfold={home.unfold}
                    onOpen={openSpaceWait}
                    onForm={({ form, about, currency }) =>
                      navigation.navigate("AvalonEngineForm", {
                        environmentId: String(ready.environmentId),
                        orgId: String(orgId),
                        space: form.space,
                        doable: form.doable,
                        row: null,
                        ...(about === undefined ? {} : { about }),
                        ...(currency === undefined ? {} : { currency }),
                      })
                    }
                    onOpenBatch={(batch) =>
                      navigation.navigate("AvalonBills", {
                        environmentId: String(ready.environmentId),
                        orgId: String(orgId),
                        batch,
                      })
                    }
                  />
                );
              const dismissedSection =
                openTarget === null || home.dismissed.length === 0 || filter !== "all" ? null : (
                  <AvalonHomeDismissed target={openTarget} items={home.dismissed} />
                );
              const newsSection =
                openTarget === null || !hasNews || filter === "needsYou" ? null : (
                  <AvalonHomeNews
                    target={openTarget}
                    home={home}
                    titled={filter === "all" && (waitingTotal > 0 || othersSection !== null)}
                  />
                );
              const filters =
                waitingTotal === 0 &&
                othersCount === 0 &&
                !hasNews &&
                home.dismissed.length === 0 ? null : (
                  <AvalonHomeFilters filter={filter} needs={waitingTotal} onPick={setFilter} />
                );
              const openFallback =
                filter === "news" || openState.pending === null ? null : openState.pending ===
                  "loading" ? (
                  <AvalonWorkLoading label={m(AVALON_HOME.needsYou)} />
                ) : (
                  <AvalonLoadFailed
                    title={m(AVALON_HOME.failedNeeds)}
                    cause={openState.result}
                    onRetry={() =>
                      openTarget !== null &&
                      void rereadAvalonHome(appAtomRegistry, avalonClient, avalonBell, openTarget)
                    }
                  />
                );
              if (waitingTotal === 0 || filter === "news") {
                return (
                  <>
                    {filters}
                    {dismissFeedback}
                    {othersSection === null && newsSection === null && openFallback !== null ? (
                      openFallback
                    ) : othersSection === null && newsSection === null ? (
                      <EmptyState
                        variant="plain"
                        title={m(filter === "news" ? AVALON_HOME.noNews : AVALON_HOME.empty)}
                        detail=""
                      />
                    ) : null}
                    {othersSection}
                    {dismissedSection}
                    {newsSection}
                  </>
                );
              }
              const openChat = (item: (typeof view.waiting)[number]) =>
                navigation.navigate("AvalonChat", {
                  environmentId: ready.environmentId,
                  orgId: item.orgId,
                  chatId: item.chatId,
                  ...(item.messageId === null ? {} : { message: item.messageId }),
                });
              const waitingRows = view.waiting.map((item) => {
                const row = avalonWaitingRowView(item, ready.inbox.value.chats, agentNames);
                const ask = row.asking === null ? avalonWaitingAskView(item) : null;
                const record = avalonAskedRecord(home.asked.get(item.waitingId), new Date(nowMs));
                const about =
                  record === null ? null : (
                    <RowPressable
                      accessibilityRole="button"
                      accessibilityLabel={`${record.title}. ${record.detail}`}
                      onPress={() => openSpaceWait(record.space, record.recordId)}
                      className="min-h-11 flex-row items-center gap-3 border-t border-border bg-grouped-card px-4 py-2"
                    >
                      <Text
                        textRole="caption"
                        numberOfLines={2}
                        className="min-w-0 flex-1 text-foreground-muted"
                      >
                        <Text textRole="caption" className="font-t3-medium text-foreground">
                          {record.title}
                        </Text>
                        {record.detail === "" ? "" : ` · ${record.detail}`}
                      </Text>
                      <SymbolView
                        name="chevron.right"
                        size={13}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    </RowPressable>
                  );
                return { item, row, ask, about };
              });
              return (
                <>
                  {filters}
                  {dismissFeedback}
                  {othersSection === null && newsSection === null ? null : (
                    <AvalonHomeHeading title={m(AVALON_HOME.needsYou)} />
                  )}
                  {waitingRows.map(({ item, row, ask, about }) => {
                    if (ask !== null) {
                      return (
                        <ListSection key={item.waitingId}>
                          <AvalonWaitingAsk
                            ask={ask}
                            row={row}
                            item={item}
                            viewerPersonId={avalonMeIn(host, item.orgId)}
                            environmentId={ready.environmentId}
                            direct={avalonChatDirect(
                              ready.inbox.value.chats.find((chat) => chat.chatId === item.chatId),
                            )}
                            {...(row.opensChat ? { onOpenChat: () => openChat(item) } : {})}
                            onReread={reread}
                            onTapped={tapped}
                          />
                          {about}
                        </ListSection>
                      );
                    }
                    const when = formatAvalonTime(new Date(row.createdAt));
                    const cardBody = (
                      <>
                        <AvalonNoticeMark kind={avalonWaitingKind(item)} />
                        <View className="min-w-0 flex-1 gap-1">
                          <View className="flex-row items-baseline gap-2">
                            <Text
                              textRole="caption"
                              numberOfLines={2}
                              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
                            >
                              {row.about}
                            </Text>
                            <Text
                              textRole="caption"
                              className="shrink-0 text-foreground-muted tabular-nums"
                            >
                              {when}
                            </Text>
                          </View>
                          <Text
                            textRole="body"
                            numberOfLines={3}
                            className="font-t3-medium text-foreground"
                          >
                            {row.text ?? AVALON_CHAT_COPY.openChatWith(row.chatTitle)}
                          </Text>
                          {row.excerpt === null ? null : (
                            <Text
                              textRole="footnote"
                              numberOfLines={3}
                              className="text-foreground-secondary"
                            >
                              {row.excerpt}
                            </Text>
                          )}
                          {row.asking === null ? null : (
                            <Text textRole="caption" className="text-foreground-muted">
                              {row.asking}
                            </Text>
                          )}
                        </View>
                      </>
                    );
                    return (
                      <ListSection key={item.waitingId}>
                        {row.opensChat ? (
                          <RowPressable
                            accessibilityRole="button"
                            accessibilityLabel={`${row.about}. ${[row.text, row.excerpt].filter(Boolean).join(" ")}`}
                            onPress={() => openChat(item)}
                            className="flex-row items-center gap-3 bg-grouped-card px-4 py-3"
                          >
                            {cardBody}
                            <SymbolView
                              name="chevron.right"
                              size={13}
                              tintColorClassName="accent-icon-muted"
                              type="monochrome"
                            />
                          </RowPressable>
                        ) : (
                          <View className="flex-row items-center gap-3 bg-grouped-card px-4 py-3">
                            {cardBody}
                          </View>
                        )}
                        {about}
                      </ListSection>
                    );
                  })}
                  {spaceSection}
                  {othersSection}
                  {dismissedSection}
                  {newsSection}
                </>
              );
            }}
          </AvalonScreenState>
        </AvalonScrollView>
      </ScreenContent>
      {openTarget === null ? null : <EngineDoneToast target={openTarget} />}
    </View>
  );
}
