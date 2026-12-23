import { avalonReachableMainAgent } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  formatCompactRelativeTime,
  msUntilRelativeTimeChange,
} from "@t3tools/client-runtime/relative-time";
import type { AvalonNewChatAgent } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  EnvironmentId,
  AVALON_CHATS_SETTLE_AFTER_DEFAULT_HOURS,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonChatsSettleAfterHours,
  type AvalonLeadsListResult,
  type AvalonOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { Pressable, View, type ScrollViewProps } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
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
import { AvalonJoinedBanner } from "./components/AvalonJoinedBanner";
import { AvalonJoinSetupSheet } from "./components/AvalonJoinSetupSheet";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAppActive } from "../../lib/appState";
import { AVALON_ONLY } from "../../lib/avalonOnly";
import { useAtomCommand } from "../../state/use-atom-command";
import { SymbolView } from "../../components/ui/AppSymbol";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { AvalonMemoryEntry } from "./AvalonMemoryScreen";
import { AvalonOnboardingCard } from "./AvalonOnboardingCard";
import { AvalonTeamEntry } from "./AvalonTeamScreen";
import { AvalonPlaceEntries } from "./components/AvalonPlaceEntries";
import { AvalonAvatar } from "./components/AvalonAvatar";
import {
  AvalonChatRow,
  AvalonChatRowSkeletons,
  type AvalonChatRowMute,
} from "./components/AvalonChatRow";
import {
  createAvalonChatSwipeGroup,
  AvalonChatSwipeGroupContext,
} from "./components/AvalonChatSwipe";
import { AvalonInboxNotice, AvalonScreenState } from "./components/AvalonScreenState";
import { AvalonWaitingBanner } from "./components/AvalonWaitingBanner";
import {
  avalonChatWaitingMessage,
  selectAvalonInboxView,
  type AvalonInboxView,
  type AvalonThreadStatus,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import {
  avalonPausedAgents,
  type AvalonPausedAgents,
} from "@t3tools/client-runtime/avalon/avalonStop";
import {
  avalonChatListAgents,
  avalonChatListFold,
  avalonChatListGroups,
  avalonChatListMatches,
  avalonChatListRowLabel,
  avalonChatListRows,
  avalonChatListSections,
  avalonChatsKeptUp,
  avalonChatsSettleAfterHours,
  avalonRoomLine,
  AVALON_CHATS_PIN,
  AVALON_CHATS_SECTIONS,
  AVALON_CHATS_UNREAD,
  avalonChatListRowMarksUnread,
  avalonChatsSettledLine,
  AVALON_CHATS_DRAFT,
  type AvalonChatListRow,
  AVALON_CHATS_AGENTS_TITLE,
  AVALON_CHATS_EMPTY,
  AVALON_CHATS_INTRO,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  avalonDirectory,
  avalonWaitingBannerView,
  type AvalonChatRowView,
  type AvalonDirectory,
  type AvalonInboxScreenState,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useNowMinuteMs } from "../../lib/clock";
import { avalonClient } from "./state/avalonClient";
import { avalonWaiting } from "./state/avalonWaiting";
import { useAvalonWaitingCount } from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import {
  dismissAvalonIntroAtom,
  avalonIntroDismissedAtom,
  avalonIntroPersonKey,
} from "./state/avalonIntroDismissed";
import {
  avalonChatsSettledOpenAtom,
  setAvalonChatsSettledOpenAtom,
} from "./state/avalonChatsSettledOpen";
import { avalonJoinedNameAtom } from "./state/avalonJoin";
import {
  avalonOpenSpaceWaitCount,
  avalonWaitingBannerWithSpaces,
} from "@t3tools/client-runtime/avalon/engine/waits";
import { useAvalonOpenAgentChat } from "./state/useAvalonOpenChat";
import { useAvalonInboxShown, useAvalonOpen } from "./state/useAvalonAttention";
import { useAvalonInboxAt } from "./state/useAvalonInbox";
import { useAvalonChatDraftLine } from "./state/useAvalonChatDraftLine";
import { useAvalonHost, useAvalonHostAt } from "./state/useAvalonHost";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import { avalonTabFoot, useAvalonTab } from "./components/AvalonTab";

const NO_ENVIRONMENT = EnvironmentId.make("avalon:none");

type LeadsResult = AsyncResult.AsyncResult<AvalonLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);

