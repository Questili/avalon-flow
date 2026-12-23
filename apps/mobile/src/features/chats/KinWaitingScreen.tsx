import { useAtomValue } from "@effect/atom-react";
import { kinOpenSpaceWaitsSummary } from "@t3tools/client-runtime/kin/engine/waits";
import { kinChatDirect } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { KIN_CHAT_COPY } from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinChatListGroups, kinChatListRows } from "@t3tools/client-runtime/kin/kinChatListRows";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { KIN_HOME } from "@t3tools/client-runtime/kin/kinHome";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_THREAD_GROUP_COPY,
  KIN_WAITS_FOR_STALLED_MS,
  selectKinInboxView,
  type KinWaitsForGroup,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import {
  formatKinTime,
  KIN_WAITS_FOR_COPY,
  kinDirectory,
  kinMeIn,
  kinWaitingRowView,
  kinWaitsForDetail,
} from "@t3tools/client-runtime/kin/kinScreenState";
import { kinPausedAgents } from "@t3tools/client-runtime/kin/kinStop";
import { kinWaitingAskView } from "@t3tools/client-runtime/kin/kinWaitingAsk";
import {
  KIN_DISMISS_ALL,
  kinDismissAllDone,
  kinDismissAllProblem,
} from "@t3tools/client-runtime/kin/kinWorkHome";
import { useKinHome } from "@t3tools/client-runtime/kin/react/useKinBell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { EnvironmentId, type KinLeadsListResult, type KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "./components/KinAppBar";
import type { AppBarAction, AppBarMenu } from "../../components/ui/AppBar.types";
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
import { KinHomeHeading, KinHomeNews } from "./components/KinHomeNews";
import { KinScrollView } from "./components/KinScrollView";
import { KinScreenState } from "./components/KinScreenState";
import { KinStatusChip } from "./components/KinStatusChip";
import { KinWaitingAsk } from "./components/KinWaitingAsk";
import { KinWaitsForRow } from "./components/KinWaitsForRow";
import { KinFoldSection } from "./components/KinWorkPieces";
import { useKinListPull } from "./components/useKinListPull";
import { EngineWaitsList } from "./engine/EngineWaitsList";
import { kinBell, kinClient } from "./state/kinClient";
import { useKinInboxShown, useKinOpen } from "./state/useKinAttention";
import { useKinInbox } from "./state/useKinInbox";

const NO_ENVIRONMENT = EnvironmentId.make("kin:none");
type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/**
 * Home: single-tap cards for approvals, questions and decisions with what waits in Spaces, what
 * waits on others, then what is new. Dismiss all lives in `...`.
 */
