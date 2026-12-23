import { kinReachableMainAgent } from "@t3tools/client-runtime/kin/kinAskRecord";
import { KIN_CHAT_COPY } from "@t3tools/client-runtime/kin/kinChatFeed";
import { KIN_MONEY } from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { scheduleKinBounded } from "@t3tools/shared/kinBoundedTimer";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";
import type { KinNewChatAgent } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS,
  type KinAgentId,
  type KinChatId,
  type KinChatsSettleAfterHours,
  type KinLeadsListResult,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { Pressable, View, type ScrollViewProps } from "react-native";

import { AppBar } from "./components/KinAppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinJoinedBanner } from "./components/KinJoinedBanner";
import { KinJoinSetupSheet } from "./components/KinJoinSetupSheet";
import { KinScrollView, useKinBottomInset } from "./components/KinScrollView";
import { useAppActive } from "../../lib/appState";
import { KIN_ONLY } from "../../lib/kinOnly";
import { useAtomCommand } from "../../state/use-atom-command";
import { SymbolView } from "../../components/ui/AppSymbol";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { KinMemoryEntry } from "./KinMemoryScreen";
import { KinOnboardingCard } from "./KinOnboardingCard";
import { KinTeamEntry } from "./KinTeamScreen";
import { KinPlaceEntries } from "./components/KinPlaceEntries";
import { KinAvatar } from "./components/KinAvatar";
import { KinChatRow, KinChatRowSkeletons, type KinChatRowMute } from "./components/KinChatRow";
import { createKinChatSwipeGroup, KinChatSwipeGroupContext } from "./components/KinChatSwipe";
import { KinInboxNotice, KinScreenState } from "./components/KinScreenState";
import { KinWaitingBanner } from "./components/KinWaitingBanner";
import {
  kinChatWaitingMessage,
  selectKinInboxView,
  type KinInboxView,
  type KinThreadStatus,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import { kinPausedAgents, type KinPausedAgents } from "@t3tools/client-runtime/kin/kinStop";
import {
  kinChatListAgents,
  kinChatListFold,
  kinChatListGroups,
  kinChatListMatches,
  kinChatListRowLabel,
  kinChatListRows,
  kinChatListSections,
  kinChatsKeptUp,
  kinChatsSettleAfterHours,
  kinRoomLine,
  KIN_CHATS_PIN,
  KIN_CHATS_SECTIONS,
  KIN_CHATS_UNREAD,
  kinChatListRowMarksUnread,
  kinChatsSettledLine,
  KIN_CHATS_DRAFT,
  type KinChatListRow,
  KIN_CHATS_AGENTS_TITLE,
  KIN_CHATS_EMPTY,
  KIN_CHATS_INTRO,
} from "@t3tools/client-runtime/kin/kinChatListRows";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";
import {
  kinDirectory,
  kinWaitingBannerView,
  type KinChatRowView,
  type KinDirectory,
  type KinInboxScreenState,
} from "@t3tools/client-runtime/kin/kinScreenState";
import { useNowMinuteMs } from "../../lib/clock";
import { msUntilRelativeTimeChange, relativeTime } from "../../lib/time";
import { kinClient } from "./state/kinClient";
import { kinWaiting } from "./state/kinWaiting";
import { useKinWaitingCount } from "@t3tools/client-runtime/kin/react/kinWaitingHooks";
import {
  dismissKinIntroAtom,
  kinIntroDismissedAtom,
  kinIntroPersonKey,
} from "./state/kinIntroDismissed";
import { kinChatsSettledOpenAtom, setKinChatsSettledOpenAtom } from "./state/kinChatsSettledOpen";
import { kinJoinedNameAtom } from "./state/kinJoin";
import {
  kinOpenSpaceWaitCount,
  kinWaitingBannerWithSpaces,
} from "@t3tools/client-runtime/kin/engine/waits";
import { useKinOpenAgentChat } from "./state/useKinOpenChat";
import { useKinInboxShown, useKinOpen } from "./state/useKinAttention";
import { useKinInboxAt } from "./state/useKinInbox";
import { useKinChatDraftLine } from "./state/useKinChatDraftLine";
import { useKinHost, useKinHostAt } from "./state/useKinHost";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { useKinProfiles } from "./state/useKinProfiles";
import type { KinWorkTarget } from "./state/useKinWork";
import { kinTabFoot, useKinTab } from "./components/KinTab";

const NO_ENVIRONMENT = EnvironmentId.make("kin:none");

type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/** The Kin list as a page over coding threads: opening and leaving it is the switch between them. */
export function KinChatsScreen() {
  const navigation = useNavigation();
  return <KinChatsList onBack={() => navigation.goBack()} />;
}

export function KinCompanyChatsScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly orgId: KinOrgId }>) {
  const navigation = useNavigation();
  const host = useKinHostAt(route.params.environmentId);
  return (
    <KinChatsForHost
      host={host._tag === "unpaired" ? { _tag: "none" } : host}
      company={route.params.orgId}
      onBack={() => navigation.goBack()}
    />
  );
}

