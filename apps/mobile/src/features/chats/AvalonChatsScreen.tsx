import { AVALON_CHAT_COPY } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_CHIEF_OF_STAFF } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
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
  type AvalonPeopleProfilesResult,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState, type ReactElement, type ReactNode } from "react";
import { Pressable, View, type ScrollViewProps } from "react-native";

import { AppBar } from "./components/AvalonAppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { RefreshControl } from "../../components/ui/RefreshControl";
import type { AvalonBarAct, AvalonBarProps } from "./components/avalonMenus";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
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
import { AvalonUnderSheet } from "./components/AvalonSheetTyping";
import { AvalonMemoryEntry } from "./AvalonMemoryScreen";
import { AvalonTeammateFirstStep } from "./AvalonTeammateFirstStep";
import {
  AvalonNoSpaces,
  AvalonSpaceAskSender,
  AvalonStart,
  useAvalonNeedsSpace,
} from "./components/AvalonReadyMadeSpaces";
import { useEngineMayStart } from "./engine/useEngineBuild";
import { AvalonTeamEntry } from "./AvalonTeamScreen";
import { AvalonConnectAi } from "./components/AvalonIntro";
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
import {
  avalonChatWaitingMessage,
  formatAvalonStalledReason,
  selectAvalonInboxView,
  type AvalonInboxView,
  type AvalonThreadStatus,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { toServerClock } from "@t3tools/client-runtime/clock";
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
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { AVALON_READY_MADE_COPY } from "@t3tools/client-runtime/avalon/engine/readyMade";
import { avalonOwnerNameAskedKey } from "@t3tools/client-runtime/avalon/avalonOnboarding";
import { avalonOwnerToName } from "@t3tools/client-runtime/avalon/avalonProfiles";
import {
  avalonDirectory,
  type AvalonChatRowView,
  type AvalonDirectory,
  type AvalonInboxScreenState,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { avalonUndelivered } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { avalonClient } from "./state/avalonClient";
import { avalonOutbox } from "./state/avalonOutboxDelivery";
import { useAvalonRowTime } from "./state/useAvalonRowTime";
import { avalonWaiting } from "./state/avalonWaiting";
import { useAvalonWaitingCount } from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import {
  avalonChatsSettledOpenAtom,
  setAvalonChatsSettledOpenAtom,
} from "./state/avalonChatsSettledOpen";
import { avalonJoinedNameAtom } from "./state/avalonJoin";
import {
  dismissAvalonOnboardingAtom,
  avalonOnboardingDismissedAtom,
} from "./state/avalonOnboardingDismissed";
import { useAvalonBellBarAction } from "./state/useAvalonBellBarAction";
import { useAvalonFirstAgent } from "./state/useAvalonFirstAgent";
import { useAvalonOpenAgentChat } from "./state/useAvalonOpenChat";
import { selectAvalonOverlaidCounts, useAvalonOpen } from "./state/useAvalonAttention";
import { filterAvalonInboxState, useAvalonInboxAt } from "./state/useAvalonInbox";
import { useAvalonChatDraftLine } from "./state/useAvalonChatDraftLine";
import { useAvalonHost, useAvalonHostAt } from "./state/useAvalonHost";
import type { AvalonHost, AvalonRouteHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { useAvalonProfiles } from "./state/useAvalonProfiles";
import type { AvalonWorkTarget } from "./state/useAvalonWork";
import {
  AvalonRow,
  AvalonRowList,
  AvalonUnfold,
  avalonRowsMove,
} from "./components/avalonRowMotion";
import { useAvalonListPull } from "./components/useAvalonListPull";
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
  const routeHost = useAvalonHostAt(route.params.environmentId);
  return (
    <AvalonChatsForHost
      host={routeHost._tag === "unpaired" ? { _tag: "none" } : routeHost}
      routeHost={routeHost}
      company={route.params.orgId}
      onBack={() => navigation.goBack()}
    />
  );
}

type AvalonChatsListProps = Pick<AvalonBarProps, "onBack"> & {
  readonly empty?: { readonly title: string; readonly detail: string };
  readonly bottomClearance?: number;
};

/** The chat list under its own bar: a page over coding threads, or the first tab of the Avalon home. */
export function AvalonChatsList(props: AvalonChatsListProps) {
  return <AvalonChatsForHost {...props} host={useAvalonHost()} />;
}

function AvalonChatsForHost({
  host,
  routeHost = host,
  company,
  empty,
  bottomClearance = 0,
  ...bar
}: AvalonChatsListProps & {
  readonly host: AvalonHost;
  readonly routeHost?: AvalonRouteHost;
  readonly company?: AvalonOrgId;
}) {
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
  const visible = filterAvalonInboxState(inbox, routeHost, company);
  const openTarget =
    host._tag === "host" && orgId !== null ? { environmentId: host.environmentId, orgId } : null;
  const open = useAvalonOpen(openTarget);
  const counts = selectAvalonOverlaidCounts(visible, orgId, open);
  const state = counts.state;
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
  // On the dock, every tab's bar already carries it.
  const bell = useAvalonBellBarAction(docked ? null : openTarget, counts.totalWaiting);
  const header = useAvalonChatsBar(
    newLeadAt,
    { ...bar, actions: bell === null ? [] : [bell] },
    canAddLead,
  );
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonChatsView
        key={
          canSearch && newLeadAt
            ? JSON.stringify([newLeadAt.environmentId, newLeadAt.orgId, myPersonId])
            : "no-search"
        }
        header={header}
        onRefresh={reread}
        searchOrg={canSearch ? orgId : null}
        host={routeHost}
        state={state}
        directory={avalonDirectory(host)}
        onRetry={retry}
        bottomClearance={bottomClearance}
        {...(empty === undefined ? {} : { empty })}
        mainAgentId={leads?.teamAgentId ?? null}
        settleAfterHours={settleAfterHours}
        paused={leads === null ? null : avalonPausedAgents(leads.leads)}
        agents={agents}
        onOpenAgent={(agentId) => {
          if (newLeadAt === null) return;
          void openAgentChat(newLeadAt.environmentId, newLeadAt.orgId, agentId).then((problem) => {
            if (problem !== null) Dialog.alert(problem);
          });
        }}
        memory={
          <>
            {newLeadAt === null ? null : (
              <>
                <AvalonSpaceAskSender target={newLeadAt} />
                <AvalonNoSpaces target={newLeadAt} />
              </>
            )}
            {state._tag === "ready" && orgId !== null && myPersonId !== null ? (
              <AvalonJoinedName
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
            {state._tag === "ready" &&
            orgId !== null &&
            myPersonId !== null &&
            leads?.leads.length !== 0 ? (
              <AvalonTeammateFirstStep
                environmentId={state.environmentId}
                orgId={orgId}
                personId={myPersonId}
              />
            ) : null}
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
        {...(newLeadAt === null ? {} : { start: <AvalonStart target={newLeadAt} /> })}
        {...(newLeadAt === null
          ? {}
          : { onNewChat: () => navigation.navigate("AvalonPeoplePick", newLeadAt) })}
        {...(newLeadAt === null
          ? {}
          : { firstAgentAt: { environmentId: newLeadAt.environmentId, orgId: newLeadAt.orgId } })}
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
      {openTarget === null || myPersonId === null ? null : (
        <AvalonOwnerName {...openTarget} personId={myPersonId} profiles={profiles} />
      )}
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
  // An owner's own phone has no name to confirm: `AvalonOwnerName` asks when a teammate reads it.
  if (!joined || mine === null || held?.ownerPersonId === props.personId) return null;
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

function ChatsScrollView(props: ScrollViewProps) {
  return (
    <AvalonUnderSheet>{(touches) => <NativeScrollView {...props} {...touches} />}</AvalonUnderSheet>
  );
}

/** Asks an owner still called "Owner" for their name, once on this phone. */
function AvalonOwnerName(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: string;
  readonly profiles: AvalonPeopleProfilesResult | null;
}) {
  const { environmentId, orgId, personId } = props;
  const canEdit = useAtomValue(avalonClient.profileUpdate.permissionAtom(environmentId));
  const dismissed = useAtomValue(avalonOnboardingDismissedAtom);
  const dismiss = useAtomSet(dismissAvalonOnboardingAtom);
  const focused = useIsFocused();
  // Opens only over this screen, and stays up when the first agent's chat opens under it.
  const [step, setStep] = useState<"waiting" | "asking" | "asked">("waiting");
  const key = avalonOwnerNameAskedKey(environmentId, orgId, personId);
  const profile = avalonOwnerToName(props.profiles, personId);
  const due =
    profile !== null && canEdit && AsyncResult.isSuccess(dismissed) && !dismissed.value.has(key);
  if (step === "waiting" && due && focused) setStep("asking");
  if (step !== "asking" || profile === null) return null;
  return (
    <AvalonJoinSetupSheet
      environmentId={environmentId}
      orgId={orgId}
      profile={profile}
      onDone={() => {
        setStep("asked");
        dismiss(key);
      }}
    />
  );
}

/** The list's bar with its "+": a chat with a teammate for everyone; a group or lead by grant. */
export function useAvalonChatsBar(
  target: AvalonWorkTarget | null,
  bar: Pick<AvalonBarProps, "onBack" | "actions">,
  canAddLead: boolean,
): AvalonBarProps {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = target?.environmentId ?? NO_ENVIRONMENT;
  const canAddGroup = useAtomValue(avalonClient.groupCreate.permissionAtom(environmentId));
  const canAddTeammate = useAtomValue(avalonClient.inviteCreate.permissionAtom(environmentId));
  const m = useMessages();
  const mayStart = useEngineMayStart(target);
  const base = { title: gt`Chats`, ...bar };
  if (!target) return base;
  const message = {
    id: "person",
    title: AVALON_PEOPLE_CHAT.newChat,
    icon: "bubble.left" as const,
    onPress: () => navigation.navigate("AvalonPeoplePick", target),
  };
  const items: AvalonBarAct[] = [message];
  if (mayStart)
    items.push({
      id: "space",
      title: m(AVALON_READY_MADE_COPY.newSpace),
      icon: "square.grid.2x2",
      onPress: () => navigation.navigate("AvalonEngineNew", target),
    });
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
  readonly header?: AvalonBarProps;
  readonly onRefresh?: () => Promise<unknown>;
  readonly host?: AvalonRouteHost;
  readonly state: AvalonInboxScreenState;
  readonly directory: AvalonDirectory;
  readonly onRetry: () => void;
  readonly onNewChat?: () => void;
  /** The owner's way in to what the leads remember, above the chats. */
  readonly memory?: ReactNode;
  /** An owner's first Space, under the chats until there is one. */
  readonly start?: ReactNode;
  /** What an empty list says, for a viewer who can't start chats with agents. */
  readonly empty?: { readonly title: string; readonly detail: string };
  /** Room under the last row for a tab dock drawn over the list. */
  readonly bottomClearance?: number;
  readonly onOpenChat: (chatId: AvalonChatRowView["chatId"]) => void;
  /** Where a company with no agent yet gets its first one, in place of an empty list. */
  readonly firstAgentAt?: AvalonScreenTarget;
  /** Agents the viewer may message and has no chat with yet, under the chats. */
  readonly agents?: ReadonlyArray<AvalonNewChatAgent>;
  readonly onOpenAgent?: (agentId: AvalonAgentId) => void;
  /** The host's team agent, whose chat stays on top; null when off or not read yet. */
  readonly mainAgentId?: AvalonAgentId | null;
  /** Hours after a chat's newest message before a read chat settles; defaults to 12. */
  readonly settleAfterHours?: AvalonChatsSettleAfterHours;
  /** Which agents are paused; null until the agents list is read. */
  readonly paused?: AvalonPausedAgents | null;
}) {
  const gt = useGT();
  const { state, onOpenChat } = props;
  const { searchOrg, header, onRefresh } = props;
  const [query, setQuery] = useState("");
  const canSearch = searchOrg != null && state._tag === "ready" && state.inbox.access !== "ended";
  if (!canSearch && query) setQuery("");
  const words = canSearch ? query.trim() : "";
  const pulls = useAvalonListPull(false, onRefresh ?? (() => {}));
  const pull: ChatPull = {
    alwaysBounceVertical: true,
    keyboardDismissMode: "on-drag",
    keyboardShouldPersistTaps: "handled",
    ...(onRefresh && state._tag === "ready"
      ? { refreshControl: <RefreshControl {...pulls} /> }
      : {}),
  };
  const inbox = state._tag === "ready" ? state.inbox.value : null;
  const view = inbox === null ? null : selectAvalonInboxView(inbox);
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
  const nothing = (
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
          {...(props.host === undefined ? {} : { host: props.host })}
          onRetry={props.onRetry}
          loading={<AvalonChatRowSkeletons />}
        >
          {() => (
            <>
              {props.memory == null ? null : <View className="-mx-4">{props.memory}</View>}
              {props.start == null ? null : <View className="-mx-4">{props.start}</View>}
              {props.firstAgentAt === undefined ? (
                nothing
              ) : (
                <AvalonFirstAgentOr target={props.firstAgentAt}>{nothing}</AvalonFirstAgentOr>
              )}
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
        settleAfterHours={props.settleAfterHours ?? AVALON_CHATS_SETTLE_AFTER_DEFAULT_HOURS}
        bottomClearance={props.bottomClearance ?? 0}
        memory={words ? null : props.memory}
        foot={
          words ? null : (
            <>
              {agents}
              {props.start}
            </>
          )
        }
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

/** A company with no agent yet: its Chief of staff is made and its chat opens. */
function AvalonFirstAgentOr(props: {
  readonly target: AvalonScreenTarget;
  readonly children: ReactElement;
}) {
  const m = useMessages();
  // Someone choosing their first Space here never asked for the chat, so it is made beside them.
  const choosing = useAvalonNeedsSpace(props.target);
  const first = useAvalonFirstAgent(props.target, choosing);
  if (first === null) return choosing ? null : props.children;
  if (first._tag === "making") return <AvalonChatRowSkeletons />;
  if (first._tag === "account")
    return (
      <AvalonConnectAi
        environmentId={props.target.environmentId}
        agentName={AVALON_CHIEF_OF_STAFF.name}
      />
    );
  return (
    <EmptyState
      title={AVALON_CHIEF_OF_STAFF.name}
      detail={first.problem}
      actionLabel={m(AVALON_RETRY)}
      onAction={first.retry}
    />
  );
}

type AvalonChatsItem =
  | {
      readonly type: "chat";
      readonly row: AvalonChatListRow;
      readonly pinnable: boolean;
      readonly status?: AvalonThreadStatus;
      readonly stalledReason?: string;
    }
  | { readonly type: "section"; readonly name: keyof typeof AVALON_CHATS_SECTIONS }
  | { readonly type: "settled"; readonly count: number };

const UP_SECTIONS = ["mainDesk", "activeBreakouts", "teamChats"] as const;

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
  readonly settleAfterHours: AvalonChatsSettleAfterHours;
  readonly bottomClearance: number;
  readonly memory: ReactNode;
  readonly foot: ReactElement | null;
  readonly onOpenChat: (chatId: AvalonChatRowView["chatId"]) => void;
}) {
  const bottomInset = useAvalonBottomInset();
  const { state, onOpenChat, filter } = props;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const [swipes] = useState(createAvalonChatSwipeGroup);
  const focused = useIsFocused();
  const active = useAppActive();
  const inView = focused && active;
  const unsent = useAtomValue(avalonOutbox.unsentChatsAtom(state.environmentId));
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
    unsent,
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
  const statusNowMs = toServerClock(state.environmentId, nowMs);
  const groups = avalonChatListGroups(props.rows, props.inbox, statusNowMs);
  const sections = avalonChatListSections(fold, props.mainAgentId);
  const saved = useAtomValue(avalonChatsSettledOpenAtom);
  const saveOpen = useAtomSet(setAvalonChatsSettledOpenAtom);
  const [openNow, setOpenNow] = useState<boolean | null>(null);
  const open = openNow ?? (AsyncResult.isSuccess(saved) && saved.value);
  const canPin = useAtomValue(avalonClient.pin.permissionAtom(state.environmentId));
  const runPin = useAtomCommand(avalonClient.pin, AVALON_CHATS_PIN.failed);
  const pinOf = (row: AvalonChatListRow) =>
    canPin
      ? {
          pinned: row.pinnedAt !== null,
          onToggle: () => {
            avalonRowsMove();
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
          avalonRowsMove();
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
            avalonRowsMove();
            void runMute({
              environmentId: state.environmentId,
              input: { chatId: row.chat.chatId, muted: !row.view.muted },
            });
          },
        }
      : undefined;
  const chat = (row: AvalonChatListRow): AvalonChatsItem => {
    const status = groups.statuses.get(row);
    const stalled = groups.stalledReasons.get(row);
    const stalledReason =
      stalled === undefined ? undefined : formatAvalonStalledReason(stalled, statusNowMs, m);
    return {
      type: "chat",
      row,
      pinnable: !fold.fixed.has(row.chat.chatId),
      ...(status === undefined ? {} : { status }),
      ...(stalledReason === undefined ? {} : { stalledReason }),
    };
  };
  // Search the same inbox rows, including collapsed conversations, not work records.
  const upSections = UP_SECTIONS.filter((name) => sections[name].length > 0);
  const items: ReadonlyArray<AvalonChatsItem> = filter
    ? avalonChatListMatches(fold, filter.orgId, filter.words).map(chat)
    : [
        ...upSections.flatMap((name): ReadonlyArray<AvalonChatsItem> => [
          ...(upSections.length > 1 ? [{ type: "section" as const, name }] : []),
          ...sections[name].map(chat),
        ]),
        ...(sections.settled.length === 0
          ? []
          : [
              { type: "settled" as const, count: sections.settled.length },
              ...(open ? sections.settled.map(chat) : []),
            ]),
      ];
  return (
    <AvalonChatSwipeGroupContext value={swipes}>
      <AvalonRowList
        scroll={ChatsScrollView}
        {...props.pull}
        onScrollBeginDrag={swipes.closeOpen}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingTop: 4,
          paddingBottom: avalonTabFoot(props.bottomClearance) + bottomInset,
        }}
        data={items}
        ListEmptyComponent={
          filter ? <EmptyState variant="plain" title={gt`No matching chats`} detail="" /> : null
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
            props.foot
          )
        }
        keyExtractor={(item) =>
          item.type === "chat"
            ? item.row.chat.chatId
            : item.type === "section"
              ? `section:${item.name}`
              : "settled"
        }
        getItemType={(item) => item.type}
        estimatedItemSize={64}
        recycleItems
        renderItem={({ item, index }) => {
          if (item.type === "section")
            return (
              <View className={cn("px-5 pb-1", index === 0 ? "pt-2" : "pt-4")}>
                <Text
                  accessibilityRole="header"
                  className="text-xs font-t3-semibold text-foreground-muted"
                >
                  {m(AVALON_CHATS_SECTIONS[item.name])}
                </Text>
              </View>
            );
          if (item.type === "settled")
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityHint={m(avalonChatsSettledLine(props.settleAfterHours))}
                className="min-h-[48px] justify-center px-5 py-2 active:opacity-60"
                onPress={() => {
                  avalonRowsMove();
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
              </Pressable>
            );
          const pin = item.pinnable ? pinOf(item.row) : undefined;
          const onMarkUnread = markUnreadOf(item.row);
          const mute = muteOf(item.row);
          return (
            <AvalonRow id={item.row.chat.chatId}>
              {item.row.company ? (
                <AvalonCompanyChatRow
                  row={item.row}
                  environmentId={state.environmentId}
                  connected={state.connected}
                  me={props.directory.me}
                  onPress={() => onOpenChat(item.row.chat.chatId)}
                  {...(item.status === undefined ? {} : { status: item.status })}
                  {...(item.stalledReason === undefined
                    ? {}
                    : { stalledReason: item.stalledReason })}
                  {...(mute === undefined ? {} : { mute })}
                />
              ) : (
                <AvalonListChatRow
                  row={item.row}
                  environmentId={state.environmentId}
                  connected={state.connected}
                  onPress={() => onOpenChat(item.row.chat.chatId)}
                  {...(item.status === undefined ? {} : { status: item.status })}
                  {...(item.stalledReason === undefined
                    ? {}
                    : { stalledReason: item.stalledReason })}
                  {...(pin === undefined ? {} : { pin })}
                  {...(onMarkUnread === undefined ? {} : { onMarkUnread })}
                  {...(mute === undefined ? {} : { mute })}
                />
              )}
              {items[index + 1]?.type === "chat" ? (
                <View className="ml-5 h-px bg-border-subtle" />
              ) : null}
            </AvalonRow>
          );
        }}
        ListHeaderComponent={
          <>
            <AvalonInboxNotice state={state} className="px-4 pb-2 pt-2" />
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
      <AvalonUnfold open={open}>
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
      </AvalonUnfold>
    </View>
  );
}

/** What stopped on its way from this phone in a chat, for its row; opening the chat has the ways on. */
function useAvalonUndelivered(
  environmentId: EnvironmentId,
  chat: AvalonChatListRow["chat"],
  connected: boolean,
) {
  const entries = useAtomValue(avalonOutbox.chatAtom(environmentId, chat.chatId));
  const now = useNowMinuteMs(entries.length > 0);
  const gt = useGT();
  const stopped = avalonUndelivered(
    entries,
    { connected, now, lastMessageId: chat.lastMessage?.clientMessageId },
    useMessages(),
  );
  if (stopped === null) return null;
  const { count, failed } = stopped;
  return { failed, text: count === 1 ? stopped.text : gt`Messages not sent: ${{ count }}` };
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
  readonly connected: boolean;
  readonly onPress: () => void;
  readonly status?: AvalonThreadStatus;
  readonly stalledReason?: string;
  readonly pin?: { readonly pinned: boolean; readonly onToggle: () => void };
  readonly onMarkUnread?: () => void;
  readonly mute?: AvalonChatRowMute;
}) {
  const waiting = useAvalonWaitingCount(avalonWaiting, {
    environmentId: props.environmentId,
    chatId: props.row.chat.chatId,
  });
  const undelivered = useAvalonUndelivered(props.environmentId, props.row.chat, props.connected);
  const time = useAvalonRowTime(props.row.view.sentAt);
  const typed = useAvalonChatDraftLine(
    props.environmentId,
    props.row.chat.orgId,
    props.row.chat.chatId,
  );
  const draft = useAvalonDraftShown(props.row, waiting, typed);
  const label = avalonChatListRowLabel(
    props.row,
    () => time ?? "",
    undelivered?.text ?? draft.said,
  );
  return (
    <AvalonChatRow
      row={props.row}
      time={time}
      waiting={waiting}
      undelivered={undelivered}
      draft={draft.line}
      accessibilityLabel={waiting === null ? label : `${label}, ${waiting}`}
      onPress={props.onPress}
      {...(props.status === undefined ? {} : { status: props.status })}
      {...(props.stalledReason === undefined ? {} : { stalledReason: props.stalledReason })}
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
  readonly connected: boolean;
  readonly me: ReadonlySet<string>;
  readonly onPress: () => void;
  readonly status?: AvalonThreadStatus;
  readonly stalledReason?: string;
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
  const undelivered = useAvalonUndelivered(props.environmentId, props.row.chat, props.connected);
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
      undelivered={undelivered}
      draft={draft.line}
      accessibilityLabel={[
        avalonChatListRowLabel(props.row, () => time ?? "", undelivered?.text ?? draft.said),
        roomLine,
      ]
        .filter((part) => part !== null)
        .join(" ")}
      onPress={props.onPress}
      {...(props.status === undefined ? {} : { status: props.status })}
      {...(props.stalledReason === undefined ? {} : { stalledReason: props.stalledReason })}
      {...(props.mute === undefined ? {} : { mute: props.mute })}
    />
  );
}