/** The Avalon list as a page over coding threads: opening and leaving it is the switch between them. */
export function AvalonChatsScreen() {
  const navigation = useNavigation();
  return <AvalonChatsList onBack={() => navigation.goBack()} />;
}

export function AvalonCompanyChatsScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly orgId: AvalonOrgId }>) {
  const navigation = useNavigation();
  const host = useAvalonHostAt(route.params.environmentId);
  return (
    <AvalonChatsForHost
      host={host._tag === "unpaired" ? { _tag: "none" } : host}
      company={route.params.orgId}
      onBack={() => navigation.goBack()}
    />
  );
}

type AvalonChatsListProps = Pick<AppBarProps, "onBack" | "actions"> & {
  readonly empty?: { readonly title: string; readonly detail: string };
  readonly bottomClearance?: number;
};

/** The chat list under its own bar: a page over coding threads, or the first tab of the Avalon home. */
export function AvalonChatsList(props: AvalonChatsListProps) {
  return <AvalonChatsForHost {...props} host={useAvalonHost()} />;
}

function AvalonChatsForHost({
  host,
  company,
  empty,
  bottomClearance = 0,
  ...bar
}: AvalonChatsListProps & { readonly host: AvalonHost; readonly company?: AvalonOrgId }) {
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
  const { state: inbox, retry, reread } = useAvalonInboxAt(host);
  const visible: AvalonInboxScreenState =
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
  const state = useAvalonInboxShown(
    visible,
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null,
  );
  const { held: profiles } = useAvalonProfiles(
    host._tag === "host" ? host.environmentId : null,
    orgId,
  );
  const myProfile = profiles?.profiles.find((profile) => profile.personId === myPersonId) ?? null;
  const settleAfterHours = avalonChatsSettleAfterHours(myProfile);
  const newLeadAt =
    state._tag === "ready" && orgId !== null ? { environmentId: state.environmentId, orgId } : null;
  const canSearch = useAtomValue(
    avalonClient.search.permissionAtom(newLeadAt?.environmentId ?? NO_ENVIRONMENT),
  );
  const canAddLead = useAtomValue(
    avalonClient.leadCreate.permissionAtom(newLeadAt?.environmentId ?? NO_ENVIRONMENT),
  );
  // Who may message whom is the host's rule; it lists them, and a failed read lists none.
  const leadsResult = useAtomValue(
    newLeadAt === null
      ? noLeadsAtom
      : avalonClient.leads({
          environmentId: newLeadAt.environmentId,
          input: { orgId: newLeadAt.orgId },
        }),
  );
  const leads = leadsResult === null ? null : Option.getOrNull(AsyncResult.value(leadsResult));
  const agents =
    state._tag === "ready" && leads !== null
      ? avalonChatListAgents(state.inbox.value.chats, leads, avalonDirectory(host).me)
      : [];
  const openAgentChat = useAvalonOpenAgentChat();
  const docked = useAvalonTab() !== null;
  const jumpedWaiting = useRef(new Map<string, string>());
  const openTarget =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const spaceWaitsCount = avalonOpenSpaceWaitCount(useAvalonOpen(openTarget));
  const header = useAvalonChatsBar(newLeadAt, bar, canAddLead);
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonChatsView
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
        directory={avalonDirectory(host)}
        onRetry={retry}
        bottomClearance={bottomClearance}
        {...(empty === undefined ? {} : { empty })}
        mainAgentId={leads?.teamAgentId ?? null}
        mainAgentReachable={avalonReachableMainAgent(leads) !== null}
        settleAfterHours={settleAfterHours}
        paused={leads === null ? null : avalonPausedAgents(leads.leads)}
        agents={agents}
        onOpenAgent={(agentId) => {
          if (newLeadAt === null) return;
          void openAgentChat(newLeadAt.environmentId, newLeadAt.orgId, agentId).then((problem) => {
            if (problem !== null) Dialog.alert(problem);
          });
        }}
        intro={
          state._tag === "ready" && myPersonId !== null ? (
            <AvalonWhatAvalonIs environmentId={state.environmentId} personId={myPersonId} />
          ) : null
        }
        memory={
          <>
            {state._tag === "ready" && orgId !== null && myPersonId !== null ? (
              <AvalonJoinedName
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
            {state._tag === "ready" && orgId !== null && myPersonId !== null ? (
              <AvalonOnboardingCard
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
            {newLeadAt === null || !(AVALON_ONLY || docked) ? null : (
              <AvalonMemoryEntry
                environmentId={newLeadAt.environmentId}
                orgId={newLeadAt.orgId}
                waitingOnly
              />
            )}
            {
              // Where Avalon is the whole app, or a dock is drawn under the list, these are
              // Settings pages and tabs, and the list is chats.
              newLeadAt === null || AVALON_ONLY || docked ? null : (
                <>
                  <AvalonPlaceEntries
                    environmentId={newLeadAt.environmentId}
                    orgId={newLeadAt.orgId}
                  />
                  <AvalonMemoryEntry
                    environmentId={newLeadAt.environmentId}
                    orgId={newLeadAt.orgId}
                  />
                  <AvalonTeamEntry
                    environmentId={newLeadAt.environmentId}
                    orgId={newLeadAt.orgId}
                  />
                </>
              )
            }
          </>
        }
        {...(newLeadAt === null
          ? {}
          : { onNewChat: () => navigation.navigate("AvalonPeoplePick", newLeadAt) })}
        {...(newLeadAt === null || !canAddLead
          ? {}
          : {
              onCreateFirstAgent: () =>
                navigation.navigate("AvalonLeadForm", { ...newLeadAt, suggest: "chief" }),
            })}
        onOpenWaiting={() => navigation.navigate("AvalonWaiting")}
        onOpenChat={(chatId) => {
          if (state._tag !== "ready") return;
          const chat = state.inbox.value.chats.find((held) => held.chatId === chatId);
          if (chat === undefined) return;
          const waiting = avalonChatWaitingMessage(state.inbox.value.waiting, chat);
          // Land on the oldest waiting card the first time; repeat opens go to the bottom.
          const key = String(chatId);
          const message =
            waiting === null
              ? (jumpedWaiting.current.delete(key), null)
              : jumpedWaiting.current.get(key) === waiting
                ? null
                : (jumpedWaiting.current.set(key, waiting), waiting);
          navigation.navigate("AvalonChat", {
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
function AvalonJoinedName(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: string;
}) {
  const navigation = useNavigation();
  // Only on the computer just joined: elsewhere this person may go by another name.
  const joined = useAtomValue(avalonJoinedNameAtom) === props.environmentId;
  const setJoined = useAtomSet(avalonJoinedNameAtom);
  const canEdit = useAtomValue(avalonClient.profileUpdate.permissionAtom(props.environmentId));
  const { held } = useAvalonProfiles(joined ? props.environmentId : null, props.orgId);
  const mine = held?.profiles.find((profile) => profile.personId === props.personId) ?? null;
  if (!joined || mine === null) return null;
  if (canEdit && mine.canEdit !== false) {
    return (
      <AvalonJoinSetupSheet
        environmentId={props.environmentId}
        orgId={props.orgId}
        profile={mine}
        onDone={() => setJoined(null)}
      />
    );
  }
  return (
    <AvalonJoinedBanner
      name={mine.displayName}
      onKeep={() => setJoined(null)}
      onChange={() => {
        setJoined(null);
        navigation.navigate("AvalonProfileEdit", {
          environmentId: props.environmentId,
          orgId: props.orgId,
          personId: mine.personId,
        });
      }}
    />
  );
}

/** One line saying what Avalon is, on the first Chats screen, until this person dismisses it here. */
function AvalonWhatAvalonIs(props: {
  readonly environmentId: EnvironmentId;
  readonly personId: string;
}) {
  const person = avalonIntroPersonKey(props.environmentId, props.personId);
  const dismissed = useAtomValue(avalonIntroDismissedAtom);
  const dismiss = useAtomSet(dismissAvalonIntroAtom);
  const [gone, setGone] = useState(false);
  // Right after joining, the joined banner is the one banner; this line waits until it goes.
  const joinedHere = useAtomValue(avalonJoinedNameAtom) === props.environmentId;
  // Hidden until the saved answer loads, so a dismissed line never flashes back.
  if (joinedHere || gone || !AsyncResult.isSuccess(dismissed) || dismissed.value.has(person))
    return null;
  return (
    <View className="px-4 pb-2 pt-2">
      <Notice
        icon="info.circle"
        message={AVALON_CHATS_INTRO.line}
        dismissLabel={AVALON_CHATS_INTRO.dismiss}
        onDismiss={() => {
          setGone(true);
          dismiss(person);
        }}
      />
    </View>
  );
}

/** The list's bar with its "+": a chat with a teammate for everyone; a group or lead by grant. */
function useAvalonChatsBar(
  target: AvalonWorkTarget | null,
  bar: Pick<AppBarProps, "onBack" | "actions">,
  canAddLead: boolean,
): AppBarProps {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = target?.environmentId ?? NO_ENVIRONMENT;
  const canAddGroup = useAtomValue(avalonClient.groupCreate.permissionAtom(environmentId));
  const canAddTeammate = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const base = { title: "Avalon Flow", ...bar };
  if (!target) return base;
  const message = {
    id: "person",
    title: AVALON_PEOPLE_CHAT.newChat,
    icon: "bubble.left",
    onPress: () => navigation.navigate("AvalonPeoplePick", target),
  };
  const items = [message];
  if (canAddGroup)
    items.push({
      id: "group",
      title: gt`New group`,
      icon: "person.2",
      onPress: () => navigation.navigate("AvalonGroupForm", target),
    });
  if (canAddLead)
    items.push({
      id: "lead",
      title: gt`New agent`,
      icon: "robot",
      onPress: () => navigation.navigate("AvalonLeadForm", target),
    });
  if (canAddTeammate)
    items.push({
      id: "teammate",
      title: gt`Add teammate`,
      icon: "person.badge.plus",
      onPress: () => navigation.navigate("AvalonInvite", target),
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
export function AvalonChatsView(props: {
  readonly searchOrg?: AvalonOrgId | null;
  readonly header?: AppBarProps;
  readonly onRefresh?: () => void;
  readonly state: AvalonInboxScreenState;
  readonly directory: AvalonDirectory;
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
  readonly onOpenChat: (chatId: AvalonChatRowView["chatId"]) => void;
  /** A company with no chats yet starts here: its first agent, the Chief of staff suggested. */
  readonly onCreateFirstAgent?: () => void;
  /** Agents the viewer may message and has no chat with yet, under the chats. */
  readonly agents?: ReadonlyArray<AvalonNewChatAgent>;
  readonly onOpenAgent?: (agentId: AvalonAgentId) => void;
  /** The host's team agent, whose chat stays on top; null when off or not read yet. */
  readonly mainAgentId?: AvalonAgentId | null;
  /** The viewer may message the team agent, so Quick drop can start that chat. */
  readonly mainAgentReachable?: boolean;
  /** Hours after a chat's newest message before a read chat settles; defaults to 12. */
  readonly settleAfterHours?: AvalonChatsSettleAfterHours;
  /** Which agents are paused; null until the agents list is read. */
  readonly paused?: AvalonPausedAgents | null;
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
  const view = inbox === null ? null : selectAvalonInboxView(inbox);
  const banner = avalonWaitingBannerWithSpaces(
    view === null ? null : avalonWaitingBannerView(view.waiting, view.waitsFor, inbox?.chats),
    props.spaceWaitsCount ?? 0,
  );
  const rows = view === null ? [] : avalonChatListRows(view, props.directory, props.paused ?? null);
  const agents =
    props.agents === undefined ||
    props.agents.length === 0 ||
    props.onOpenAgent === undefined ? null : (
      <AvalonAgentsToMessage
        agents={props.agents}
        hasChats={rows.length > 0}
        onOpen={props.onOpenAgent}
      />
    );
  const list =
    state._tag !== "ready" || view === null || (!words && view.rows.length === 0) ? (
      <AvalonScrollView
        {...pull}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: avalonTabFoot(props.bottomClearance ?? 0),
          gap: 12,
        }}
      >
        <AvalonScreenState
          state={state}
          onRetry={props.onRetry}
          loading={<AvalonChatRowSkeletons />}
        >
          {() => (
            <>
              {banner === null ? null : (
                <View className="-mx-4">
                  <AvalonWaitingBanner view={banner} onPress={props.onOpenWaiting} />
                </View>
              )}
              {props.memory == null ? null : <View className="-mx-4">{props.memory}</View>}
              {props.onCreateFirstAgent === undefined ? (
                <EmptyState
                  title={props.empty?.title ?? AVALON_CHATS_EMPTY.title}
                  {...(props.onNewChat === undefined
                    ? { detail: props.empty?.detail ?? AVALON_CHATS_EMPTY.none }
                    : {
                        detail: gt`Start a chat with a teammate or an agent.`,
                        actionLabel: AVALON_PEOPLE_CHAT.newChat,
                        onAction: props.onNewChat,
                      })}
                />
              ) : (
                <EmptyState
                  title={AVALON_CHATS_EMPTY.firstAgent}
                  detail={AVALON_CHATS_EMPTY.chiefPitch}
                  action={
                    <Button
                      tone="primary"
                      label={AVALON_MONEY.createChief}
                      onPress={props.onCreateFirstAgent}
                    />
                  }
                />
              )}
              {props.intro == null ? null : <View className="-mx-4">{props.intro}</View>}
              {agents === null ? null : <View className="-mx-4">{agents}</View>}
            </>
          )}
        </AvalonScreenState>
      </AvalonScrollView>
    ) : (
      <AvalonChatsFoldedList
        pull={pull}
        state={state}
        inbox={view}
        rows={rows}
        filter={words && canSearch ? { words, orgId: searchOrg } : null}
        directory={props.directory}
        mainAgentId={props.mainAgentId ?? null}
        mainAgentReachable={props.mainAgentReachable ?? false}
        settleAfterHours={props.settleAfterHours ?? AVALON_CHATS_SETTLE_AFTER_DEFAULT_HOURS}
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

type AvalonChatsItem =
  | {
      readonly type: "section";
      readonly id: "main-desk" | "active-breakouts" | "team-chats";
      readonly title: string;
      readonly quickDrop?: boolean;
    }
  | {
      readonly type: "chat";
      readonly row: AvalonChatListRow;
      readonly pinnable: boolean;
      readonly status?: AvalonThreadStatus;
    }
  | { readonly type: "settled"; readonly count: number };

const NOBODY_KEPT: ReadonlySet<AvalonChatId> = new Set();

/**
 * The chats on top, then one "Settled (N)" line over the rest. Who is up is worked out when the
 * list comes into view (the tab is focused, the app comes back); while it stays in view a row
 * only ever joins the top, so nothing moves from under a finger.
 */
function AvalonChatsFoldedList(props: {
  readonly pull: ChatPull;
  readonly filter: { readonly words: string; readonly orgId: AvalonOrgId } | null;
  readonly state: Extract<AvalonInboxScreenState, { _tag: "ready" }>;
  readonly inbox: Pick<AvalonInboxView, "rows" | "waitsFor">;
  readonly rows: ReadonlyArray<AvalonChatListRow>;
  readonly directory: AvalonDirectory;
  readonly mainAgentId: AvalonAgentId | null;
  readonly mainAgentReachable: boolean;
  readonly settleAfterHours: AvalonChatsSettleAfterHours;
  readonly bottomClearance: number;
  readonly banner: ReturnType<typeof avalonWaitingBannerView>;
  readonly memory: ReactNode;
  readonly agents: ReactElement | null;
  readonly onOpenAgent?: (agentId: AvalonAgentId) => void;
  readonly onOpenWaiting: () => void;
  readonly onOpenChat: (chatId: AvalonChatRowView["chatId"]) => void;
}) {
  const bottomInset = useAvalonBottomInset();
  const { state, onOpenChat, banner, filter } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const [swipes] = useState(createAvalonChatSwipeGroup);
  const focused = useIsFocused();
  const active = useAppActive();
  const inView = focused && active;
  const [kept, setKept] = useState(() => ({
    inView: false,
    settleAfterHours: props.settleAfterHours,
    now: avalonNowMs(),
    ids: NOBODY_KEPT,
  }));
  const entering = inView && !kept.inView;
  const refold = entering || kept.settleAfterHours !== props.settleAfterHours;
  const foldNow = refold ? avalonNowMs() : kept.now;
  const fold = avalonChatListFold(props.rows, {
    mainAgentId: props.mainAgentId,
    keptUp: refold ? NOBODY_KEPT : kept.ids,
    now: foldNow,
    settleAfterHours: props.settleAfterHours,
  });
  const keptNext = avalonChatsKeptUp(refold ? NOBODY_KEPT : kept.ids, fold.up);
  if (
    inView !== kept.inView ||
    props.settleAfterHours !== kept.settleAfterHours ||
    foldNow !== kept.now ||
    keptNext !== kept.ids
  )
    setKept({ inView, settleAfterHours: props.settleAfterHours, now: foldNow, ids: keptNext });
  const groups = avalonChatListGroups(props.rows, props.inbox, nowMs);
  const sections = avalonChatListSections(fold, props.mainAgentId);
  const saved = useAtomValue(avalonChatsSettledOpenAtom);
  const saveOpen = useAtomSet(setAvalonChatsSettledOpenAtom);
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
  const canPin = useAtomValue(avalonClient.pin.permissionAtom(state.environmentId));
  const runPin = useAtomCommand(avalonClient.pin, AVALON_CHATS_PIN.failed);
  const pinOf = (row: AvalonChatListRow) =>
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
  const canMarkUnread = useAtomValue(avalonClient.markUnread.permissionAtom(state.environmentId));
  const runMarkUnread = useAtomCommand(avalonClient.markUnread, AVALON_CHATS_UNREAD.failed);
  const markUnreadOf = (row: AvalonChatListRow) =>
    canMarkUnread && avalonChatListRowMarksUnread(row)
      ? () => {
          void runMarkUnread({
            environmentId: state.environmentId,
            input: { chatId: row.chat.chatId },
          });
        }
      : undefined;
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(state.environmentId));
  const runMute = useAtomCommand(avalonClient.mute, m(AVALON_CHAT_COPY.muting));
  const muteOf = (row: AvalonChatListRow) =>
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
  const chat = (row: AvalonChatListRow, status?: AvalonThreadStatus): AvalonChatsItem => ({
    type: "chat",
    row,
    pinnable: !fold.fixed.has(row.chat.chatId),
    ...(status === undefined ? {} : { status }),
  });
  // Search the same inbox rows, including collapsed conversations, not work records.
  const items: ReadonlyArray<AvalonChatsItem> = filter
    ? avalonChatListMatches(fold, filter.orgId, filter.words).map((row) =>
        chat(row, groups.statuses.get(row)),
      )
    : [
        ...(showMainDesk
          ? [
              {
                type: "section" as const,
                id: "main-desk" as const,
                title: m(AVALON_CHATS_SECTIONS.mainDesk),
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
                title: m(AVALON_CHATS_SECTIONS.activeBreakouts),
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
                      title: m(AVALON_CHATS_SECTIONS.teamChats),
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
    <AvalonChatSwipeGroupContext value={swipes}>
      <LegendList
        renderScrollComponent={NativeScrollView}
        {...props.pull}
        onScrollBeginDrag={swipes.closeOpen}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: 4,
          paddingBottom: avalonTabFoot(props.bottomClearance) + bottomInset,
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
                navigation.navigate("AvalonSearch", {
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
                    accessibilityLabel={m(AVALON_CHATS_SECTIONS.quickDropLabel)}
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
                        {m(AVALON_CHATS_SECTIONS.quickDrop)}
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
                  {m(avalonChatsSettledLine(props.settleAfterHours))}
                </Text>
              </Pressable>
            );
          const pin = item.pinnable ? pinOf(item.row) : undefined;
          const onMarkUnread = markUnreadOf(item.row);
          const mute = muteOf(item.row);
          return (
            <>
              {item.row.company ? (
                <AvalonCompanyChatRow
                  row={item.row}
                  environmentId={state.environmentId}
                  me={props.directory.me}
                  onPress={() => onOpenChat(item.row.chat.chatId)}
                  {...(item.status === undefined ? {} : { status: item.status })}
                  {...(mute === undefined ? {} : { mute })}
                />
              ) : (
                <AvalonListChatRow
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
            <AvalonInboxNotice state={state} className="px-4 pb-2 pt-2" />
            {banner === null ? null : (
              <>
                <AvalonWaitingBanner view={banner} onPress={props.onOpenWaiting} />
                <View className="ml-5 h-px bg-border-subtle" />
              </>
            )}
            {props.memory}
          </>
        }
      />
    </AvalonChatSwipeGroupContext>
  );
}

/** Agents not yet talked to, tucked behind a quiet disclosure once chats exist. */
function AvalonAgentsToMessage(props: {
  readonly agents: ReadonlyArray<AvalonNewChatAgent>;
  readonly hasChats: boolean;
  readonly onOpen: (agentId: AvalonAgentId) => void;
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
          {AVALON_CHATS_AGENTS_TITLE}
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
                <AvalonAvatar avatar={avalonAgentAvatar(agent.agentId)} size="regular" />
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
function useAvalonRowTime(sentAt: string | null): string | null {
  const messages = useMessages();
  const subscribe = (onChange: () => void) => {
    let cancel: (() => void) | undefined;
    const schedule = () => {
      const delayMs = sentAt === null ? null : msUntilRelativeTimeChange(sentAt);
      if (delayMs === null) return;
      cancel = scheduleAvalonBounded({ delayMs, maxRuns: 1 }, () => {
        onChange();
        schedule();
      });
    };
    schedule();
    return () => cancel?.();
  };
  const read = () => (sentAt === null ? null : formatCompactRelativeTime(sentAt, messages));
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * The unsent draft a row shows in its last line, and says: not on a retired agent's chat, which
 * takes no messages, nor where messages kept waiting to send already stand in for that line.
 */
function useAvalonDraftShown(row: AvalonChatListRow, waiting: string | null, typed: string | null) {
  const m = useMessages();
  const line = row.retired || waiting !== null ? null : typed;
  return { line, said: line === null ? null : `${m(AVALON_CHATS_DRAFT)}: ${line}` };
}

/** A chat's row; what this phone keeps waiting to send there stands in for its last line. */
function AvalonListChatRow(props: {
  readonly row: AvalonChatListRow;
  readonly environmentId: EnvironmentId;
  readonly onPress: () => void;
  readonly status?: AvalonThreadStatus;
  readonly pin?: { readonly pinned: boolean; readonly onToggle: () => void };
  readonly onMarkUnread?: () => void;
  readonly mute?: AvalonChatRowMute;
}) {
  const waiting = useAvalonWaitingCount(avalonWaiting, {
    environmentId: props.environmentId,
    chatId: props.row.chat.chatId,
  });
  const time = useAvalonRowTime(props.row.view.sentAt);
  const typed = useAvalonChatDraftLine(
    props.environmentId,
    props.row.chat.orgId,
    props.row.chat.chatId,
  );
  const draft = useAvalonDraftShown(props.row, waiting, typed);
  const label = avalonChatListRowLabel(props.row, () => time ?? "", draft.said);
  return (
    <AvalonChatRow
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
function AvalonCompanyChatRow(props: {
  readonly row: AvalonChatListRow;
  readonly environmentId: EnvironmentId;
  readonly me: ReadonlySet<string>;
  readonly onPress: () => void;
  readonly status?: AvalonThreadStatus;
  readonly mute?: AvalonChatRowMute;
}) {
  const members = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        avalonClient.chatMembers({
          environmentId: props.environmentId,
          input: { chatId: props.row.chat.chatId },
        }),
      ),
    ),
  )?.members;
  const roomLine = members === undefined ? null : avalonRoomLine(members, props.me);
  const time = useAvalonRowTime(props.row.view.sentAt);
  const typed = useAvalonChatDraftLine(
    props.environmentId,
    props.row.chat.orgId,
    props.row.chat.chatId,
  );
  const draft = useAvalonDraftShown(props.row, null, typed);
  return (
    <AvalonChatRow
      row={props.row}
      time={time}
      roomLine={roomLine}
      draft={draft.line}
      accessibilityLabel={[
        avalonChatListRowLabel(props.row, () => time ?? "", draft.said),
        roomLine,
      ]
        .filter((part) => part !== null)
        .join(" ")}
      onPress={props.onPress}
      {...(props.status === undefined ? {} : { status: props.status })}
      {...(props.mute === undefined ? {} : { mute: props.mute })}
    />
  );
}