type KinChatsListProps = Pick<AppBarProps, "onBack" | "actions"> & {
  readonly empty?: { readonly title: string; readonly detail: string };
  readonly bottomClearance?: number;
};

/** The chat list under its own bar: a page over coding threads, or the first tab of the Kin home. */
export function KinChatsList(props: KinChatsListProps) {
  return <KinChatsForHost {...props} host={useKinHost()} />;
}

function KinChatsForHost({
  host,
  company,
  empty,
  bottomClearance = 0,
  ...bar
}: KinChatsListProps & { readonly host: KinHost; readonly company?: KinOrgId }) {
  const navigation = useNavigation();
  const probe = host._tag === "host" ? host.probe : null;
  const identity =
    probe?._tag !== "ready"
      ? undefined
      : company === undefined
        ? probe.orgs.me[0]
        : probe.orgs.me.find((one) => one.orgId === company);
  const orgId = identity?.orgId ?? null;
  const myPersonId = identity?.personId ?? null;
  const { state: inbox, retry, reread } = useKinInboxAt(host);
  const visible: KinInboxScreenState =
    company === undefined || inbox._tag !== "ready"
      ? inbox
      : orgId === null
        ? { _tag: "noIdentity" }
        : {
            ...inbox,
            inbox: {
              ...inbox.inbox,
              value: {
                chats: inbox.inbox.value.chats.filter((chat) => chat.orgId === company),
                waiting: inbox.inbox.value.waiting.filter((item) => item.orgId === company),
              },
            },
          };
  const state = useKinInboxShown(
    visible,
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null,
  );
  const { held: profiles } = useKinProfiles(
    host._tag === "host" ? host.environmentId : null,
    orgId,
  );
  const myProfile = profiles?.profiles.find((profile) => profile.personId === myPersonId) ?? null;
  const settleAfterHours = kinChatsSettleAfterHours(myProfile);
  const newLeadAt =
    state._tag === "ready" && orgId !== null ? { environmentId: state.environmentId, orgId } : null;
  const canSearch = useAtomValue(
    kinClient.search.permissionAtom(newLeadAt?.environmentId ?? NO_ENVIRONMENT),
  );
  const canAddLead = useAtomValue(
    kinClient.leadCreate.permissionAtom(newLeadAt?.environmentId ?? NO_ENVIRONMENT),
  );
  // Who may message whom is the host's rule; it lists them, and a failed read lists none.
  const leadsResult = useAtomValue(
    newLeadAt === null
      ? noLeadsAtom
      : kinClient.leads({
          environmentId: newLeadAt.environmentId,
          input: { orgId: newLeadAt.orgId },
        }),
  );
  const leads = leadsResult === null ? null : Option.getOrNull(AsyncResult.value(leadsResult));
  const agents =
    state._tag === "ready" && leads !== null
      ? kinChatListAgents(state.inbox.value.chats, leads, kinDirectory(host).me)
      : [];
  const openAgentChat = useKinOpenAgentChat();
  const docked = useKinTab() !== null;
  const jumpedWaiting = useRef(new Map<string, string>());
  const openTarget =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const spaceWaitsCount = kinOpenSpaceWaitCount(useKinOpen(openTarget));
  const header = useKinChatsBar(newLeadAt, bar, canAddLead);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <KinChatsView
        key={
          canSearch && newLeadAt
            ? JSON.stringify([newLeadAt.environmentId, newLeadAt.orgId, myPersonId])
            : "no-search"
        }
        header={header}
        spaceWaitsCount={spaceWaitsCount}
        onRefresh={reread}
        searchOrg={canSearch ? orgId : null}
        state={state}
        directory={kinDirectory(host)}
        onRetry={retry}
        bottomClearance={bottomClearance}
        {...(empty === undefined ? {} : { empty })}
        mainAgentId={leads?.teamAgentId ?? null}
        mainAgentReachable={kinReachableMainAgent(leads) !== null}
        settleAfterHours={settleAfterHours}
        paused={leads === null ? null : kinPausedAgents(leads.leads)}
        agents={agents}
        onOpenAgent={(agentId) => {
          if (newLeadAt === null) return;
          void openAgentChat(newLeadAt.environmentId, newLeadAt.orgId, agentId).then((problem) => {
            if (problem !== null) Dialog.alert(problem);
          });
        }}
        intro={
          state._tag === "ready" && myPersonId !== null ? (
            <KinWhatKinIs environmentId={state.environmentId} personId={myPersonId} />
          ) : null
        }
        memory={
          <>
            {state._tag === "ready" && orgId !== null && myPersonId !== null ? (
              <KinJoinedName
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
            {state._tag === "ready" && orgId !== null && myPersonId !== null ? (
              <KinOnboardingCard
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
            {newLeadAt === null || !(KIN_ONLY || docked) ? null : (
              <KinMemoryEntry
                environmentId={newLeadAt.environmentId}
                orgId={newLeadAt.orgId}
                waitingOnly
              />
            )}
            {
              // Where Kin is the whole app, or a dock is drawn under the list, these are
              // Settings pages and tabs, and the list is chats.
              newLeadAt === null || KIN_ONLY || docked ? null : (
                <>
                  <KinPlaceEntries
                    environmentId={newLeadAt.environmentId}
                    orgId={newLeadAt.orgId}
                  />
                  <KinMemoryEntry environmentId={newLeadAt.environmentId} orgId={newLeadAt.orgId} />
                  <KinTeamEntry environmentId={newLeadAt.environmentId} orgId={newLeadAt.orgId} />
                </>
              )
            }
          </>
        }
        {...(newLeadAt === null
          ? {}
          : { onNewChat: () => navigation.navigate("KinPeoplePick", newLeadAt) })}
        {...(newLeadAt === null || !canAddLead
          ? {}
          : {
              onCreateFirstAgent: () =>
                navigation.navigate("KinLeadForm", { ...newLeadAt, suggest: "chief" }),
            })}
        onOpenWaiting={() => navigation.navigate("KinWaiting")}
        onOpenChat={(chatId) => {
          if (state._tag !== "ready") return;
          const chat = state.inbox.value.chats.find((held) => held.chatId === chatId);
          if (chat === undefined) return;
          const waiting = kinChatWaitingMessage(state.inbox.value.waiting, chat);
          // Land on the oldest waiting card the first time; repeat opens go to the bottom.
          const key = String(chatId);
          const message =
            waiting === null
              ? (jumpedWaiting.current.delete(key), null)
              : jumpedWaiting.current.get(key) === waiting
                ? null
                : (jumpedWaiting.current.set(key, waiting), waiting);
          navigation.navigate("KinChat", {
            environmentId: state.environmentId,
            orgId: chat.orgId,
            chatId,
            ...(message === null ? {} : { message }),
          });
        }}
      />
    </View>
  );
}

/** Right after joining: offers a clean profile setup sheet, or the aligned banner when read-only. */
function KinJoinedName(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: string;
}) {
  const navigation = useNavigation();
  // Only on the computer just joined: elsewhere this person may go by another name.
  const joined = useAtomValue(kinJoinedNameAtom) === props.environmentId;
  const setJoined = useAtomSet(kinJoinedNameAtom);
  const canEdit = useAtomValue(kinClient.profileUpdate.permissionAtom(props.environmentId));
  const { held } = useKinProfiles(joined ? props.environmentId : null, props.orgId);
  const mine = held?.profiles.find((profile) => profile.personId === props.personId) ?? null;
  if (!joined || mine === null) return null;
  if (canEdit && mine.canEdit !== false) {
    return (
      <KinJoinSetupSheet
        environmentId={props.environmentId}
        orgId={props.orgId}
        profile={mine}
        onDone={() => setJoined(null)}
      />
    );
  }
  return (
    <KinJoinedBanner
      name={mine.displayName}
      onKeep={() => setJoined(null)}
      onChange={() => {
        setJoined(null);
        navigation.navigate("KinProfileEdit", {
          environmentId: props.environmentId,
          orgId: props.orgId,
          personId: mine.personId,
        });
      }}
    />
  );
}

/** One line saying what Kin is, on the first Chats screen, until this person dismisses it here. */
function KinWhatKinIs(props: { readonly environmentId: EnvironmentId; readonly personId: string }) {
  const person = kinIntroPersonKey(props.environmentId, props.personId);
  const dismissed = useAtomValue(kinIntroDismissedAtom);
  const dismiss = useAtomSet(dismissKinIntroAtom);
  const [gone, setGone] = useState(false);
  // Right after joining, the joined banner is the one banner; this line waits until it goes.
  const joinedHere = useAtomValue(kinJoinedNameAtom) === props.environmentId;
  // Hidden until the saved answer loads, so a dismissed line never flashes back.
  if (joinedHere || gone || !AsyncResult.isSuccess(dismissed) || dismissed.value.has(person))
    return null;
  return (
    <View className="px-4 pb-2 pt-2">
      <Notice
        icon="info.circle"
        message={KIN_CHATS_INTRO.line}
        dismissLabel={KIN_CHATS_INTRO.dismiss}
        onDismiss={() => {
          setGone(true);
          dismiss(person);
        }}
      />
    </View>
  );
}

/** The list's bar with its "+": a chat with a teammate for everyone; a group or lead by grant. */
function useKinChatsBar(
  target: KinWorkTarget | null,
  bar: Pick<AppBarProps, "onBack" | "actions">,
  canAddLead: boolean,
): AppBarProps {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = target?.environmentId ?? NO_ENVIRONMENT;
  const canAddGroup = useAtomValue(kinClient.groupCreate.permissionAtom(environmentId));
  const canAddTeammate = useAtomValue(kinClient.inviteCreate.permissionAtom(environmentId));
  const base = { title: "Avalon Flow", ...bar };
  if (!target) return base;
  const message = {
    id: "person",
    title: KIN_PEOPLE_CHAT.newChat,
    icon: "bubble.left",
    onPress: () => navigation.navigate("KinPeoplePick", target),
  };
  const items = [message];
  if (canAddGroup)
    items.push({
      id: "group",
      title: gt`New group`,
      icon: "person.2",
      onPress: () => navigation.navigate("KinGroupForm", target),
    });
  if (canAddLead)
    items.push({
      id: "lead",
      title: gt`New agent`,
      icon: "robot",
      onPress: () => navigation.navigate("KinLeadForm", target),
    });
  if (canAddTeammate)
    items.push({
      id: "teammate",
      title: gt`Add teammate`,
      icon: "person.badge.plus",
      onPress: () => navigation.navigate("KinInvite", target),
    });
  const add = { icon: "plus" as const, primary: true };
  return {
    ...base,
    actions: [
      ...(items.length === 1
        ? [{ ...add, accessibilityLabel: message.title, onPress: message.onPress }]
        : []),
      ...(bar.actions ?? []),
    ],
    menus:
      items.length === 1
        ? []
        : [{ ...add, title: gt({ context: "menu: create something new" })`New`, items }],
  };
}

type ChatPull = Pick<
  ScrollViewProps,
  "refreshControl" | "keyboardShouldPersistTaps" | "keyboardDismissMode" | "alwaysBounceVertical"
>;

/** The chat list for one inbox state. Also rendered from fixtures in the component catalog. */
export function KinChatsView(props: {
  readonly searchOrg?: KinOrgId | null;
  readonly header?: AppBarProps;
  readonly onRefresh?: () => void;
  readonly state: KinInboxScreenState;
  readonly directory: KinDirectory;
  readonly onRetry: () => void;
  readonly intro?: ReactNode;
  readonly onNewChat?: () => void;
  /** The owner's way in to what the leads remember, above the chats. */
  readonly memory?: ReactNode;
  /** What an empty list says, for a viewer who can't start chats with agents. */
  readonly empty?: { readonly title: string; readonly detail: string };
  /** Room under the last row for a tab dock drawn over the list. */
  readonly bottomClearance?: number;
  readonly onOpenWaiting: () => void;
  readonly onOpenChat: (chatId: KinChatRowView["chatId"]) => void;
  /** A company with no chats yet starts here: its first agent, the Chief of staff suggested. */
  readonly onCreateFirstAgent?: () => void;
  /** Agents the viewer may message and has no chat with yet, under the chats. */
  readonly agents?: ReadonlyArray<KinNewChatAgent>;
  readonly onOpenAgent?: (agentId: KinAgentId) => void;
  /** The host's team agent, whose chat stays on top; null when off or not read yet. */
  readonly mainAgentId?: KinAgentId | null;
  /** The viewer may message the team agent, so Quick drop can start that chat. */
  readonly mainAgentReachable?: boolean;
  /** Hours after a chat's newest message before a read chat settles; defaults to 12. */
  readonly settleAfterHours?: KinChatsSettleAfterHours;
  /** Which agents are paused; null until the agents list is read. */
  readonly paused?: KinPausedAgents | null;
  readonly spaceWaitsCount?: number;
}) {
  const gt = useGT();
  const { state, onOpenChat } = props;
  const { searchOrg, header, onRefresh } = props;
  const [query, setQuery] = useState("");
  const canSearch = searchOrg != null && state._tag === "ready" && state.inbox.access !== "ended";
  if (!canSearch && query) setQuery("");
  const words = canSearch ? query.trim() : "";
  const pull: ChatPull = {
    alwaysBounceVertical: true,
    keyboardDismissMode: "on-drag",
    keyboardShouldPersistTaps: "handled",
    // The inbox is a live subscription. Its waiting flag stays true between snapshots.
    ...(onRefresh && state._tag === "ready"
      ? { refreshControl: <RefreshControl refreshing={false} onRefresh={onRefresh} /> }
      : {}),
  };
  const inbox = state._tag === "ready" ? state.inbox.value : null;
  const view = inbox === null ? null : selectKinInboxView(inbox);
  const banner = kinWaitingBannerWithSpaces(
    view === null ? null : kinWaitingBannerView(view.waiting, view.waitsFor, inbox?.chats),
    props.spaceWaitsCount ?? 0,
  );
  const rows = view === null ? [] : kinChatListRows(view, props.directory, props.paused ?? null);
  const agents =
    props.agents === undefined ||
    props.agents.length === 0 ||
    props.onOpenAgent === undefined ? null : (
      <KinAgentsToMessage
        agents={props.agents}
        hasChats={rows.length > 0}
        onOpen={props.onOpenAgent}
      />
    );
  const list =
    state._tag !== "ready" || view === null || (!words && view.rows.length === 0) ? (
      <KinScrollView
        {...pull}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: kinTabFoot(props.bottomClearance ?? 0),
          gap: 12,
        }}
      >
        <KinScreenState state={state} onRetry={props.onRetry} loading={<KinChatRowSkeletons />}>
          {() => (
            <>
              {banner === null ? null : (
                <View className="-mx-4">
                  <KinWaitingBanner view={banner} onPress={props.onOpenWaiting} />
                </View>
              )}
              {props.memory == null ? null : <View className="-mx-4">{props.memory}</View>}
              {props.onCreateFirstAgent === undefined ? (
                <EmptyState
                  title={props.empty?.title ?? KIN_CHATS_EMPTY.title}
                  {...(props.onNewChat === undefined
                    ? { detail: props.empty?.detail ?? KIN_CHATS_EMPTY.none }
                    : {
                        detail: gt`Start a chat with a teammate or an agent.`,
                        actionLabel: KIN_PEOPLE_CHAT.newChat,
                        onAction: props.onNewChat,
                      })}
                />
              ) : (
                <EmptyState
                  title={KIN_CHATS_EMPTY.firstAgent}
                  detail={KIN_CHATS_EMPTY.chiefPitch}
                  action={
                    <Button
                      tone="primary"
                      label={KIN_MONEY.createChief}
                      onPress={props.onCreateFirstAgent}
                    />
                  }
                />
              )}
              {props.intro == null ? null : <View className="-mx-4">{props.intro}</View>}
              {agents === null ? null : <View className="-mx-4">{agents}</View>}
            </>
          )}
        </KinScreenState>
      </KinScrollView>
    ) : (
      <KinChatsFoldedList
        pull={pull}
        state={state}
        inbox={view}
        rows={rows}
        filter={words && canSearch ? { words, orgId: searchOrg } : null}
        directory={props.directory}
        mainAgentId={props.mainAgentId ?? null}
        mainAgentReachable={props.mainAgentReachable ?? false}
        settleAfterHours={props.settleAfterHours ?? KIN_CHATS_SETTLE_AFTER_DEFAULT_HOURS}
        bottomClearance={props.bottomClearance ?? 0}
        banner={words ? null : banner}
        memory={words ? null : props.memory}
        agents={words ? null : agents}
        {...(props.onOpenAgent === undefined ? {} : { onOpenAgent: props.onOpenAgent })}
        onOpenWaiting={props.onOpenWaiting}
        onOpenChat={onOpenChat}
      />
    );
  if (!header) return list;
  return (
    <>
      <AppBar
        {...header}
        {...(canSearch
          ? {
              search: {
                placement: "top" as const,
                compactToolbar: false,
                placeholder: gt`Search by chat name`,
                value: query,
                onChangeText: setQuery,
              },
            }
          : {})}
      />
      <ScreenContent surface="screen">{list}</ScreenContent>
    </>
  );
}