export function KinWaitingScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const inbox = useKinInbox();
  const { host, retry, reread } = inbox;
  const orgId =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me[0]?.orgId ?? null)
      : null;
  const environmentId = host._tag === "host" ? host.environmentId : NO_ENVIRONMENT;
  const openTarget =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const state = useKinInboxShown(inbox.state, openTarget);
  const spaceWaits = kinOpenSpaceWaitsSummary(useKinOpen(openTarget));
  const mayRead = useAtomValue(kinBell.listRead.permissionAtom(environmentId));
  const readNews = useAtomCommand(kinBell.read, { reportFailure: false });
  const onTop = useIsFocused();
  const appActive = useAppActive();
  const home = useKinHome(kinBell, mayRead ? openTarget : null, {
    waits: spaceWaits.items,
    looking: onTop && appActive,
    read: (upTo) => {
      if (openTarget === null) return;
      const { orgId } = openTarget;
      void readNews({ environmentId: openTarget.environmentId, input: { orgId, upTo } });
    },
  });
  const hasNews = home.news.length > 0 || home.end !== "all";
  const directory = kinDirectory(host);
  const { agentNames } = directory;
  const leadsResult = useAtomValue(
    host._tag === "host" && orgId !== null
      ? kinClient.leads({ environmentId: host.environmentId, input: { orgId } })
      : noLeadsAtom,
  );
  const leads = leadsResult === null ? null : Option.getOrNull(AsyncResult.value(leadsResult));
  const paused = leads === null ? null : kinPausedAgents(leads.leads);
  const dismissPermission = kinClient.asksDismissAll.permissionAtom(environmentId);
  const canDismissAll = useAtomValue(dismissPermission);
  const dismissAllCommand = useAtomCommand(kinClient.asksDismissAll, { reportFailure: false });
  const [dismissing, setDismissing] = useState(false);
  const [dismissDone, setDismissDone] = useState<string | null>(null);
  const [dismissProblem, setDismissProblem] = useState<string | null>(null);
  const nowMs = useNowMinuteMs();

  const readyView = state._tag === "ready" ? selectKinInboxView(state.inbox.value) : null;
  const waitingTotal = (readyView?.waiting.length ?? 0) + spaceWaits.total;
  const viewerPersonId = orgId === null ? null : kinMeIn(host, orgId);
  // The questions Dismiss all would take: the viewer's own, not what waits on someone else.
  const questions =
    readyView === null || orgId === null || viewerPersonId === null
      ? 0
      : readyView.waiting.filter(
          (item) =>
            item.orgId === orgId && item.reason === "question" && item.personId === viewerPersonId,
        ).length;
  // One question has its own Dismiss on its card; two or more can go at once.
  const offerDismiss = state._tag === "ready" && canDismissAll && orgId !== null && questions >= 2;

  const runDismissAll = async (targetEnvId: EnvironmentId, targetOrgId: KinOrgId) => {
    if (!appAtomRegistry.get(kinClient.asksDismissAll.permissionAtom(targetEnvId))) {
      setDismissProblem(m(KIN_DISMISS_ALL.refused));
      return;
    }
    if (kinHostLink(host) !== "connected") {
      setDismissProblem(m(KIN_DISMISS_ALL.offline));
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
      setDismissDone(kinDismissAllDone(result.value, m));
      reread();
    } else {
      setDismissProblem(kinDismissAllProblem(squashAtomCommandFailure(result), m).text);
    }
  };

  const askDismissAll = () => {
    if (state._tag !== "ready" || orgId === null) return;
    if (kinHostLink(host) !== "connected") {
      Dialog.alert(m(KIN_DISMISS_ALL.title), m(KIN_DISMISS_ALL.offline));
      return;
    }
    void Dialog.confirm({
      title: m(KIN_DISMISS_ALL.title),
      message: `${m(KIN_DISMISS_ALL.open(questions))} ${m(KIN_DISMISS_ALL.detail)}`,
      cancelText: m(KIN_DISMISS_ALL.cancel),
      confirmText: m(KIN_DISMISS_ALL.dismiss),
      destructive: true,
      onConfirm: () => {
        void runDismissAll(state.environmentId, orgId);
      },
    });
  };

  const headerMenus: ReadonlyArray<AppBarMenu> = offerDismiss
    ? [
        {
          title: gt`More actions`,
          icon: "ellipsis",
          items: [
            {
              id: "dismiss-all",
              title: m(KIN_DISMISS_ALL.action),
              icon: "xmark.circle",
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
            accessibilityLabel: m(KIN_GUIDE_COPY.allSpaces),
            icon: "square.grid.2x2",
            primary: true,
            onPress: () => navigation.navigate("KinAllSpaces", openTarget),
          },
        ];
  const pull = useKinListPull(false, reread);

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(KIN_HOME.bell)}
        onBack={() => navigation.goBack()}
        {...(actions.length === 0 ? {} : { actions })}
        {...(headerMenus.length === 0 ? {} : { menus: headerMenus })}
      />
      <ScreenContent surface="screen">
        <KinScrollView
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
          <KinScreenState state={state} onRetry={retry}>
            {(ready) => {
              const view = readyView ?? selectKinInboxView(ready.inbox.value);
              const rows = kinChatListRows(view, directory, paused);
              const chatGroups = kinChatListGroups(rows, view, nowMs);
              const waitingOnOthersChats = chatGroups.waitingOnOthers.flatMap((row) => {
                const status = chatGroups.statuses.get(row);
                return status === "stalled" || status === "covered" ? [{ row, status }] : [];
              });
              const isWaitsForStalled = (group: KinWaitsForGroup) =>
                group.items.some((item) => {
                  const createdAt = Date.parse(item.createdAt);
                  return !Number.isNaN(createdAt) && nowMs - createdAt >= KIN_WAITS_FOR_STALLED_MS;
                });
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
                othersCount === 0 ? null : (
                  <View className="gap-3 pt-2">
                    <View accessibilityRole="header" className="flex-row items-center gap-2 px-1">
                      <Text
                        textRole="caption"
                        className={cn(
                          "min-w-0 flex-1 font-t3-semibold",
                          anyOthersStalled ? "text-warning-foreground" : "text-foreground-muted",
                        )}
                      >
                        {KIN_THREAD_GROUP_COPY.waitingOnOthers}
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
                        {waitingOnOthersChats.map(({ row, status }) => {
                          const stalled = status === "stalled";
                          const description = row.paused
                            ? m(KIN_PAUSED_CHAT.label)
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
                                    meta: (
                                      <View className="flex-row pt-0.5">
                                        <KinStatusChip
                                          tone="warning"
                                          label={KIN_THREAD_GROUP_COPY.stalled}
                                        />
                                      </View>
                                    ),
                                  }
                                : { detail: KIN_THREAD_GROUP_COPY.covered })}
                              onPress={() =>
                                navigation.navigate("KinChat", {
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
                      const stalled = isWaitsForStalled(group);
                      return (
                        <KinFoldSection
                          key={group.personId}
                          title={KIN_WAITS_FOR_COPY.fold(group.name, group.items.length)}
                          summary={
                            stalled ? KIN_THREAD_GROUP_COPY.stalled : KIN_THREAD_GROUP_COPY.covered
                          }
                        >
                          {group.items.map((item) => {
                            const row = kinWaitingRowView(
                              item,
                              ready.inbox.value.chats,
                              agentNames,
                            );
                            return (
                              <KinWaitsForRow
                                key={item.waitingId}
                                row={row}
                                detail={kinWaitsForDetail(item, row.asking !== null)}
                                when={formatKinTime(new Date(item.createdAt))}
                              />
                            );
                          })}
                        </KinFoldSection>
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
                navigation.navigate("KinEngineRecord", {
                  environmentId: ready.environmentId,
                  orgId,
                  space,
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
                    onOpenBatch={(batch) =>
                      navigation.navigate("KinBills", {
                        environmentId: String(ready.environmentId),
                        orgId: String(orgId),
                        batch,
                      })
                    }
                  />
                );
              const newsSection =
                openTarget === null || !hasNews ? null : (
                  <KinHomeNews
                    target={openTarget}
                    home={home}
                    titled={waitingTotal > 0 || othersSection !== null}
                  />
                );
              if (waitingTotal === 0) {
                return (
                  <>
                    {dismissFeedback}
                    {othersSection === null && newsSection === null ? (
                      <EmptyState variant="plain" title={m(KIN_HOME.empty)} detail="" />
                    ) : null}
                    {othersSection}
                    {newsSection}
                  </>
                );
              }
              const openChat = (item: (typeof view.waiting)[number]) =>
                navigation.navigate("KinChat", {
                  environmentId: ready.environmentId,
                  orgId: item.orgId,
                  chatId: item.chatId,
                  ...(item.messageId === null ? {} : { message: item.messageId }),
                });
              const waitingRows = view.waiting.map((item) => {
                const row = kinWaitingRowView(item, ready.inbox.value.chats, agentNames);
                const ask = row.asking === null ? kinWaitingAskView(item, nowMs) : null;
                return { item, row, ask };
              });
              return (
                <>
                  {dismissFeedback}
                  {othersSection === null && newsSection === null ? null : (
                    <KinHomeHeading title={m(KIN_HOME.needsYou)} />
                  )}
                  {waitingRows.map(({ item, row, ask }) => {
                    if (ask !== null) {
                      return (
                        <ListSection key={item.waitingId}>
                          <KinWaitingAsk
                            ask={ask}
                            row={row}
                            item={item}
                            viewerPersonId={kinMeIn(host, item.orgId)}
                            environmentId={ready.environmentId}
                            direct={kinChatDirect(
                              ready.inbox.value.chats.find((chat) => chat.chatId === item.chatId),
                            )}
                            {...(row.opensChat ? { onOpenChat: () => openChat(item) } : {})}
                            onReread={reread}
                          />
                        </ListSection>
                      );
                    }
                    const when = formatKinTime(new Date(row.createdAt));
                    const iconName =
                      row.asking !== null ? "questionmark.bubble" : "exclamationmark.circle";
                    const cardBody = (
                      <>
                        <SymbolView
                          name={iconName}
                          size={20}
                          tintColorClassName={
                            row.asking !== null ? "accent-icon-muted" : "accent-warning-foreground"
                          }
                          type="monochrome"
                        />
                        <View className="min-w-0 flex-1 gap-1">
                          <View className="flex-row items-baseline gap-2">
                            <Text
                              textRole="caption"
                              numberOfLines={1}
                              className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
                            >
                              {row.label} · {row.chatTitle}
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
                            {row.text ?? KIN_CHAT_COPY.openChatWith(row.chatTitle)}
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
                            accessibilityLabel={`${row.label}, ${row.chatTitle}. ${[row.text, row.excerpt].filter(Boolean).join(" ")}`}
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
                      </ListSection>
                    );
                  })}
                  {spaceSection}
                  {othersSection}
                  {newsSection}
                </>
              );
            }}
          </KinScreenState>
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
