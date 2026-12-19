import { useAtomValue } from "@effect/atom-react";
import { kinChatDirect } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { KIN_CHAT_COPY } from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinChatListGroups, kinChatListRows } from "@t3tools/client-runtime/kin/kinChatListRows";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_THREAD_GROUP_COPY,
  KIN_WAITS_FOR_STALLED_MS,
  KIN_WAITING_TITLE,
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
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useNavigation } from "@react-navigation/native";
import {
  EnvironmentId,
  kinApprovalActionIdOf,
  type KinLeadsListResult,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinInboxPage } from "./components/KinScreenState";
import { KinStatusChip } from "./components/KinStatusChip";
import { KinWaitingAsk } from "./components/KinWaitingAsk";
import { KinWaitsForRow } from "./components/KinWaitsForRow";
import { KinFoldSection } from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { useKinInboxShown } from "./state/useKinAttention";
import { useKinInbox } from "./state/useKinInbox";
import { KinApprovalCard } from "./widgets/KinApprovalCard";

const NO_ENVIRONMENT = EnvironmentId.make("kin:none");
type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/**
 * Waiting on you, split into Needs you (oldest first: approvals, questions, decisions) and
 * Waiting on others (stalled elevated above covered, plus read-only teammate folds).
 */
export function KinWaitingScreen() {
  const navigation = useNavigation();
  const m = useMessages();
  const inbox = useKinInbox();
  const { host, retry, reread } = inbox;
  const orgId =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.me[0]?.orgId ?? null)
      : null;
  const environmentId = host._tag === "host" ? host.environmentId : NO_ENVIRONMENT;
  const state = useKinInboxShown(
    inbox.state,
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null,
  );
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
  const runDismissAll = async (targetEnvId: EnvironmentId, targetOrgId: KinOrgId) => {
    if (!appAtomRegistry.get(kinClient.asksDismissAll.permissionAtom(targetEnvId))) {
      setDismissProblem(m(KIN_DISMISS_ALL.refused));
      return;
    }
    if (kinHostLink(host) === "offline") {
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
  return (
    <KinInboxPage title={KIN_WAITING_TITLE} state={state} onRetry={retry}>
      {(ready) => {
        const view = selectKinInboxView(ready.inbox.value);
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
        const viewerPersonId = orgId === null ? null : kinMeIn(host, orgId);
        // The questions Dismiss all would take: the viewer's own, not what waits on someone else.
        const questions =
          orgId === null || viewerPersonId === null
            ? 0
            : view.waiting.filter(
                (item) =>
                  item.orgId === orgId &&
                  item.reason === "question" &&
                  item.personId === viewerPersonId,
              ).length;
        // One question has its own Dismiss on its card; two or more can go at once.
        const offerDismiss = canDismissAll && orgId !== null && questions >= 2;
        const askDismissAll = () => {
          if (orgId === null) return;
          if (kinHostLink(host) === "offline") {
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
              void runDismissAll(ready.environmentId, orgId);
            },
          });
        };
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
                      const row = kinWaitingRowView(item, ready.inbox.value.chats, agentNames);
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
        const needsHeader =
          view.waiting.length === 0 && !offerDismiss ? null : (
            <View accessibilityRole="header" className="flex-row items-center gap-2 px-1">
              <Text
                textRole="caption"
                className="min-w-0 flex-1 font-t3-semibold text-warning-foreground"
              >
                {KIN_THREAD_GROUP_COPY.needsYou}
              </Text>
              {view.waiting.length === 0 ? null : (
                <Text
                  textRole="caption"
                  className="font-t3-medium text-warning-foreground tabular-nums"
                >
                  {view.waiting.length}
                </Text>
              )}
              {offerDismiss ? (
                <Button
                  tone="text"
                  size="compact"
                  label={m(KIN_DISMISS_ALL.action)}
                  disabled={dismissing}
                  loading={dismissing}
                  onPress={askDismissAll}
                />
              ) : null}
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
        if (view.waiting.length === 0) {
          return (
            <>
              {dismissFeedback}
              <EmptyState
                variant="plain"
                title="Nothing is waiting on you."
                detail="Approvals and questions from your agents show up here."
              />
              {othersSection}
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
        const approvals = view.waiting.flatMap((item) => {
          const actionId =
            item.reason === "approval" && item.widgetId !== null
              ? kinApprovalActionIdOf(item.widgetId)
              : null;
          return actionId === null ? [] : [{ item, actionId }];
        });
        const rest = view.waiting.filter(
          (item) => !approvals.some((approval) => approval.item.waitingId === item.waitingId),
        );
        const waitingRows = rest.map((item) => {
          const row = kinWaitingRowView(item, ready.inbox.value.chats, agentNames);
          const ask = row.asking === null ? kinWaitingAskView(item, nowMs) : null;
          return { item, row, ask };
        });
        const asks = waitingRows.filter(({ row, ask }) => row.asking !== null || ask !== null);
        const plain = waitingRows.filter(({ row, ask }) => row.asking === null && ask === null);
        return (
          <>
            {needsHeader}
            {dismissFeedback}
            {approvals.map(({ item }) => (
              <View key={item.waitingId} className="gap-1">
                <KinApprovalCard />
                <View className="flex-row">
                  <Button
                    tone="text"
                    size="compact"
                    label="Open in chat"
                    onPress={() => openChat(item)}
                  />
                </View>
              </View>
            ))}
            {asks.map(({ item, row, ask }) => (
              <ListSection key={item.waitingId}>
                {row.opensChat ? (
                  <ListRow
                    icon="questionmark.bubble"
                    label={`${row.label} · ${row.chatTitle}`}
                    description={row.text ?? KIN_CHAT_COPY.openChatWith(row.chatTitle)}
                    detail={formatKinTime(new Date(row.createdAt))}
                    meta={<KinWaitingExcerpt text={row.excerpt} />}
                    onPress={() => openChat(item)}
                  />
                ) : (
                  // A co-owner's owner-level ask lives in the owner's chat: answered here, not opened.
                  <View className="bg-grouped-card">
                    <ListRowLayout
                      icon="questionmark.bubble"
                      label={`${row.label} · ${row.chatTitle}`}
                      description={row.text ?? undefined}
                      detail={formatKinTime(new Date(row.createdAt))}
                      meta={<KinWaitingExcerpt text={row.excerpt} />}
                    />
                  </View>
                )}
                {row.asking !== null ? (
                  <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
                    {row.asking}
                  </Text>
                ) : ask === null ? null : (
                  <KinWaitingAsk
                    ask={ask}
                    item={item}
                    viewerPersonId={kinMeIn(host, item.orgId)}
                    environmentId={ready.environmentId}
                    direct={kinChatDirect(
                      ready.inbox.value.chats.find((chat) => chat.chatId === item.chatId),
                    )}
                    onReread={reread}
                  />
                )}
              </ListSection>
            ))}
            {plain.length === 0 ? null : (
              <ListSection>
                {plain.map(({ item, row }) => (
                  <ListRow
                    key={item.waitingId}
                    icon="exclamationmark.circle"
                    label={`${row.label} · ${row.chatTitle}`}
                    description={row.text ?? KIN_CHAT_COPY.openChatWith(row.chatTitle)}
                    detail={formatKinTime(new Date(row.createdAt))}
                    meta={<KinWaitingExcerpt text={row.excerpt} />}
                    onPress={() => openChat(item)}
                  />
                ))}
              </ListSection>
            )}
            {othersSection}
          </>
        );
      }}
    </KinInboxPage>
  );
}

/** A draft's or doc's first lines under its row, so it can be read before the answer. */
function KinWaitingExcerpt(props: { readonly text: string | null }) {
  if (props.text === null) return null;
  return (
    <Text textRole="footnote" numberOfLines={3} className="text-foreground-secondary">
      {props.text}
    </Text>
  );
}