type KinChatsItem =
  | {
      readonly type: "section";
      readonly id: "main-desk" | "active-breakouts" | "team-chats";
      readonly title: string;
      readonly quickDrop?: boolean;
    }
  | {
      readonly type: "chat";
      readonly row: KinChatListRow;
      readonly pinnable: boolean;
      readonly status?: KinThreadStatus;
    }
  | { readonly type: "settled"; readonly count: number };

const NOBODY_KEPT: ReadonlySet<KinChatId> = new Set();

/**
 * The chats on top, then one "Settled (N)" line over the rest. Who is up is worked out when the
 * list comes into view (the tab is focused, the app comes back); while it stays in view a row
 * only ever joins the top, so nothing moves from under a finger.
 */
function KinChatsFoldedList(props: {
  readonly pull: ChatPull;
  readonly filter: { readonly words: string; readonly orgId: KinOrgId } | null;
  readonly state: Extract<KinInboxScreenState, { _tag: "ready" }>;
  readonly inbox: Pick<KinInboxView, "rows" | "waitsFor">;
  readonly rows: ReadonlyArray<KinChatListRow>;
  readonly directory: KinDirectory;
  readonly mainAgentId: KinAgentId | null;
  readonly mainAgentReachable: boolean;
  readonly settleAfterHours: KinChatsSettleAfterHours;
  readonly bottomClearance: number;
  readonly banner: ReturnType<typeof kinWaitingBannerView>;
  readonly memory: ReactNode;
  readonly agents: ReactElement | null;
  readonly onOpenAgent?: (agentId: KinAgentId) => void;
  readonly onOpenWaiting: () => void;
  readonly onOpenChat: (chatId: KinChatRowView["chatId"]) => void;
}) {
  const bottomInset = useKinBottomInset();
  const { state, onOpenChat, banner, filter } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const [swipes] = useState(createKinChatSwipeGroup);
  const focused = useIsFocused();
  const active = useAppActive();
  const inView = focused && active;
  const [kept, setKept] = useState(() => ({
    inView: false,
    settleAfterHours: props.settleAfterHours,
    now: kinNowMs(),
    ids: NOBODY_KEPT,
  }));
  const entering = inView && !kept.inView;
  const refold = entering || kept.settleAfterHours !== props.settleAfterHours;
  const foldNow = refold ? kinNowMs() : kept.now;
  const fold = kinChatListFold(props.rows, {
    mainAgentId: props.mainAgentId,
    keptUp: refold ? NOBODY_KEPT : kept.ids,
    now: foldNow,
    settleAfterHours: props.settleAfterHours,
  });
  const keptNext = kinChatsKeptUp(refold ? NOBODY_KEPT : kept.ids, fold.up);
  if (
    inView !== kept.inView ||
    props.settleAfterHours !== kept.settleAfterHours ||
    foldNow !== kept.now ||
    keptNext !== kept.ids
  )
    setKept({ inView, settleAfterHours: props.settleAfterHours, now: foldNow, ids: keptNext });
  const groups = kinChatListGroups(props.rows, props.inbox, nowMs);
  const sections = kinChatListSections(fold, props.mainAgentId);
  const saved = useAtomValue(kinChatsSettledOpenAtom);
  const saveOpen = useAtomSet(setKinChatsSettledOpenAtom);
  const [openNow, setOpenNow] = useState<boolean | null>(null);
  const open = openNow ?? (AsyncResult.isSuccess(saved) && saved.value);
  const chiefRow = sections.mainDesk[0] ?? null;
  const { mainAgentId, onOpenAgent } = props;
  const onQuickDrop =
    chiefRow !== null
      ? () => onOpenChat(chiefRow.chat.chatId)
      : mainAgentId !== null && props.mainAgentReachable && onOpenAgent !== undefined
        ? () => onOpenAgent(mainAgentId)
        : null;
  // Before the first message to the Chief of staff, the desk holds only Quick drop.
  const showMainDesk = sections.mainDesk.length > 0 || onQuickDrop !== null;
  const showSectionHeaders = showMainDesk || sections.activeBreakouts.length > 0;
  const canPin = useAtomValue(kinClient.pin.permissionAtom(state.environmentId));
  const runPin = useAtomCommand(kinClient.pin, KIN_CHATS_PIN.failed);
  const pinOf = (row: KinChatListRow) =>
    canPin
      ? {
          pinned: row.pinnedAt !== null,
          onToggle: () => {
            void runPin({
              environmentId: state.environmentId,
              input: { chatId: row.chat.chatId, pinned: row.pinnedAt === null },
            });
          },
        }
      : undefined;
  const canMarkUnread = useAtomValue(kinClient.markUnread.permissionAtom(state.environmentId));
  const runMarkUnread = useAtomCommand(kinClient.markUnread, KIN_CHATS_UNREAD.failed);
  const markUnreadOf = (row: KinChatListRow) =>
    canMarkUnread && kinChatListRowMarksUnread(row)
      ? () => {
          void runMarkUnread({
            environmentId: state.environmentId,
            input: { chatId: row.chat.chatId },
          });
        }
      : undefined;
  const canMute = useAtomValue(kinClient.mute.permissionAtom(state.environmentId));
  const runMute = useAtomCommand(kinClient.mute, m(KIN_CHAT_COPY.muting));
  const muteOf = (row: KinChatListRow) =>
    canMute
      ? {
          muted: row.view.muted,
          onToggle: () => {
            void runMute({
              environmentId: state.environmentId,
              input: { chatId: row.chat.chatId, muted: !row.view.muted },
            });
          },
        }
      : undefined;
  const chat = (row: KinChatListRow, status?: KinThreadStatus): KinChatsItem => ({
    type: "chat",
    row,
    pinnable: !fold.fixed.has(row.chat.chatId),
    ...(status === undefined ? {} : { status }),
  });
  // Search the same inbox rows, including collapsed conversations, not work records.
  const items: ReadonlyArray<KinChatsItem> = filter
    ? kinChatListMatches(fold, filter.orgId, filter.words).map((row) =>
        chat(row, groups.statuses.get(row)),
      )
    : [
        ...(showMainDesk
          ? [
              {
                type: "section" as const,
                id: "main-desk" as const,
                title: m(KIN_CHATS_SECTIONS.mainDesk),
                quickDrop: onQuickDrop !== null,
              },
              ...sections.mainDesk.map((row) => chat(row, groups.statuses.get(row))),
            ]
          : []),
        ...(sections.activeBreakouts.length === 0
          ? []
          : [
              {
                type: "section" as const,
                id: "active-breakouts" as const,
                title: m(KIN_CHATS_SECTIONS.activeBreakouts),
              },
              ...sections.activeBreakouts.map((row) => chat(row, groups.statuses.get(row))),
            ]),
        ...(sections.teamChats.length === 0
          ? []
          : [
              ...(showSectionHeaders
                ? [
                    {
                      type: "section" as const,
                      id: "team-chats" as const,
                      title: m(KIN_CHATS_SECTIONS.teamChats),
                    },
                  ]
                : []),
              ...sections.teamChats.map((row) => chat(row, groups.statuses.get(row))),
            ]),
        ...(sections.settled.length === 0
          ? []
          : [
              { type: "settled" as const, count: sections.settled.length },
              ...(open ? sections.settled.map((row) => chat(row, groups.statuses.get(row))) : []),
            ]),
      ];
  return (
    <KinChatSwipeGroupContext value={swipes}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        {...props.pull}
        onScrollBeginDrag={swipes.closeOpen}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: 4,
          paddingBottom: kinTabFoot(props.bottomClearance) + bottomInset,
        }}
        data={items}
        ListEmptyComponent={
          filter ? (
            <EmptyState
              variant="plain"
              title={gt`No matching chats`}
              detail={gt`Try another name.`}
            />
          ) : null
        }
        ListFooterComponent={
          filter ? (
            <ListActionRow
              icon="magnifyingglass"
              label={gt`Search everywhere for “${{ words: filter.words }}”`}
              onPress={() =>
                navigation.navigate("KinSearch", {
                  environmentId: state.environmentId,
                  orgId: filter.orgId,
                  text: filter.words,
                })
              }
            />
          ) : (
            props.agents
          )
        }
        keyExtractor={(item) =>
          item.type === "chat"
            ? item.row.chat.chatId
            : item.type === "section"
              ? `section:${item.id}`
              : "settled"
        }
        getItemType={(item) => item.type}
        estimatedItemSize={64}
        recycleItems
        renderItem={({ item, index }) => {
          if (item.type === "section")
            return (
              <View className="flex-row items-center justify-between gap-2 px-5 pb-0.5 pt-2">
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {item.title}
                </Text>
                {item.quickDrop && onQuickDrop !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={m(KIN_CHATS_SECTIONS.quickDropLabel)}
                    onPress={onQuickDrop}
                    className="min-h-[44px] justify-center px-1 active:opacity-60"
                  >
                    <View className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1">
                      <SymbolView
                        name="tray.and.arrow.down"
                        size={12}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                        {m(KIN_CHATS_SECTIONS.quickDrop)}
                      </Text>
                    </View>
                  </Pressable>
                ) : null}
              </View>
            );
          if (item.type === "settled")
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                className="min-h-[48px] justify-center gap-1 px-5 py-2 active:opacity-60"
                onPress={() => {
                  setOpenNow(!open);
                  saveOpen(!open);
                }}
              >
                <View className="flex-row items-center gap-2">
                  <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted">{gt`Settled`}</Text>
                  <Text className="text-xs tabular-nums text-foreground-muted">{item.count}</Text>
                  <SymbolView
                    name={open ? "chevron.up" : "chevron.down"}
                    size={12}
                    tintColorClassName="accent-icon-muted"
                  />
                </View>
                <Text textRole="caption" className="text-foreground-muted">
                  {m(kinChatsSettledLine(props.settleAfterHours))}
                </Text>
              </Pressable>
            );
          const pin = item.pinnable ? pinOf(item.row) : undefined;
          const onMarkUnread = markUnreadOf(item.row);
          const mute = muteOf(item.row);
          return (
            <>
              {item.row.company ? (
                <KinCompanyChatRow
                  row={item.row}
                  environmentId={state.environmentId}
                  me={props.directory.me}
                  onPress={() => onOpenChat(item.row.chat.chatId)}
                  {...(item.status === undefined ? {} : { status: item.status })}
                  {...(mute === undefined ? {} : { mute })}
                />
              ) : (
                <KinListChatRow
                  row={item.row}
                  environmentId={state.environmentId}
                  onPress={() => onOpenChat(item.row.chat.chatId)}
                  {...(item.status === undefined ? {} : { status: item.status })}
                  {...(pin === undefined ? {} : { pin })}
                  {...(onMarkUnread === undefined ? {} : { onMarkUnread })}
                  {...(mute === undefined ? {} : { mute })}
                />
              )}
              {items[index + 1]?.type === "chat" ? (
                <View className="ml-5 h-px bg-border-subtle" />
              ) : null}
            </>
          );
        }}
        ListHeaderComponent={
          <>
            <KinInboxNotice state={state} className="px-4 pb-2 pt-2" />
            {banner === null ? null : (
              <>
                <KinWaitingBanner view={banner} onPress={props.onOpenWaiting} />
                <View className="ml-5 h-px bg-border-subtle" />
              </>
            )}
            {props.memory}
          </>
        }
      />
    </KinChatSwipeGroupContext>
  );
}

/** Agents not yet talked to, tucked behind a quiet disclosure once chats exist. */
function KinAgentsToMessage(props: {
  readonly agents: ReadonlyArray<KinNewChatAgent>;
  readonly hasChats: boolean;
  readonly onOpen: (agentId: KinAgentId) => void;
}) {
  const gt = useGT();
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? !props.hasChats;
  return (
    <View className="pt-2">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="min-h-[44px] flex-row items-center gap-2 px-5 py-2 active:opacity-60"
        onPress={() => setToggled(!open)}
      >
        <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted">
          {KIN_CHATS_AGENTS_TITLE}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted">{props.agents.length}</Text>
        <SymbolView
          name={open ? "chevron.up" : "chevron.down"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {open ? (
        <View>
          {props.agents.map((agent, index) => (
            <View key={agent.agentId}>
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={gt`Message ${{ name: agent.name }}`}
                onPress={() => props.onOpen(agent.agentId)}
                className="min-h-14 flex-row items-center gap-3 px-5 py-2.5"
              >
                <KinAvatar avatar={kinAgentAvatar(agent.agentId)} size="regular" />
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text
                    textRole="body"
                    numberOfLines={1}
                    className="font-t3-medium text-foreground"
                  >
                    {agent.name}
                  </Text>
                  {agent.intro === null ? null : (
                    <Text textRole="footnote" numberOfLines={1} className="text-foreground-muted">
                      {agent.intro}
                    </Text>
                  )}
                </View>
              </RowPressable>
              {index === props.agents.length - 1 ? null : (
                <View className="ml-5 h-px bg-border-subtle" />
              )}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** A row's time as T3's RelativeTime words it ("5m"), shown and spoken; one timer per row. */
function useKinRowTime(sentAt: string | null): string | null {
  const messages = useMessages();
  const subscribe = (onChange: () => void) => {
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const delayMs = sentAt === null ? null : msUntilRelativeTimeChange(sentAt);
      if (delayMs === null) return;
      cancel = scheduleKinBounded({ delayMs, maxRuns: 1 }, () => {
        onChange();
        schedule();
      });
    };
    schedule();
    return () => cancel?.();
  };
  const read = () => (sentAt === null ? null : relativeTime(sentAt, Date.now(), messages));
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The unsent draft a row shows in its last line, and says: not on a retired agent's chat, which
 * takes no messages, nor where messages kept waiting to send already stand in for that line.
 */
function useKinDraftShown(row: KinChatListRow, waiting: string | null, typed: string | null) {
  const m = useMessages();
  const line = row.retired || waiting !== null ? null : typed;
  return { line, said: line === null ? null : `${m(KIN_CHATS_DRAFT)}: ${line}` };
}

/** A chat's row; what this phone keeps waiting to send there stands in for its last line. */
function KinListChatRow(props: {
  readonly row: KinChatListRow;
  readonly environmentId: EnvironmentId;
  readonly onPress: () => void;
  readonly status?: KinThreadStatus;
  readonly pin?: { readonly pinned: boolean; readonly onToggle: () => void };
  readonly onMarkUnread?: () => void;
  readonly mute?: KinChatRowMute;
}) {
  const waiting = useKinWaitingCount(kinWaiting, {
    environmentId: props.environmentId,
    chatId: props.row.chat.chatId,
  });
  const time = useKinRowTime(props.row.view.sentAt);
  const typed = useKinChatDraftLine(
    props.environmentId,
    props.row.chat.orgId,
    props.row.chat.chatId,
  );
  const draft = useKinDraftShown(props.row, waiting, typed);
  const label = kinChatListRowLabel(props.row, () => time ?? "", draft.said);
  return (
    <KinChatRow
      row={props.row}
      time={time}
      waiting={waiting}
      draft={draft.line}
      accessibilityLabel={waiting === null ? label : `${label}, ${waiting}`}
      onPress={props.onPress}
      {...(props.status === undefined ? {} : { status: props.status })}
      {...(props.pin === undefined ? {} : { pin: props.pin })}
      {...(props.onMarkUnread === undefined ? {} : { onMarkUnread: props.onMarkUnread })}
      {...(props.mute === undefined ? {} : { mute: props.mute })}
    />
  );
}

/** The company chat's row, with who is in it under its last line. */
function KinCompanyChatRow(props: {
  readonly row: KinChatListRow;
  readonly environmentId: EnvironmentId;
  readonly me: ReadonlySet<string>;
  readonly onPress: () => void;
  readonly status?: KinThreadStatus;
  readonly mute?: KinChatRowMute;
}) {
  const members = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        kinClient.chatMembers({
          environmentId: props.environmentId,
          input: { chatId: props.row.chat.chatId },
        }),
      ),
    ),
  )?.members;
  const roomLine = members === undefined ? null : kinRoomLine(members, props.me);
  const time = useKinRowTime(props.row.view.sentAt);
  const typed = useKinChatDraftLine(
    props.environmentId,
    props.row.chat.orgId,
    props.row.chat.chatId,
  );
  const draft = useKinDraftShown(props.row, null, typed);
  return (
    <KinChatRow
      row={props.row}
      time={time}
      roomLine={roomLine}
      draft={draft.line}
      accessibilityLabel={[kinChatListRowLabel(props.row, () => time ?? "", draft.said), roomLine]
        .filter((part) => part !== null)
        .join(" ")}
      onPress={props.onPress}
      {...(props.status === undefined ? {} : { status: props.status })}
      {...(props.mute === undefined ? {} : { mute: props.mute })}
    />
  );
}
