import { avalonImportFileName } from "@t3tools/client-runtime/avalon/engine/importFile";
import { getMessages, msg, useGT, useLocale, useMessages } from "gt-react-native";
import { AVALON_RETRY, avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonReplyButtons } from "@t3tools/client-runtime/avalon/avalonReplyButtons";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import type { AvalonCardGroupRow } from "@t3tools/client-runtime/avalon/avalonCardGroups";
import {
  AVALON_KEEP_READER_PLACE,
  AVALON_LAND_MARK_MS,
  avalonChatFeedFollow,
  avalonFeedOpening,
  avalonReadsEarlierAtTop,
  type AvalonChatRow,
} from "@t3tools/client-runtime/avalon/avalonChatScreen";
import { AVALON_PEOPLE_CHAT } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { avalonAwayLine } from "@t3tools/client-runtime/avalon/avalonAway";
import {
  useAvalonAccessEnded,
  useAvalonAppShell,
  useAvalonOwnerLevel,
  useAvalonRevoked,
} from "./state/avalonChatOnly";
import { environmentSession } from "../../state/session";
import { AVALON_ONLY } from "../../lib/avalonOnly";
import { avalonListRoute } from "./state/avalonHome";
import { useAtomValue } from "@effect/atom-react";
import {
  type LegendListRef,
  type OnViewableItemsChangedInfo,
  type ViewabilityConfigCallbackPairs,
} from "@legendapp/list/react-native";
import {
  useIsFocused,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import {
  EnvironmentId,
  AvalonChatId,
  type AvalonChatHistoryInput,
  type AvalonChatHistoryResult,
  type AvalonChatMember,
  type AvalonChatRecordRef,
  type AvalonChatTaskRef,
  type AvalonRecordState,
  type AvalonMessage,
  type AvalonMessageId,
  type AvalonReactionEmoji,
  type AvalonWidget,
  type AvalonPresence,
  type AvalonWaitingItem,
  AvalonOrgId,
  avalonWhenFormat,
} from "@t3tools/contracts";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, AsyncResult } from "effect/reactivity";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import {
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentPropsWithRef,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  AppState,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  KeyboardController,
  KeyboardEvents,
  KeyboardStickyView,
  useKeyboardHandler,
  useKeyboardState,
} from "react-native-keyboard-controller";
import Animated, { useSharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { Button } from "../../components/ui/Button";
import { AvalonScrollToEndButton } from "./components/AvalonScrollToEndButton";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ErrorBanner } from "../../components/ui/ErrorBanner";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { LoadingStrip } from "../../components/ui/LoadingStrip";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { isAppActive, useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { HeaderItemsWidthContext } from "../../native/header-items-width";
import { useNativeFontScale } from "../settings/appearance/useScaledTextRole";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { appAtomRegistry } from "../../state/atom-registry";
import { AppText } from "../../components/ui/AppText";
import { useAvalonReplyRetry } from "@t3tools/client-runtime/avalon/react/avalonReplyRetryHooks";
import { MOBILE_TYPOGRAPHY } from "../../lib/typography";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { AvalonUnderSheet } from "./components/AvalonSheetTyping";
import { useAtomCommand } from "../../state/use-atom-command";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useResolveClassNames } from "uniwind";
import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText";
import type { ComposerEditorHandle } from "../../native/T3ComposerEditor.types";
import {
  AVALON_COMPOSER_COLLAPSED_HEIGHT,
  AVALON_COMPOSER_GUTTER,
  AvalonComposer,
  type AvalonComposerHandle,
} from "./components/AvalonComposer";
import { AvalonEmptyChat } from "./components/AvalonEmptyChat";
import { AvalonEmptyChatSpace } from "./components/AvalonEmptyChatSpace";
import { AvalonUndoToast } from "./components/AvalonUndoToast";
import { AvalonFeedReveal } from "./components/avalonFeedReveal";
import { AvalonOutsideMediaPlaceContext } from "./components/avalonOutsidePlace";
import { askForAvalonNotifications } from "./notifications/installAvalonNotifications";
import { avalonStackWithoutChat } from "./state/avalonChatStack";
import { resetRootStack } from "../../lib/root-stack-reset";
import { avalonHaptics } from "./avalonHaptics";
import { AvalonEditScrim } from "./components/AvalonEditScrim";
import { AvalonMessageSheet } from "./components/AvalonMessageSheet";
import { useAvalonOpenTarget } from "./components/AvalonMessagePage";
import { AvalonTurnReceiptSheet } from "./components/AvalonTurnReceiptSheet";
import type { AvalonFace } from "./components/AvalonAgentFace";
import { AvalonChatTitle } from "./components/AvalonChatTitle";
import {
  avalonDeadEnd,
  AvalonMessageMissing,
  AvalonMessageSeeking,
  AvalonOfflineState,
  AvalonSignedOutEmptyState,
  AvalonStaleNoticeView,
  AvalonStandInLine,
  useAvalonStandIn,
} from "./components/AvalonScreenState";
import { AvalonIntro } from "./components/AvalonIntro";
import { AvalonDocHandoff } from "./components/AvalonDocHandoff";
import { AvalonPresenceLines, useAvalonPresenceNow } from "./components/AvalonPresenceLine";
import {
  AvalonDayLine,
  AvalonDraftBubble,
  AvalonMessageBubble,
  AvalonEditedMessage,
  AvalonReplyFooter,
  AvalonPendingBubble,
  useAvalonOutboxAnnouncements,
  AvalonSystemLine,
  AvalonRelayBubble,
  type AvalonQuoted,
} from "./components/AvalonMessageBubble";
import {
  avalonCanModifyOwnMessage,
  avalonChatGoneCopy,
  initialAvalonPaging,
  avalonActivePaging,
  avalonChatStatusLine,
  avalonFeedViewer,
  avalonLinkToOpen,
  avalonMarkReadRearms,
  avalonNextNewLineHold,
  avalonOwnReadSeq,
  avalonRowSeq,
  avalonSeqToMarkRead,
  latestAvalonSeq,
  type AvalonChatScreenState,
  type AvalonFeedRow,
  type AvalonFeedViewer,
  type AvalonNewLineHold,
  type AvalonPaging,
  AVALON_CHAT_COPY,
  avalonEmptyChat,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonAttachmentSummary } from "@t3tools/client-runtime/avalon/avalonAttachments";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { avalonMessageOutsideMedia } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { avalonMessageCopyText } from "@t3tools/client-runtime/avalon/avalonMessagePage";
import { useLocalDayStartMs } from "./state/useLocalDayStartMs";
import { avalonClient, type AvalonSynced } from "./state/avalonClient";
import { deliverAvalonOutbox, avalonOutbox } from "./state/avalonOutboxDelivery";
import {
  initialAvalonFeedFollow,
  avalonFeedAtEnd,
  avalonKeyboardMoving,
  avalonLeftEndByHand,
  avalonRepinsEnd,
  resolveAvalonFeedFollow,
  type AvalonFeedFollowEvent,
} from "@t3tools/client-runtime/avalon/avalonFeedFollow";
import {
  applyAvalonChatEvent,
  applyAvalonChatHistory,
  emptyAvalonChat,
  AVALON_CACHED_MESSAGE_LIMIT,
  type AvalonChatState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { avalonInboxWorkingChats } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import {
  avalonPresenceLine,
  avalonPresenceNeedsClock,
  avalonLatestReadableSeq,
  avalonWorkingLines,
  type AvalonLabelHoldSnapshot,
} from "@t3tools/client-runtime/avalon/avalonLive";
import { type AvalonStopRefused } from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { useAvalonLabelHold } from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  avalonAgentAvatar,
  type AvalonAvatarView,
  avalonStaleNotice,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  avalonAgentFaceState,
  avalonFaceTurn,
  avalonLastTurnFailed,
  avalonLiveFaces,
} from "@t3tools/client-runtime/avalon/avalonFaces";
import {
  avalonHeldCardAgent,
  avalonRetiredChatLine,
  avalonRetiredEmptyChat,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import { useAvalonAgentRetire } from "./state/useAvalonAgentRetire";
import { useAvalonHostAt } from "./state/useAvalonHost";
import { useAvalonReconnect } from "./state/useAvalonReconnect";
import { useAvalonPauseNow } from "./state/useAvalonStop";
import { avalonChatStateWhilePaused, avalonPausedLineAgent } from "./state/avalonPausedPresence";
import { avalonChatFeedShown } from "./state/avalonChatEnded";
import { AvalonAnswerWaiting } from "./components/AvalonAnswerWaiting";
import { AvalonPausedLine } from "./components/AvalonPausedLine";
import type { AvalonMentionTarget } from "@t3tools/client-runtime/avalon/avalonGroups";
import type { AvalonMentionName } from "@t3tools/client-runtime/avalon/avalonMentions";
import { avalonViewerMemberId } from "@t3tools/client-runtime/avalon/avalonReactions";
import { AvalonChatPushWatch } from "./notifications/AvalonChatPushWatch";
import {
  avalonChatWorkingItems,
  avalonWorkingRereadKey,
} from "@t3tools/client-runtime/avalon/avalonChatWorking";
import {
  makeAvalonChatSessionHooks,
  type AvalonChatFeedRead,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatSession";
import { useAvalonChatStops } from "@t3tools/client-runtime/avalon/react/useAvalonChatStops";
import { useAvalonSlowRefresh } from "@t3tools/client-runtime/avalon/react/useAvalonSlowRefresh";
import { makeAvalonChatReactionHooks } from "@t3tools/client-runtime/avalon/react/useAvalonChatReactions";
import {
  useAvalonChatWorkTrail,
  type AvalonWorkTrailStep,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatWorkTrail";
import {
  avalonReplyTarget,
  type AvalonReplyTarget,
} from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { AVALON_COMPOSER_COPY } from "@t3tools/client-runtime/avalon/avalonOutbox";
import type { AvalonPendingRef } from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { avalonTaskChatReadOnly } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import type { AvalonReactionChip } from "@t3tools/client-runtime/avalon/avalonReactions";
import { avalonHookApp } from "./state/avalonHookApp";
import { AvalonWorkTrail } from "./components/AvalonWorkTrail";
import { avalonWaiting } from "./state/avalonWaiting";
import { avalonWaitingWatcher } from "./state/avalonWaitingWatcher";
import { type AvalonWaitingChat } from "@t3tools/client-runtime/avalon/avalonWaiting";
import { useAvalonWaiting } from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import { useEngineMayImport } from "./engine/importCalls";
import { AvalonChatPinsStrip, useAvalonChatPins } from "./components/AvalonChatPins";
import { AvalonChatRecordPin } from "./components/AvalonChatRecordPin";
import { AvalonChatTaskPinLive } from "./components/AvalonChatTaskPin";
import { avalonChatStreamTask, useAvalonChatTaskApart } from "./state/avalonChatTaskApart";
import { useAvalonFeedRowsKept } from "./state/avalonFeedRowsKept";
import { avalonDraftKey } from "./state/avalonDraftKey";
import { avalonRescueDraft, type AvalonRescueDraftResult } from "./state/avalonRescueDraft";
import { useAvalonTaskDiscussWords } from "./components/avalonTaskDiscussWords";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const { useAvalonChatSession } = makeAvalonChatSessionHooks(avalonHookApp);
const { useAvalonChatReactions } = makeAvalonChatReactionHooks(avalonHookApp);

type AvalonChatParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly chatId: string;
  /** A message a notification opened the chat on, brought into view once it has loaded. */
  readonly message?: string;
};

type AvalonFixtures = typeof import("@t3tools/client-runtime/avalon/avalonChatFixtures");

export function AvalonChatScreen({ route }: StaticScreenProps<AvalonChatParams>) {
  // `AVALON_FIXTURE_CHAT_ID`; required inside the `__DEV__` branch so release builds drop it.
  if (__DEV__ && route.params.chatId === "dev-fixture") {
    return (
      <AvalonFixtureChat
        fixtures={require("@t3tools/client-runtime/avalon/avalonChatFixtures") as AvalonFixtures}
      />
    );
  }
  const environmentId = decodeEnvironmentId(route.params.environmentId);
  if (Option.isNone(environmentId)) {
    return (
      <AvalonChatPage
        orgId={route.params.orgId}
        chatId={route.params.chatId as AvalonChatId}
        title="Chat"
        agentName={null}
        unread={null}
        markRead={null}
        state={{ _tag: "noHost" }}
        viewer={{ personId: null, agentNames: new Map() }}
        onRetry={() => {}}
        readHistory={null}
      />
    );
  }
  return (
    <AvalonLiveChat
      environmentId={environmentId.value}
      orgId={route.params.orgId}
      chatId={route.params.chatId}
    />
  );
}

type ChatResult = AsyncResult.AsyncResult<AvalonSynced<AvalonChatState>, unknown> | null;

/** This direct chat's agent is retired: its history stays, with Restore where the owner may. */
interface AvalonRetiredChat {
  readonly name: string;
  readonly restoring: boolean;
  readonly restore: (() => void) | null;
}

const decodeChatId = Schema.decodeUnknownOption(AvalonChatId);
/** Read at render: a mute only ends when its time passes, and a re-render reads it again. */
const readNow = () => Date.now();
const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

// The phone keeps a task-only change off the feed by holding the chat it last drew.
function useMobileChatFeed(feed: Atom.Atom<ChatResult>): AvalonChatFeedRead {
  const streamed = useAtomValue(feed);
  const result = useAvalonChatTaskApart(streamed);
  const task = avalonChatStreamTask(streamed);
  return { result, taskDropped: task === undefined ? null : avalonTaskChatReadOnly(task) };
}

const mobileChatFeed = { useFeed: useMobileChatFeed };

function AvalonLiveChat(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: string;
}) {
  // The route's host, not the saved one: every Avalon host uses the same org id.
  const host = useAvalonHostAt(props.environmentId);
  const chatFocused = useIsFocused();
  const askNotifications = chatFocused && host._tag === "host" && host.connected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the OS for Avalon's notifications while an Avalon chat is on screen with its host, the moment that explains them
  useEffect(() => {
    if (askNotifications) askForAvalonNotifications();
  }, [askNotifications]);
  const chatId = Option.getOrNull(decodeChatId(props.chatId));
  const hostEnvironmentId = host._tag === "host" ? host.environmentId : null;
  const viewer = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const environmentSessionState = useAtomValue(
    hostEnvironmentId === null
      ? noSessionAtom
      : environmentSession.sessionStateValueAtom(hostEnvironmentId),
  );
  const ownerLevel = useAvalonOwnerLevel(hostEnvironmentId, environmentSessionState);
  const feedWords = useMessages();
  const stopLocale = useLocale();
  const session = useAvalonChatSession({
    ...mobileChatFeed,
    host,
    routeEnvironmentId: props.environmentId,
    orgId: props.orgId,
    chatId,
    viewer,
    // The phone names an untitled direct chat from what it has, before the host says who you are.
    namesKnown: true,
    nowMs: readNow(),
    ownerLevel,
    resolve: feedWords,
    locale: stopLocale,
  });
  const { environmentId, screen, summary, quiet } = session;
  const streamed = useAtomValue(quiet.feed);
  const workingChats = useAtomValue(avalonInboxWorkingChats(session.inboxAtom));
  const retire = useAvalonAgentRetire(props.environmentId);
  const { ownedAgentId, contact, pairWith, muted } = screen;
  // While agents are stopped, a message waiting for one is not work under way.
  const pauseNow = useAvalonPauseNow(
    environmentId === null || summary === undefined
      ? null
      : { environmentId, orgId: summary.orgId },
  );
  const state = avalonChatStateWhilePaused(session.state, pauseNow);
  // A chat with one paused agent says its messages wait, with Resume where allowed; a company
  // stop has its own line.
  const pausedAgent = avalonPausedLineAgent({ summary, pause: pauseNow, name: screen.agentName });
  const pausedLine =
    environmentId === null || summary === undefined || pausedAgent === null ? null : (
      <AvalonPausedLine
        environmentId={environmentId}
        orgId={summary.orgId}
        agentId={pausedAgent.agentId}
        name={pausedAgent.name}
      />
    );
  const group = screen.isGroup;
  const groupMembers = session.group?.members ?? null;
  const { pairProfile } = session;
  const away = pairProfile === undefined ? null : avalonAwayLine(pairProfile, { mine: false });
  const navigation = useNavigation();
  const canMute = useAtomValue(avalonClient.mute.permissionAtom(props.environmentId));
  const runMute = useAtomCommand(avalonClient.mute, feedWords(AVALON_CHAT_COPY.muting));
  const restorable = session.retired?.restorable ?? null;

  const retry = () => {
    if (environmentId === null) return;
    if (state._tag === "error" && state.retry === "orgs") {
      appAtomRegistry.refresh(avalonClient.orgs({ environmentId, input: {} }));
    } else if (state._tag === "error" || (state._tag === "ready" && state.error !== null)) {
      appAtomRegistry.refresh(session.chatAtom);
    }
  };

  return (
    <>
      <AvalonChatPushWatch environmentId={props.environmentId} chatId={props.chatId} />
      <AvalonChatPage
        environmentId={props.environmentId}
        orgId={props.orgId}
        chatId={chatId ?? (props.chatId as AvalonChatId)}
        title={screen.title ?? "Chat"}
        avatar={screen.avatar ?? undefined}
        pair={
          environmentId === null || summary === undefined || pairWith === null
            ? null
            : {
                privacy:
                  away === null ? AVALON_PEOPLE_CHAT.privacy : AVALON_CHAT_COPY.awayHolds(away),
                open: () =>
                  navigation.navigate("AvalonProfile", {
                    environmentId,
                    orgId: summary.orgId,
                    personId: pairWith,
                  }),
              }
        }
        agentName={screen.agentName}
        task={avalonChatStreamTask(streamed) ?? summary?.task ?? null}
        recordRef={summary?.recordRef ?? null}
        unread={session.unread}
        mute={
          environmentId === null || chatId === null || summary === undefined || !canMute
            ? null
            : {
                muted,
                toggle: () => {
                  void runMute({ environmentId, input: { chatId, muted: !muted } });
                },
              }
        }
        mayStop={session.mayStop}
        stopsRefused={session.stopsRefused}
        // A direct chat's Stop is its one agent's; Stop all is a group's.
        stopAll={group ? session.stopAll : null}
        stopLead={session.stopLead}
        markRead={session.markRead}
        state={state}
        viewer={
          session.memberNames === null
            ? { ...viewer, resolve: feedWords }
            : { ...viewer, resolve: feedWords, memberNames: session.memberNames }
        }
        members={groupMembers ?? summary?.members ?? []}
        mentionable={group ? session.mentionable : undefined}
        mentionNames={session.mentionNames}
        onlyWhenNamed={
          session.group?.chat.defaultAnswerer === false && session.mentionable.length > 0
        }
        retired={
          session.retired === null
            ? null
            : {
                name: session.retired.name,
                restoring: retire.busy !== null,
                restore: restorable === null ? null : () => retire.restore(restorable),
              }
        }
        pausedLine={pausedLine}
        groupNotice={session.groupNotice}
        group={
          environmentId === null || summary === undefined || !group || pairWith !== null
            ? null
            : () =>
                navigation.navigate("AvalonGroup", {
                  environmentId,
                  orgId: summary.orgId,
                  chatId: summary.chatId,
                })
        }
        direct={session.direct}
        waitingChat={session.waitingChat}
        waiting={session.inboxSlice.waiting}
        ownsLead={ownedAgentId !== null}
        lead={
          environmentId === null || summary === undefined
            ? null
            : ownedAgentId !== null
              ? {
                  open: () =>
                    navigation.navigate("AvalonLead", {
                      environmentId,
                      orgId: summary.orgId,
                      agentId: ownedAgentId,
                    }),
                }
              : contact !== null
                ? {
                    open: () =>
                      navigation.navigate("AvalonLead", {
                        environmentId,
                        orgId: summary.orgId,
                        agentId: contact.agentId,
                      }),
                  }
                : null
        }
        about={screen.about?.trim() ?? null}
        readOnly={session.readOnly}
        onRetry={retry}
        canInterrupt={
          session.canInterrupt &&
          (group ? (session.group?.canStopAgents ?? ownerLevel) : ownerLevel)
        }
        workingChats={workingChats}
        draftText={quiet.draftText}
        readHistory={
          state._tag === "ready" && state.connected
            ? (input) => avalonClient.readHistoryPage(state.environmentId, input)
            : null
        }
      />
    </>
  );
}

let fixtureMessages: ReadonlyArray<AvalonMessage> | null = null;
const readFixtureMessages = (fixtures: AvalonFixtures) =>
  (fixtureMessages ??= fixtures.makeAvalonFixtureMessages(500));

/**
 * Dev only: 500 local messages, the latest 50 live, older ones paged in by "Load earlier". On
 * open, a scripted lead turn streams in: presence, a draft reply, its message, then a stall.
 */
function AvalonFixtureChat({ fixtures }: { readonly fixtures: AvalonFixtures }) {
  const getFixtureMessages = () => readFixtureMessages(fixtures);
  const [value, setValue] = useState<AvalonChatState>(() => ({
    ...emptyAvalonChat,
    messages: getFixtureMessages().slice(-AVALON_CACHED_MESSAGE_LIMIT),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the fixture's scripted stream on timers, as a host would
  useEffect(() => {
    const script = fixtures.avalonFixtureReplyScript(
      latestAvalonSeq(getFixtureMessages()),
      Date.now(),
    );
    const cancels = script.map(({ atMs, event }) =>
      scheduleAvalonBounded({ delayMs: atMs, maxRuns: 1 }, () => {
        setValue((current) => applyAvalonChatEvent(current, event));
      }),
    );
    return () => cancels.forEach((cancel) => cancel());
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- plays once per open.
  }, []);
  const chat: AvalonSynced<AvalonChatState> = { value, live: true, savedAt: null };
  return (
    <AvalonChatPage
      orgId="dev"
      chatId={fixtures.AVALON_FIXTURE_CHAT_ID}
      title="Tech lead"
      avatar={avalonAgentAvatar(fixtures.AVALON_FIXTURE_AGENT)}
      agentName="Tech lead"
      unread={null}
      markRead={null}
      state={{
        _tag: "ready",
        environmentId: "dev-fixture" as EnvironmentId,
        connected: true,
        offline: false,
        chat,
        error: null,
      }}
      viewer={{
        personId: fixtures.AVALON_FIXTURE_OWNER,
        agentNames: new Map([[fixtures.AVALON_FIXTURE_AGENT, "Tech lead"]]),
      }}
      onRetry={() => {}}
      mayStop={() => true}
      stopLead={() => {
        setValue((current) =>
          applyAvalonChatEvent(current, {
            _tag: "presence",
            agentId: fixtures.AVALON_FIXTURE_AGENT,
            presence: null,
          }),
        );
        return Promise.resolve(true);
      }}
      readHistory={(input) =>
        Promise.resolve(
          Exit.succeed(fixtures.readAvalonFixtureHistory(getFixtureMessages(), input)),
        )
      }
    />
  );
}

type ReadHistory = (
  input: AvalonChatHistoryInput,
) => Promise<Exit.Exit<AvalonChatHistoryResult, unknown>>;

type MarkRead = (seq: number) => Promise<boolean>;
type AvalonDraftText = (draftId: string) => Atom.Atom<string | null>;
/** True once stopped, false when it failed, or the host's refusal. */
type StopLead = (wakeupId: string, again: boolean) => Promise<boolean | AvalonStopRefused>;
/** A group's Stop all: its agents, and those still waiting to answer, in one call. */
type StopAll = () => Promise<"stopped" | "nothing" | "unanswered" | AvalonStopRefused>;

/** The lead's presence while the feed is live; a stale one would claim work that may be over. */
const livePresence = (state: AvalonChatScreenState): AvalonPresence | undefined =>
  livePresenceAll(state).at(-1);
const livePresenceAll = (state: AvalonChatScreenState): ReadonlyArray<AvalonPresence> =>
  state._tag === "ready" && state.connected && state.chat.live
    ? state.chat.value.presence
    : NO_PRESENCE;
const noStop = () => false;
const noSessionAtom = Atom.make(null);

// The glass bar's title size (GLASS_HEADER_OPTIONS) and UIKit's subtitle size, for the bars
// that keep UIKit's own title. The bar is one fixed height, so it stops growing at 1.5x.
const AVALON_BAR_TITLE_SIZE = MOBILE_TYPOGRAPHY.title.fontSize;
const AVALON_BAR_SUBTITLE_SIZE = 12;
const AVALON_BAR_MAX_FONT_SCALE = 1.5;

/**
 * The chat's bar, as on a thread: Back and who the chat is with. The avatar and name open the
 * chat's details; presence sits in the status row above the composer.
 */
function AvalonChatAppBar(props: {
  readonly title: string;
  readonly avatar: AvalonAvatarView;
  readonly face: AvalonFace | undefined;
  readonly presence: AvalonPresence | undefined;
  readonly tasks: string | null;
  readonly onBack: () => void;
  readonly details: AvalonChatDetails | null;
  readonly task: AvalonChatTaskRef | null;
  readonly muted: boolean;
}) {
  const ios = Platform.OS === "ios";
  const now = useAvalonPresenceNow(!ios && avalonPresenceNeedsClock(props.presence));
  const subtitle = ios ? null : (avalonPresenceLine(props.presence, now)?.subtitle ?? props.tasks);
  // The native bar sets fixed font sizes, so it follows Dynamic Type only through these.
  const scale = useNativeFontScale(AVALON_BAR_MAX_FONT_SCALE);
  const { title, avatar, face, tasks, details, muted } = props;
  const task = props.task === null ? null : { state: props.task.state, late: props.task.late };
  const renderTitle = () => (
    <AvalonChatHeaderTitle
      title={title}
      avatar={avatar}
      face={face}
      task={task}
      detail={tasks}
      details={details}
      muted={muted}
    />
  );
  return (
    <>
      <AppBar
        title={title}
        subtitle={subtitle}
        onBack={props.onBack}
        titleContent={
          <AvalonChatTitle
            title={title}
            avatar={avatar}
            face={face}
            task={task}
            detail={null}
            muted={muted}
            onPress={details?.open}
            accessibilityHint={details?.hint}
          />
        }
      />
      {/* Always set, so going back to the default size resets the bar. */}
      <NativeStackScreenOptions
        optionsVersion={[
          title,
          avatar.seed,
          avatar.kind,
          tasks,
          details?.hint,
          muted,
          face?.state,
          face?.live,
          face?.quietSince,
          task?.state,
          task?.late,
        ]}
        options={{
          headerTitleStyle: { fontSize: AVALON_BAR_TITLE_SIZE * scale, fontWeight: "800" },
          headerSubtitleStyle: { fontSize: AVALON_BAR_SUBTITLE_SIZE * scale },
          headerTitle: ios ? renderTitle : undefined,
        }}
      />
    </>
  );
}

/** What a tap on the chat's avatar or name opens. */
type AvalonChatDetails = { readonly open: () => void; readonly hint: string };

function AvalonChatHeaderTitle(props: {
  readonly title: string;
  readonly avatar: AvalonAvatarView;
  readonly face: AvalonFace | undefined;
  readonly task: { readonly state: AvalonRecordState; readonly late: boolean } | null;
  readonly detail: string | null;
  readonly details: AvalonChatDetails | null;
  readonly muted: boolean;
}) {
  const { width } = useWindowDimensions();
  const maxWidth = Math.max(120, width - (use(HeaderItemsWidthContext) ?? 160));
  return (
    <AvalonChatTitle
      title={props.title}
      avatar={props.avatar}
      face={props.face}
      task={props.task}
      detail={props.detail}
      maxWidth={maxWidth}
      muted={props.muted}
      onPress={props.details?.open}
      accessibilityHint={props.details?.hint}
    />
  );
}

function AvalonChatPage(props: {
  /** The route's host, for Reconnect while offline; unset in the dev fixture. */
  readonly environmentId?: EnvironmentId;
  /** A record's discussion: the record it is about, pinned under the bar. */
  readonly recordRef?: AvalonChatRecordRef | null;
  readonly orgId: string;
  readonly chatId: AvalonChatId;
  readonly title: string;
  /** Who the chat is with, for the title pill; unset until the inbox loads. */
  readonly avatar?: AvalonAvatarView;
  /** The agent a direct chat is with, for the empty chat's copy; null when unknown. */
  readonly agentName: string | null;
  /** The inbox's unread count for this chat; null until the inbox loads. */
  readonly unread: number | null;
  /** Null where nothing can be marked, such as the dev fixture. */
  readonly markRead: MarkRead | null;
  /** Interrupts a wake-up in this chat; null where nothing here can be stopped. */
  readonly stopLead?: StopLead | null;
  /** Whether the viewer may stop this agent's run here; the host still decides. */
  readonly mayStop?: (agentId: string, presence?: AvalonPresence) => boolean;
  /** A group's Stop all; null elsewhere or where the host can't. */
  readonly stopAll?: StopAll | null;
  /** The host says this person may not stop agents in this group. */
  readonly stopsRefused?: boolean;
  /** The viewer's mute for this chat's notifications; null until it can be set. */
  readonly mute?: { readonly muted: boolean; readonly toggle: () => void } | null;
  readonly state: AvalonChatScreenState;
  readonly viewer: AvalonFeedViewer;
  readonly onRetry: () => void;
  /** Null while older pages can't be read, such as offline. */
  readonly readHistory: ReadHistory | null;
  /** The chat's members from the inbox, for reactions; empty until it loads. */
  readonly members?: ReadonlyArray<AvalonChatMember>;
  readonly direct?: boolean;
  /** A direct chat's agent, which messages can wait on; null until the chat is known. */
  readonly waitingChat?: AvalonWaitingChat;
  /** The viewer's open waiting items from the inbox; null until it is read. */
  readonly waiting?: ReadonlyArray<AvalonWaitingItem> | null;
  /** The viewer owns this direct chat's lead, so a first run shows the intro. */
  readonly ownsLead?: boolean;
  /** This direct chat's lead, for its details and the owner's intro; null otherwise. */
  readonly lead?: {
    readonly open: () => void;
  } | null;
  /** What the owner of someone else's lead wrote for the people let message it. */
  readonly about?: string | null;
  /** The viewer may read this chat and no longer write in it: the line saying so. */
  readonly readOnly?: string | null;
  readonly retired?: AvalonRetiredChat | null;
  readonly groupNotice?: string | null;
  /** A paused agent's line over the composer (`AvalonPausedLine`). */
  readonly pausedLine?: ReactNode;
  /** Opens a group's details; null for any other chat. */
  readonly group?: (() => void) | null;
  /** A chat between two people: who may read it, and the other one's profile. */
  readonly pair?: { readonly privacy: string; readonly open: () => void } | null;
  /** A group's leads, which the composer offers on `@`. */
  readonly mentionable?: ReadonlyArray<AvalonMentionTarget>;
  readonly mentionNames?: ReadonlyArray<AvalonMentionName>;
  readonly onlyWhenNamed?: boolean;
  /** The host lets this person stop an agent's turn (`avalon.lead.interrupt`). */
  readonly canInterrupt?: boolean;
  /** The viewer's chats with an agent at work, from the inbox: a hand-off may have moved. */
  readonly workingChats?: ReadonlyArray<string>;
  /** A task chat's task, from the inbox until the chat's own stream says more. */
  readonly task?: AvalonChatTaskRef | null;
  /** One streaming draft's live text, read by its own row; unset where the chat carries it. */
  readonly draftText?: AvalonDraftText;
}) {
  const navigation = useNavigation();
  const lead = props.lead ?? null;
  const { mute } = props;
  // A lead's details hold its mute; a chat without them mutes on a tap (the chat's row shows the bell).
  const details: AvalonChatDetails | null =
    props.pair != null
      ? { open: props.pair.open, hint: "Opens their profile" }
      : lead !== null
        ? { open: lead.open, hint: "Opens this agent's details" }
        : props.group != null
          ? { open: props.group, hint: "Opens this group's details" }
          : mute == null
            ? null
            : {
                hint: mute.muted ? "Unmutes this chat" : "Mutes this chat",
                open: mute.toggle,
              };
  const topInset = useContentTopInset();
  const pageFocused = useIsFocused();
  const { state } = props;
  // A chat already on screen gives way to the ended message once its company's session ends.
  const revoked = useAvalonRevoked();
  const endedHere = props.environmentId !== undefined && revoked.includes(props.environmentId);
  const tasks = state._tag === "ready" ? avalonChatStatusLine(state.chat.value.widgets) : null;
  const avatar = props.avatar ?? { kind: "agent", seed: `chat:${props.chatId}` };
  const messages = state._tag === "ready" ? state.chat.value.messages : null;
  const presenceAll = livePresenceAll(state);
  const held = useAvalonLabelHold(presenceAll);
  // The face reads only the line's words, which no clock changes.
  const faceNow = useAvalonPresenceNow(false);
  const headerRow = avalonWorkingLines(presenceAll, faceNow, noStop, held).find(
    (row) => avalonAgentAvatar(row.presence.agentId).seed === avatar.seed,
  );
  // A direct chat's agent: alive in the bar while the chat is on screen.
  const headerFace: AvalonFace | undefined =
    avatar.kind !== "agent" || props.direct !== true || messages === null
      ? undefined
      : {
          state: avalonAgentFaceState(headerRow, avalonLastTurnFailed(messages)),
          landing: { turn: headerRow === undefined ? null : avalonFaceTurn(headerRow), messages },
          live: pageFocused && avalonLiveFaces({ direct: true, lines: [] }).header,
          quietSince: messages.at(-1)?.createdAt ?? null,
        };
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AvalonChatAppBar
        title={props.title}
        avatar={avatar}
        face={headerFace}
        presence={livePresence(state)}
        tasks={tasks ?? props.pair?.privacy ?? null}
        onBack={() => navigation.goBack()}
        details={details}
        task={props.task ?? null}
        muted={mute?.muted === true}
      />
      <ScreenContent surface="screen">
        {state._tag === "ready" && avalonChatFeedShown(state, endedHere) ? (
          <AvalonChatFeed
            // Paging, folds and follow belong to one chat.
            key={`${state.environmentId}:${props.chatId}`}
            orgId={props.orgId}
            title={props.title}
            environmentId={state.environmentId}
            chatId={props.chatId}
            agentName={props.agentName}
            chat={state.chat}
            connected={state.connected}
            offline={state.offline}
            error={state.error}
            onRetry={props.onRetry}
            viewer={props.viewer}
            readHistory={props.readHistory}
            unread={props.unread}
            markRead={props.markRead}
            presence={presenceAll}
            held={held}
            mayStop={props.mayStop ?? noStop}
            stopLead={props.stopLead ?? null}
            stopAll={props.stopAll ?? null}
            stopsRefused={props.stopsRefused ?? false}
            members={props.members ?? []}
            direct={props.direct}
            waitingChat={props.waitingChat ?? null}
            waiting={props.waiting ?? null}
            ownsLead={props.ownsLead ?? false}
            about={props.about ?? null}
            readOnly={props.readOnly ?? null}
            retired={props.retired ?? null}
            groupNotice={props.groupNotice ?? null}
            pausedLine={props.pausedLine ?? null}
            mentionable={props.mentionable}
            mentionNames={props.mentionNames}
            onlyWhenNamed={props.onlyWhenNamed === true}
            canInterrupt={props.canInterrupt ?? false}
            workingChats={props.workingChats ?? NO_CHATS}
            taskState={props.task?.state ?? null}
            recordRef={props.recordRef ?? null}
            draftText={props.draftText ?? null}
          />
        ) : (
          <AvalonChatStateView
            state={state._tag === "ready" ? ENDED_CHAT : state}
            orgId={props.orgId}
            chatId={props.chatId}
            environmentId={props.environmentId ?? null}
            onRetry={props.onRetry}
          />
        )}
      </ScreenContent>
      {state._tag === "loading" ? (
        <View pointerEvents="none" className="absolute inset-x-0" style={{ top: topInset }}>
          <LoadingStrip />
        </View>
      ) : null}
    </View>
  );
}

// A loaded chat whose session ended: the state view says so before it reads this.
const ENDED_CHAT = { _tag: "loading" } as const;
const NO_CHATS: ReadonlyArray<string> = [];
const NO_PRESENCE: ReadonlyArray<AvalonPresence> = [];

function AvalonChatStateView(props: {
  readonly state: Exclude<AvalonChatScreenState, { readonly _tag: "ready" }>;
  readonly orgId: string;
  readonly chatId: string;
  readonly environmentId: EnvironmentId | null;
  readonly onRetry: () => void;
}) {
  const navigation = useNavigation();
  const { state } = props;
  // A teammate doesn't run the host, so a lost session is access that ended, not a pairing to redo.
  const teammate = useAvalonAppShell() === "chatOnly";
  const lost = state._tag === "gone" && state.reason === "not_found";
  const environmentId = props.environmentId;
  const lostDraft = useAvalonTaskDiscussWords().lostDraft;
  const gt = useGT();
  const ended = useAvalonRevoked();
  const teammateEnded = useAvalonAccessEnded();
  const endedWords = useMessages();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host says this chat is gone for the reader (a task they no longer see): rescue the draft before leaving, never clearing text on failed copy or wiping attachments automatically
  useEffect(() => {
    if (!lost) return;
    let active = true;
    const leave = () =>
      resetRootStack(navigation, (stack) =>
        avalonStackWithoutChat(stack, props.chatId, avalonListRoute()),
      );
    const present = (result: AvalonRescueDraftResult) => {
      if (result._tag === "empty" || result._tag === "aborted") return;
      if (result._tag === "copied") {
        Dialog.alert(lostDraft);
        return;
      }
      if (result._tag === "copyFailed") {
        Dialog.alert(
          gt`You can no longer see that chat.`,
          result.attachmentCount > 0
            ? gt`Couldn't copy what you were writing. Your text and attachments are still saved on this device.`
            : gt`Couldn't copy what you were writing. Your draft is still saved on this device.`,
          [
            {
              text: gt`Copy text`,
              onPress: () => {
                void result.retryCopy().then(present);
              },
            },
            {
              text: gt`Discard`,
              style: "destructive",
              onPress: result.discard,
            },
            { text: gt`Keep draft`, style: "cancel" },
          ],
        );
        return;
      }
      if (result._tag === "copiedTextKeptAttachments") {
        Dialog.alert(
          gt`You can no longer see that chat.`,
          gt`What you were writing is copied, but its attachments couldn't be copied. They're still saved on this device until you discard them.`,
          [
            {
              text: gt`Discard`,
              style: "destructive",
              onPress: result.discard,
            },
            { text: gt`Keep`, style: "cancel" },
          ],
        );
        return;
      }
      Dialog.alert(
        gt`You can no longer see that chat.`,
        gt`Your draft attachments are still saved on this device until you discard them.`,
        [
          {
            text: gt`Discard`,
            style: "destructive",
            onPress: result.discard,
          },
          { text: gt`Keep`, style: "cancel" },
        ],
      );
    };
    if (environmentId === null) {
      leave();
      return;
    }
    void avalonRescueDraft(environmentId, props.orgId, props.chatId, {
      shouldClear: () => active,
    }).then((result) => {
      if (!active || result._tag === "aborted") return;
      leave();
      present(result);
    });
    return () => {
      active = false;
    };
  }, [lost, navigation, environmentId, props.orgId, props.chatId, lostDraft, gt]);
  const body = (() => {
    // The host ended this phone's session: say so, not "offline" with a Reconnect that can't help.
    if (environmentId !== null && ended.includes(environmentId)) {
      return (
        <AvalonSignedOutEmptyState
          reason={{
            kind: teammateEnded.includes(environmentId) ? "teammateEnded" : "ownerSignedOut",
          }}
        />
      );
    }
    switch (state._tag) {
      case "loading":
        return null;
      case "offline":
        return (
          <AvalonOfflineState environmentId={props.environmentId} resource="This chat loads" />
        );
      case "noHost":
        return (
          <AvalonSignedOutEmptyState
            reason={{
              kind: "noHost",
              teammate,
              avalonOnly: AVALON_ONLY,
              unreachable: false,
            }}
          />
        );
      case "unpaired":
        return <AvalonSignedOutEmptyState reason={{ kind: "unpaired", avalonOnly: AVALON_ONLY }} />;
      case "unauthorized":
        return (
          <AvalonSignedOutEmptyState
            reason={{ kind: "unauthorized", teammate, avalonOnly: AVALON_ONLY }}
          />
        );
      case "noIdentity":
        return <EmptyState variant="plain" {...avalonDeadEnd("noIdentity", endedWords)} />;
      case "gone":
        return (
          <EmptyState
            variant="plain"
            {...avalonChatGoneCopy(state.reason)}
            actionLabel={AVALON_CHAT_COPY.back}
            onAction={() =>
              resetRootStack(navigation, (stack) =>
                avalonStackWithoutChat(stack, props.chatId, avalonListRoute()),
              )
            }
          />
        );
      case "error":
        return (
          <View className="gap-3">
            <ErrorBanner message={state.message} />
            <View className="self-start">
              <Button
                tone="secondary"
                size="compact"
                label={AVALON_RETRY}
                onPress={props.onRetry}
              />
            </View>
          </View>
        );
    }
  })();
  // Scrolls, so at the largest text sizes a long reason and its button aren't cut off.
  return (
    <ScreenScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="grow justify-center p-4"
    >
      {body}
      {environmentId === null ? null : (
        <AvalonAnswerWaiting environmentId={environmentId} chatId={props.chatId} />
      )}
    </ScreenScrollView>
  );
}

const offlineTime = avalonWhenFormat("time");
const takeBackFailed = async () => {
  const m = await getMessages();
  Dialog.alert(
    m(msg("Couldn't take this message back.")),
    m(msg("It may still send. Check its status before trying again.")),
  );
};

// A row counts as seen once half of it shows, or once it fills half the screen: a message taller
// than two screens never shows half of itself. A row peeking under the edge still lights the pill.
const SEEN_ROW_CONFIGS = [
  { id: "avalon-seen-row", itemVisiblePercentThreshold: 50 },
  { id: "avalon-seen-area", viewAreaCoveragePercentThreshold: 50 },
] as const;

type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;
const timeFormat = avalonWhenFormat("time");
// A message's time, said quietly where it changed since the line above (`avalonFeedDisplay`).
const formatHeadTime = (iso: string) => timeFormat.format(new Date(iso));
// ControlPill's height (44, 48 on Android) and the pb-4 under it.
const NEW_MESSAGES_PILL_COVERAGE = Platform.OS === "android" ? 64 : 60;

function AvalonChatFeed(props: {
  readonly orgId: string;
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly chatId: AvalonChatId;
  readonly agentName: string | null;
  /** What the viewer made their lead for, shown on the first-run intro. */
  readonly chat: AvalonSynced<AvalonChatState>;
  readonly connected: boolean;
  /** Known unreachable, not just still on its first connection attempt. */
  readonly offline: boolean;
  /** The stream failed after the feed loaded. */
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly viewer: AvalonFeedViewer;
  readonly readHistory: ReadHistory | null;
  readonly unread: number | null;
  readonly markRead: MarkRead | null;
  readonly presence: ReadonlyArray<AvalonPresence>;
  /** The chat's label hold, shared with the bar's face. */
  readonly held: AvalonLabelHoldSnapshot;
  readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
  readonly stopLead: StopLead | null;
  readonly stopAll: StopAll | null;
  readonly stopsRefused: boolean;
  readonly members: ReadonlyArray<AvalonChatMember>;
  /** Undefined until the chat is read: its cards show their neutral form meanwhile. */
  readonly direct: boolean | undefined;
  readonly waitingChat: AvalonWaitingChat;
  readonly waiting: ReadonlyArray<AvalonWaitingItem> | null;
  readonly ownsLead: boolean;
  readonly about: string | null;
  readonly readOnly: string | null;
  readonly retired: AvalonRetiredChat | null;
  /** Said over the composer of a group whose answering agent is retired. */
  readonly groupNotice: string | null;
  readonly pausedLine: ReactNode;
  readonly mentionable?: ReadonlyArray<AvalonMentionTarget>;
  readonly mentionNames?: ReadonlyArray<AvalonMentionName>;
  readonly onlyWhenNamed?: boolean;
  readonly canInterrupt: boolean;
  readonly workingChats: ReadonlyArray<string>;
  /** A task chat's task state; its pin reads the rest itself, so its changes skip the list. */
  readonly taskState: AvalonRecordState | null;
  readonly recordRef: AvalonChatRecordRef | null;
  readonly draftText: AvalonDraftText | null;
}) {
  const gt = useGT();
  const taskWords = useAvalonTaskDiscussWords();
  const hasTask = props.taskState !== null;
  // A dropped task's chat stays to read; the host refuses a new message in it.
  const readOnly = props.readOnly ?? (props.taskState === "dropped" ? taskWords.dropped : null);
  const listRef = useRef<LegendListRef>(null);
  const editorRef = useRef<ComposerEditorHandle>(null);
  const composerRef = useRef<AvalonComposerHandle>(null);
  const [deletedText, setDeletedText] = useState<{
    readonly id: string;
    readonly body: string;
    readonly replyTarget: AvalonReplyTarget | null;
    readonly pendingRef: AvalonPendingRef | null;
    readonly personId: AvalonFeedViewer["personId"];
  } | null>(null);
  const deletedId = deletedText?.id;
  const dismissDeleted = useCallback(() => {
    setDeletedText((current) => (current?.id === deletedId ? null : current));
  }, [deletedId]);
  const dragging = useRef(false);
  const lastScroll = useRef({ offset: 0, content: 0 });
  const endRoom = useRef(0);
  const endReleased = useRef<number | null>(null);
  const markedSeq = useRef(0);
  const attemptedSeq = useRef(0);
  const marking = useRef(false);
  const focused = useIsFocused();
  const navigation = useNavigation();
  const dayStartMs = useLocalDayStartMs();
  const lastRequest = useRef(0);
  const reduceMotion = useReduceMotionEnabled();
  // A stand-in computer's chat says whose it is before anyone types into it, in its own room
  // under the bar so it never covers a message. Pinned cards share that slot.
  const standIn = useAvalonStandIn(props.environmentId);
  const pins = useAvalonChatPins({
    environmentId: props.environmentId,
    orgId: AvalonOrgId.make(props.orgId),
    chatId: props.chatId,
    personId: props.viewer.personId,
    members: props.members,
  });
  const barSpace = useContentTopInset();
  const hasTopSlot = standIn !== null || pins.visible || hasTask || props.recordRef !== null;
  const barOverlap = hasTopSlot ? 0 : barSpace;
  const markdownStyle = useMarkdownPreviewStyles().nativeTextStyle;
  const ownMarkdownStyle = useMarkdownStyleIn(markdownStyle, "text-user-bubble-foreground");
  const updateMarkdownStyle = useMarkdownStyleIn(markdownStyle, "text-foreground-muted");
  // Each open gets its own sheet, so a dismissal the list never heard of can't block the next.
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [actions, setActions] = useState<{ readonly messageId: string; readonly open: number }>({
    messageId: "",
    open: 0,
  });
  const openActions = (messageId: string) =>
    setActions((current) => ({ messageId, open: current.open + 1 }));
  const actionsFor = actions.messageId === "" ? null : actions.messageId;
  const [receiptFor, setReceiptFor] = useState<string | null>(null);
  const safeBottom = useSafeAreaInsets().bottom;
  // Clears the home indicator; the keyboard offset gives that space back while the keyboard is up.
  const composerInset = Math.max(safeBottom, AVALON_COMPOSER_GUTTER);
  const keyboardOffset = composerInset - AVALON_COMPOSER_GUTTER;
  // As in the thread feed: the composer overlays the feed, whose end inset tracks the composer's
  // measured height, safe area included, and the keyboard.
  const contentInsetEndAdjustment = useSharedValue(
    AVALON_COMPOSER_COLLAPSED_HEIGHT + composerInset,
  );
  const [composerHeight, setComposerHeight] = useState(
    AVALON_COMPOSER_COLLAPSED_HEIGHT + composerInset,
  );
  const [listHeight, setListHeight] = useState(0);
  const overlayRef = useRef<ComponentRef<typeof View>>(null);
  const [editing, setEditing] = useState<AvalonMessage | null>(null);
  const onComposerLayout = (event: LayoutChangeEvent) => {
    // The feed keeps its place behind an edit, which only stands over it.
    if (editing !== null) return;
    contentInsetEndAdjustment.set(event.nativeEvent.layout.height);
    setComposerHeight(event.nativeEvent.layout.height);
  };
  // Android can lose IME hide callbacks on backgrounding, as in the thread feed: hold the composer
  // down on resume until the keyboard reports again or the composer is focused.
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const [keyboardSuspect, setKeyboardSuspect] = useState(false);
  const composerFocused = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState on Android to mark keyboard state suspect when the app resumes
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setKeyboardSuspect(!composerFocused.current);
    });
    return () => subscription.remove();
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the suspect flag whenever the native keyboard reports a visibility or height change
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Any native keyboard report clears the suspect flag set when the app resumed.
    setKeyboardSuspect(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Any keyboard visibility or height report clears the suspect flag set when the app resumed.
  }, [keyboardVisible, keyboardHeight]);
  // The keyboard scroll view carries the list's end with the keyboard; it must not be re-pinned
  // meanwhile. When it began, or null: a lost finished event expires (`avalonKeyboardMoving`).
  const keyboardSince = useRef<number | null>(null);
  // The field being typed in, in a card mid-feed: its bottom is scrolled clear of the composer.
  // The keyboard scroll view puts the offset back whenever the keyboard rises or changes height,
  // so this runs after each of those, not only on focus.
  const revealed = useRef<ComponentRef<typeof View>>(null);
  const showRevealed = () => {
    const target = revealed.current;
    overlayRef.current?.measureInWindow((_x, overlayTop) =>
      target?.measureInWindow((_tx, top, _w, height) => {
        const list = listRef.current;
        const overshoot = top + height + 12 - overlayTop;
        if (list === null || overshoot <= 0) return;
        void list.scrollToOffset({
          offset: list.getState().scroll + overshoot,
          animated: !reduceMotion,
        });
      }),
    );
  };
  const keyboardShown = useEffectEvent(showRevealed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the native keyboard's moves, and the app's return, so the feed's re-pin waits for them
  useEffect(() => {
    const began = () => {
      keyboardSince.current = Date.now();
    };
    const settled = () => {
      keyboardSince.current = null;
    };
    const subscriptions = [
      KeyboardEvents.addListener("keyboardWillShow", began),
      KeyboardEvents.addListener("keyboardWillHide", began),
      KeyboardEvents.addListener("keyboardDidShow", () => {
        settled();
        keyboardShown();
      }),
      KeyboardEvents.addListener("keyboardDidHide", settled),
      AppState.addEventListener("change", (state) => {
        if (state === "active") settled();
      }),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  const keyboardMoving = () => avalonKeyboardMoving(keyboardSince.current, Date.now());
  const reveal = (target: ComponentRef<typeof View>) => {
    revealed.current = target;
    if (KeyboardController.isVisible() && !keyboardMoving()) showRevealed();
  };
  // iOS sends no will-hide until the finger lets go of an interactive close; read at the drag's end.
  const keyboardDragged = useSharedValue(false);
  useKeyboardHandler(
    {
      onInteractive: () => {
        "worklet";
        keyboardDragged.value = true;
      },
    },
    [],
  );
  const onComposerFocus = (focused: boolean) => {
    composerFocused.current = focused;
    if (!focused) return;
    setKeyboardSuspect(false);
    revealed.current = null;
  };
  const openLink = useOpenPullRequest();
  const [heldPaging, setPaging] = useState<AvalonPaging>(initialAvalonPaging);
  const [follow, setFollow] = useState(() =>
    initialAvalonFeedFollow(
      avalonLatestReadableSeq(props.chat.value.messages, props.chat.value.presence),
    ),
  );

  const live = props.chat.value;
  const paging = avalonActivePaging(heldPaging, live);
  const outbox = useAtomValue(avalonOutbox.chatAtom(props.environmentId, props.chatId));
  const params: unknown = useRoute().params;
  const landOn =
    typeof params === "object" && params !== null && "message" in params
      ? String(params.message)
      : null;
  const viewerMemberId = avalonViewerMemberId(props.members, props.viewer.personId);
  const waitingKey =
    props.viewer.personId === null
      ? null
      : {
          environmentId: props.environmentId,
          personId: props.viewer.personId,
          chatId: props.chatId,
        };
  const [heldLine, setHeldLine] = useState<AvalonNewLineHold | null>(null);
  const newLine = avalonNextNewLineHold(
    heldLine,
    props.chatId,
    avalonOwnReadSeq(live, viewerMemberId),
    heldLine?.upTo ?? avalonLatestReadableSeq(live.messages, live.presence),
  );
  if (newLine !== heldLine) setHeldLine(newLine);
  // Apart from `follow`, so a scroll recomputes only where the feed stands, not its rows.
  const feed = useAvalonFeedRowsKept({
    chatId: props.chatId,
    live,
    earlier: paging.earlier,
    exhausted: paging.exhausted,
    outbox,
    viewer: props.viewer,
    dayStart: new Date(dayStartMs),
    direct: props.direct !== false,
    formatTime: formatHeadTime,
    landOn,
    caughtUp: props.chat.live,
    ownsLead: props.ownsLead,
    agentName: props.agentName,
    retired: props.retired !== null,
    readOnly: readOnly !== null,
    newLine,
    buttonsInMenu: true,
    waiting: props.waiting,
  });
  const { streamed, messages, widgets, feedRows, rows, landIndex, openRow, earlierPage } = feed;
  const queueHead = feed.pending.find(
    (entry) => entry.state === "waiting" || entry.state === "sending",
  );
  const { followsEnd, unseen } = avalonChatFeedFollow(
    feed.visibleMessages,
    follow,
    props.viewer.personId,
  );
  const echoedKey = feed.echoed.join("\n");
  useAvalonOutboxAnnouncements(outbox, echoedKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees outbox entries once the stream carries their message
  useEffect(() => {
    if (echoedKey !== "") avalonOutbox.forgetEchoed(new Set(echoedKey.split("\n")));
  }, [echoedKey]);
  const replyRetry = useAvalonReplyRetry(
    avalonClient.retryReply,
    appAtomRegistry,
    props.environmentId,
    useMessages(),
  );
  const reactorWords = useMessages();
  const reactions = useAvalonChatReactions({
    environmentId: props.environmentId,
    members: props.members,
    viewer: props.viewer,
    reactions: streamed.reactions,
    resolve: reactorWords,
  });
  const { canReact } = reactions;
  // This person's last send here, from the composer or a tapped prompt: the composer's Stop waits on it.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const markSent = () => setSentAt(avalonNowMs());
  const waiting = useAvalonWaiting(avalonWaiting, avalonWaitingWatcher, {
    key: waitingKey,
    chat: props.waitingChat,
    live: props.connected && props.chat.live,
    presence: props.presence,
    messages: props.chat.value.messages,
  });
  // Per wake-up, so a new run starts with a fresh Stop and one agent's Stop never shows on another.
  const chatStops = useAvalonChatStops({
    stopLead: props.stopLead,
    stopAll: props.stopAll,
    direct: props.direct,
    holdWaiting: waiting.stopped,
  });
  const { stops, composerStops, stopRefused } = chatStops;
  const onStop = props.stopLead === null ? null : chatStops.onStop;
  const onStopAll = props.stopLead === null || props.stopAll === null ? null : chatStops.onStopAll;
  const openingLine = useRef(false);
  // The message a row opened, tinted a moment once it has loaded so the eye lands on it.
  const [markDone, setMarkDone] = useState<string | null>(null);
  // Where the chat was opened (`openRow.key`), once it has gone there or the reader has called
  // the search off.
  const [arrived, setArrived] = useState<string | null>(null);
  // LegendList grows an empty list to its frame, under both insets, which hid the intro under the
  // composer; the visible height ends it above the composer instead.
  const emptyMinHeight =
    rows.length === 0 && listHeight > 0
      ? Math.max(0, listHeight - barOverlap - composerHeight)
      : null;
  const loading = paging.request !== null;
  const canLoadEarlier = props.readHistory !== null && earlierPage !== null;
  const { latestSeq, showIntro } = feed;
  const { connected, markRead, unread } = props;
  const appActive = useAppActive();
  const onScreen = focused && appActive;
  const visibleEnd = followsEnd && onScreen && connected && props.chat.live;
  const pageFailed = paging.error !== null;
  const seesEnd = visibleEnd && !avalonFeedOpening(feed, { landOn, landed: arrived, pageFailed });
  const reading = useRef({ markRead, seesEnd, latestSeq, unread, connected, focused: onScreen });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what the reader has seen, one call in flight at a time
  useEffect(() => {
    const next = { markRead, seesEnd, latestSeq, unread, connected, focused: onScreen };
    if (avalonMarkReadRearms(reading.current, next)) attemptedSeq.current = markedSeq.current;
    reading.current = next;
    // Re-reads the latest inputs when a call settles, so a message that arrived meanwhile is marked.
    const send = () => {
      const current = reading.current;
      // A call can settle in the background before React has drawn that the app left the screen.
      if (current.markRead === null || marking.current || !isAppActive()) return;
      const seq = avalonSeqToMarkRead({
        ...current,
        markedSeq: markedSeq.current,
        attemptedSeq: attemptedSeq.current,
      });
      if (seq === null) return;
      marking.current = true;
      attemptedSeq.current = seq;
      void current.markRead(seq).then((marked) => {
        marking.current = false;
        if (marked) markedSeq.current = Math.max(markedSeq.current, seq);
        send();
      });
    };
    send();
  }, [markRead, seesEnd, latestSeq, unread, connected, onScreen]);

  // Read by scroll callbacks in the same frame as the reader's drag, before React renders.
  const followRef = useRef(follow);
  const transition = (event: AvalonFeedFollowEvent) => {
    const next = resolveAvalonFeedFollow(followRef.current, event);
    if (next === followRef.current) return;
    followRef.current = next;
    setFollow(next);
  };
  const reconnect = useAvalonReconnect(props.environmentId);
  const slow = useAvalonSlowRefresh(props.connected && !props.chat.live);
  const notice = avalonStaleNotice(
    {
      connected: props.connected,
      offline: props.offline,
      live: props.chat.live,
      savedAt: props.chat.savedAt,
      slow,
    },
    reconnect.status,
    (date) => offlineTime.format(date),
  );

  const loadEarlier = () => {
    const read = props.readHistory;
    if (read === null || earlierPage === null || loading) return;
    const request = ++lastRequest.current;
    // Starts from the paging that fits the stream, so pages dropped by a reset stay dropped.
    setPaging({
      ...paging,
      anchorSeq: paging.anchorSeq ?? live.messages[0]?.seq ?? null,
      request,
      error: null,
    });
    transition({ type: "page-start" });
    void read(earlierPage).then((exit) => {
      // A newer request or a remount owns the state now.
      if (lastRequest.current !== request) return;
      setPaging((current) =>
        Exit.isSuccess(exit)
          ? {
              ...current,
              earlier: applyAvalonChatHistory(current.earlier, exit.value),
              exhausted: !exit.value.hasMore,
              request: null,
            }
          : { ...current, request: null, error: AVALON_CHAT_COPY.earlierFailed },
      );
      transition({
        type: "page-settled",
        added: Exit.isSuccess(exit) && exit.value.messages.length > 0,
      });
    });
  };

  const seekBefore = feed.landPage?.beforeSeq ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads back, a page at a time, to the message the chat was opened on; stops at the chat's start or a failed page
  useEffect(() => {
    if (seekBefore === null || pageFailed || loading || !canLoadEarlier) return;
    if (arrived === landOn) return;
    loadEarlier();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- loadEarlier is rebuilt each render and reads the page these name.
  }, [seekBefore, pageFailed, loading, canLoadEarlier, landOn, arrived]);

  const openKind = openRow?.kind ?? null;
  const openKey = openRow?.key ?? null;
  const openIndex = openRow?.index ?? -1;
  const openViewPosition = openKind === "land" ? 0.45 : (openRow?.viewPosition ?? 0);
  // Bumped by whatever takes the reader elsewhere: an opening scroll settles some frames later.
  const landScroll = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opening scroll that settles after the feed is gone moves nothing
  useEffect(() => () => void (landScroll.current += 1), []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list, outside React, to the requested message or the "New" line on open
  useEffect(() => {
    if (openKind === null || openKey === null || openIndex < 0) return;
    if (openKind === "new-line" ? arrived !== null : arrived === openKey) return;
    // Leave the scroll position alone when the reader already moved away before the backlog arrived.
    if (openKind === "new-line" && !followsEnd && !openingLine.current) return setArrived(openKey);
    // Let go of the end first, so the list's pin to its end can't take the reader back down.
    if (followsEnd) {
      if (openKind === "new-line") openingLine.current = true;
      return transition({ type: "land", seq: reading.current.latestSeq });
    }
    openingLine.current = false;
    // oxlint-disable-next-line react/set-state-in-effect -- the read mark waits for this scroll, which only the mounted list can take.
    setArrived(openKey);
    const list = listRef.current;
    if (list === null) return;
    const token = (landScroll.current += 1);
    // Landing on the newest message is being at the end: nothing scrolls there later to say so.
    void list
      .scrollToIndex({ index: openIndex, animated: false, viewPosition: openViewPosition })
      .then(() => {
        const { away, holding } = followRef.current;
        if (token !== landScroll.current || away || holding) return;
        const at = list.getState();
        // `isAtEnd` can still be from before the move, so the end must also fit below where the row
        // was placed. A short chat is padded above its rows, so there the whole feed is measured.
        const room = at.contentLength - at.positionAtIndex(openIndex);
        const size = at.sizeAtIndex(openIndex) ?? 0;
        const below = at.scrollLength * (1 - openViewPosition) + size * openViewPosition;
        const allShows = at.contentLength + barOverlap <= at.scrollLength + 1;
        if (at.isAtEnd && (allShows || room <= below)) transition({ type: "jump-to-end" });
      });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- transition reads only refs and the stable setFollow.
  }, [openKind, openKey, openIndex, openViewPosition, followsEnd, listRef, arrived, barOverlap]);
  const marked = landOn !== null && landIndex >= 0 && markDone !== landOn;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the mark on the message a row opened lasts a moment, then goes
  useEffect(() => {
    if (!marked || landOn === null) return;
    return scheduleAvalonBounded({ delayMs: AVALON_LAND_MARK_MS, maxRuns: 1 }, () =>
      setMarkDone(landOn),
    );
  }, [marked, landOn]);

  const pinToEnd = (animated: boolean) => {
    // The list's own end, as maintainScrollAtEnd pins it: scrollToEnd counts the presence footer
    // twice and overshoots by its height.
    const list = listRef.current;
    if (list === null) return;
    const { contentLength, scrollLength } = list.getState();
    void list.scrollToOffset({ offset: contentLength - scrollLength, animated });
  };
  const atEnd = () => {
    const list = listRef.current?.getState();
    if (list === undefined) return true;
    if (endReleased.current !== list.contentLength) endReleased.current = null;
    const isAtEnd = avalonFeedAtEnd(list, endRoom.current, endReleased.current);
    if (isAtEnd && endRoom.current > 0) endReleased.current = list.contentLength;
    return isAtEnd;
  };
  const checkEnd = (glide = false) => {
    const isAtEnd = atEnd();
    // The list skips its own re-pin while its opening scroll runs; following, pin it ourselves.
    if (avalonRepinsEnd(followRef.current, isAtEnd, dragging.current || keyboardMoving())) {
      pinToEnd(glide);
    }
    transition({ type: "end-check", isAtEnd });
  };
  const leftEndByHand = () => transition({ type: "navigated", seq: reading.current.latestSeq });
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.y;
    const content = event.nativeEvent.contentSize.height;
    // Only the reader lets go of the end: a drag, or a move up with the content unchanged (VoiceOver,
    // a scroll command). A layout, a late measure or the list's own re-pin never does.
    const movedUp =
      offset < lastScroll.current.offset - 1 && content === lastScroll.current.content;
    lastScroll.current = { offset, content };
    const by = { dragging: dragging.current, movedUp, keyboardMoving: keyboardMoving() };
    if ((by.dragging || movedUp) && avalonLeftEndByHand({ ...by, atEnd: atEnd() })) leftEndByHand();
    checkEnd();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list's own signal that it re-pinned to its end, which a scroll event can read a frame early
  useEffect(
    () => listRef.current?.getState().listen("isAtEnd", () => checkEnd()),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- checkEnd and transition read only refs and the stable setFollow.
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- no scroll follows the keyboard's last frame, and an iOS drag that closed it can leave the list short of the end the model follows
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const settled = () => {
      keyboardSince.current = null;
      checkEnd(true);
    };
    const subscriptions = [
      KeyboardEvents.addListener("keyboardDidShow", settled),
      KeyboardEvents.addListener("keyboardDidHide", settled),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- checkEnd and transition read only refs and the stable setFollow.
  }, []);

  const markSeen = ({ viewableItems }: OnViewableItemsChangedInfo<AvalonChatRow>) => {
    const seq = Math.max(
      0,
      ...viewableItems.map((token) =>
        token.item.type === "pending"
          ? 0
          : avalonRowSeq(token.item.type === "cards" ? token.item.cards.at(-1)! : token.item),
      ),
    );
    if (seq > 0) transition({ type: "seen", seq });
  };
  const seenPairs: ViewabilityConfigCallbackPairs<AvalonChatRow> = SEEN_ROW_CONFIGS.map(
    (viewabilityConfig) => ({ viewabilityConfig, onViewableItemsChanged: markSeen }),
  );

  const jumpToEnd = () => {
    transition({ type: "jump-to-end" });
    pinToEnd(!reduceMotion);
  };
  // Every message a row draws, for a reply's quote and a jump to the message it answers.
  const messageRows = new Map<string, MessageRow>();
  for (const row of rows) {
    if (row.type === "message") messageRows.set(row.message.messageId, row);
    else if (row.type === "cards")
      for (const one of [row.first, ...row.cards]) messageRows.set(one.message.messageId, one);
  }
  const jumpToMessage = (messageId: string, viewPosition: number) => {
    landScroll.current += 1;
    const index = rows.findIndex(
      (row) =>
        ((row.type === "message" || row.type === "relay" || row.type === "system") &&
          row.message.messageId === messageId) ||
        (row.type === "cards" &&
          [row.first, ...row.cards].some((one) => one.message.messageId === messageId)),
    );
    if (index < 0) {
      // Not loaded: open the chat on it, which reads back to it. Asked again, it looks again.
      if (arrived === messageId) setArrived(null);
      if (pageFailed) setPaging({ ...paging, error: null });
      return navigation.setParams({ message: messageId });
    }
    leftEndByHand();
    void listRef.current?.scrollToIndex({ index, animated: !reduceMotion, viewPosition });
  };
  // A row keeps the handlers it was last drawn with, and a page landing above doesn't redraw it.
  const jumpToQuoted = useEffectEvent((messageId: string) => jumpToMessage(messageId, 0.3));
  const authorOf = (row: MessageRow) => (row.own ? reactorWords(msg("You")) : row.authorLabel);
  const replyTargetOf = (
    messageId: AvalonMessageId | null | undefined,
  ): AvalonReplyTarget | null => {
    if (messageId == null) return null;
    const row = messageRows.get(messageId);
    return row === undefined ? null : avalonReplyTarget(row.message, authorOf(row));
  };
  const quoteOf = (messageId: AvalonMessageId | null | undefined): AvalonQuoted | null => {
    if (messageId == null) return null;
    const target = replyTargetOf(messageId);
    const onOpen = () => jumpToQuoted(messageId);
    return target === null
      ? { author: null, line: reactorWords(msg("An earlier message")), onOpen }
      : { author: target.author, line: target.line, onOpen };
  };
  const canReply = feed.composer === "open";
  const canEditMessage = useAtomValue(avalonClient.editMessage.permissionAtom(props.environmentId));
  const canDeleteMessage = useAtomValue(
    avalonClient.deleteMessage.permissionAtom(props.environmentId),
  );
  const runEditMessage = useAtomCommand(avalonClient.editMessage, { reportFailure: false });
  const runDeleteMessage = useAtomCommand(avalonClient.deleteMessage, { reportFailure: false });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // A chat that stops taking messages loses its composer, and the edit in it.
  if (editing !== null && !canReply) setEditing(null);
  const openEditMessage = (message: AvalonMessage) => {
    composerRef.current?.settle();
    setEditError(null);
    setEditing(message);
  };

  const cancelEdit = () => {
    if (!savingEdit) setEditing(null);
  };
  useHardwareBack(editing !== null, () => {
    cancelEdit();
    return true;
  });

  const saveEditedMessage = (body: string) => {
    const target = editing;
    if (target === null || savingEdit) return;
    setSavingEdit(true);
    setEditError(null);
    void runEditMessage({
      environmentId: props.environmentId,
      input: { chatId: props.chatId, messageId: target.messageId, body },
    }).then((result) => {
      setSavingEdit(false);
      if (AsyncResult.isFailure(result)) {
        avalonHaptics.error();
        setEditError(
          avalonFailureText(
            squashAtomCommandFailure(result),
            AVALON_CHAT_COPY.editMessageFailed,
            undefined,
            reactorWords,
          ),
        );
        return;
      }
      avalonHaptics.selection();
      setEditing(null);
    });
  };

  const askDeleteMessage = (message: AvalonMessage) => {
    void Dialog.confirm({
      title: reactorWords(AVALON_CHAT_COPY.deleteMessageTitle),
      message: reactorWords(AVALON_CHAT_COPY.deleteMessageDetail),
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => {
        void runDeleteMessage({
          environmentId: props.environmentId,
          input: { chatId: props.chatId, messageId: message.messageId },
        }).then((result) => {
          if (AsyncResult.isFailure(result)) {
            Dialog.alert(
              gt`Couldn't delete message`,
              avalonFailureText(
                squashAtomCommandFailure(result),
                AVALON_CHAT_COPY.deleteMessageFailed,
                undefined,
                reactorWords,
              ),
            );
            return;
          }
          setEditing((current) => (current?.messageId === message.messageId ? null : current));
        });
      },
    });
  };
  const canImport = useEngineMayImport(props.environmentId);

  // What is working for this chat: only while the feed is live, as a stale turn may be over.
  const turnsHere = props.connected && props.chat.live ? live.presence : NO_PRESENCE;
  const workingAtom = avalonClient.chatWorking({
    environmentId: props.environmentId,
    input: { chatId: props.chatId },
  });
  const workingRead = useAtomValue(workingAtom);
  const rereadKey = avalonWorkingRereadKey({
    presence: turnsHere,
    workingChats: props.workingChats,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's hand-offs again when a turn here or another chat's work starts or ends; the host pushes those, never a timer
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the atom is keyed by this chat; the key is what moves.
    appAtomRegistry.refresh(workingAtom);
  }, [rereadKey]);
  const presenceNow = useAvalonPresenceNow(
    turnsHere.some((presence) => presence.state === "stalled"),
  );
  const workingInput = {
    presence: turnsHere,
    widgets: live.widgets,
    messages,
    handoffs: Option.getOrNull(AsyncResult.value(workingRead))?.handoffs ?? [],
    workingChats: props.workingChats,
    agentNames: props.viewer.agentNames,
    now: presenceNow,
  };
  // The work trail over the composer, in place of a sheet: what each agent is doing, its own Stop.
  const trail = useAvalonChatWorkTrail({
    ...workingInput,
    mayStop: props.mayStop,
    stops: composerStops,
  });
  const opens = new Map(
    avalonChatWorkingItems(workingInput).map((item) => [item.key, item.open] as const),
  );
  const openStep = (step: AvalonWorkTrailStep) => {
    const open = opens.get(step.key) ?? null;
    if (open === null || open.kind === "end") return null;
    if (open.kind === "chat")
      return () =>
        navigation.navigate("AvalonChat", {
          environmentId: props.environmentId,
          orgId: props.orgId,
          chatId: open.chatId,
        });
    return () => jumpToMessage(open.messageId, 0.3);
  };
  const { themeAppearance } = useAppearancePreferences();
  const showScrollToEnd = !followsEnd && rows.length > 0;
  // What floats over the feed's end, so its last lines can still scroll clear of it. The work
  // trail and the queue sit in the composer's own measured space, so only the pill floats.
  const endCoverage = unseen > 0 ? NEW_MESSAGES_PILL_COVERAGE : 0;
  const leavingRoom = endCoverage;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scroll callbacks read, in the drag's frame, the part of the room that goes at the end
  useEffect(() => {
    endRoom.current = leavingRoom;
  }, [leavingRoom, endRoom]);

  const openTarget = useAvalonOpenTarget(props.environmentId, props.orgId);
  const onLinkPress = (href: string) => {
    const url = avalonLinkToOpen(href);
    if (url !== null) void openLink(url);
  };

  const sendingSample = useRef(false);
  const keepFailedSample = (body: string, reason: string) => {
    const composer = composerRef.current;
    if (composer !== null) void composer.failDraft(body, reason);
    else Dialog.alert(reason);
  };
  const sendSample = (body: string) => {
    if (sendingSample.current) return;
    sendingSample.current = true;
    void avalonOutbox
      .enqueue({
        environmentId: props.environmentId,
        chatId: props.chatId,
        body,
      })
      .then(async (queued) => {
        if (queued._tag === "full") {
          keepFailedSample(body, AVALON_COMPOSER_COPY.tooMany);
          return;
        }
        if (queued._tag === "too_long") {
          keepFailedSample(
            body,
            reactorWords(msg("Couldn't send that prompt because it's over the message limit.")),
          );
          return;
        }
        if (!queued.saved && (await avalonOutbox.discard(queued.entry.clientMessageId)) !== null) {
          keepFailedSample(body, AVALON_COMPOSER_COPY.notSaved);
          return;
        }
        markSent();
        jumpToEnd();
        void deliverAvalonOutbox();
      })
      .catch(() => {
        keepFailedSample(
          body,
          reactorWords(
            msg("Couldn't send this message right now. Your draft is still here. Send it again."),
          ),
        );
      })
      .finally(() => {
        sendingSample.current = false;
      });
  };
  const renderMessage = (
    item: Extract<AvalonFeedRow, { readonly type: "message" }>,
    group?: AvalonCardGroupRow,
  ) => {
    const { message } = item;
    const widget = message.widgetId === null ? undefined : widgets.get(message.widgetId);
    const reacting = reactions.forMessage(message, widget);
    const time = formatHeadTime(message.createdAt);
    const head = feed.display.get(item.key)?.head ?? null;
    const replies = canReply && message.status === "posted" && message.author._tag !== "system";
    const ownModifiable =
      canReply && props.connected && avalonCanModifyOwnMessage(message, props.viewer.personId);
    const hasActions =
      message.status !== "deleted" &&
      (reacting.onReact !== null ||
        (ownModifiable && (canEditMessage || canDeleteMessage)) ||
        message.body.trim().length > 0 ||
        ((message.attachments?.length ?? 0) > 0 &&
          (replies || (canImport && avalonImportable(message).length > 0))));
    return (
      <>
        <AvalonMessageBubble
          row={item}
          markdownStyle={markdownStyle}
          ownMarkdownStyle={ownMarkdownStyle}
          updateMarkdownStyle={updateMarkdownStyle}
          direct={props.direct}
          onPressPreview={setPreviewFile}
          onOpenPerson={(personId) =>
            navigation.navigate("AvalonProfile", {
              environmentId: props.environmentId,
              orgId: props.orgId,
              personId,
            })
          }
          onOpenActions={hasActions ? () => openActions(message.messageId) : null}
          time={head !== null && head.endsWith(time) ? time : null}
          replyQuote={quoteOf(message.replyTo)}
          onReply={
            replies
              ? () => composerRef.current?.reply(avalonReplyTarget(message, authorOf(item)))
              : null
          }
          onEdit={ownModifiable && canEditMessage ? () => openEditMessage(message) : null}
          onDelete={ownModifiable && canDeleteMessage ? () => askDeleteMessage(message) : null}
          onJumpToStart={() => jumpToMessage(message.messageId, 0)}
          onOpenReceipt={() => setReceiptFor(message.messageId)}
          onLinkPress={onLinkPress}
          widget={widget}
          papers={feed.papers.get(message.widgetId ?? "")}
          environmentId={props.environmentId}
          viewerPersonId={props.viewer.personId}
          firstName={props.viewer.firstName ?? null}
          heldFor={avalonHeldCardAgent(message.author, props.viewer, props.retired?.name ?? null)}
          readOnly={readOnly !== null}
          agentNames={props.viewer.agentNames}
          reactions={reacting.chips}
          onReact={reacting.onReact}
          {...(group === undefined
            ? {}
            : {
                group: {
                  question:
                    group.question?.message.widgetId == null
                      ? undefined
                      : widgets.get(group.question.message.widgetId),
                  cards: group.cards.map((card) =>
                    card.message.widgetId === null ? undefined : widgets.get(card.message.widgetId),
                  ),
                  papers: feed.papers,
                },
              })}
        />
      </>
    );
  };

  const renderItem = ({ item }: { readonly item: AvalonChatRow }) => {
    switch (item.type) {
      case "message":
        return renderMessage(item);
      case "footer":
        return (
          <AvalonReplyFooter
            standalone
            message={item.message}
            onOpenReceipt={() => setReceiptFor(item.message.messageId)}
          />
        );
      case "cards":
        return renderMessage(item.first, item);
      case "system": {
        const { retry } = item;
        return (
          <AvalonSystemLine
            row={item}
            onLinkPress={onLinkPress}
            onOpenAgents={() =>
              navigation.navigate("AvalonAgents", {
                environmentId: props.environmentId,
                orgId: props.orgId,
              })
            }
            askContext={{
              environmentId: props.environmentId,
              viewerPersonId: props.viewer.personId,
              direct: props.direct,
            }}
            retryDisabled={!props.connected || replyRetry.busy}
            onRetry={
              retry === null || !replyRetry.allowed || readOnly !== null || props.retired !== null
                ? null
                : () => {
                    void replyRetry.run(retry).then((failure) => {
                      if (failure !== null) Dialog.alert(failure);
                    });
                  }
            }
            onOpen={openTarget}
          />
        );
      }
      case "relay":
        return (
          <AvalonRelayBubble
            row={item}
            environmentId={props.environmentId}
            markdownStyle={markdownStyle}
            onLinkPress={onLinkPress}
            onPressPreview={setPreviewFile}
            direct={props.direct}
            onOpenPerson={(personId) =>
              navigation.navigate("AvalonProfile", {
                environmentId: props.environmentId,
                orgId: props.orgId,
                personId,
              })
            }
          />
        );
      case "pending": {
        const replyTarget = replyTargetOf(item.entry.replyTo);
        const refs = item.entry.refs ?? [];
        const pendingRef: AvalonPendingRef | null =
          refs.length === 1 ? { ref: refs[0]!, intent: "ask" } : null;
        const canRestore =
          feed.composer === "open" &&
          (item.entry.attachments?.length ?? 0) === 0 &&
          refs.length <= 1 &&
          (item.entry.replyTo === undefined || replyTarget !== null);
        const restoreContext = { replyTarget, pendingRef };
        return (
          <AvalonPendingBubble
            key={item.entry.clientMessageId}
            entry={item.entry}
            environmentId={props.environmentId}
            orgId={props.orgId}
            onPressPreview={setPreviewFile}
            connected={props.connected}
            continues={item.continues}
            queueHead={item.entry === queueHead}
            replyQuote={quoteOf(item.entry.replyTo)}
            onEdit={
              !canRestore
                ? null
                : () => {
                    const composer = composerRef.current;
                    if (composer === null) return;
                    void composer
                      .edit(item.entry.clientMessageId, restoreContext)
                      .then((outcome) => {
                        if (outcome._tag === "failed") {
                          void takeBackFailed();
                          return;
                        }
                        if (outcome._tag !== "conflict") return;
                        const discarded = outcome.discarded;
                        void Dialog.confirm({
                          title: reactorWords(msg("Replace current draft?")),
                          message: reactorWords(
                            msg(
                              "Editing this message will replace what's currently in your message box.",
                            ),
                          ),
                          confirmText: reactorWords(msg("Replace")),
                          destructive: true,
                          onConfirm: () => {
                            if (discarded !== null) {
                              void composerRef.current?.restore(discarded, { replace: true });
                              return;
                            }
                            void composerRef.current
                              ?.edit(item.entry.clientMessageId, restoreContext, { replace: true })
                              .then((replaced) => {
                                if (replaced._tag === "failed") void takeBackFailed();
                              });
                          },
                          onCancel: () => {
                            if (discarded === null) return;
                            setDeletedText({
                              id: item.entry.clientMessageId,
                              body: discarded.body,
                              replyTarget: discarded.replyTarget,
                              pendingRef: discarded.pendingRef,
                              personId: props.viewer.personId,
                            });
                          },
                        });
                      });
                  }
            }
            onDiscard={(canUndo) =>
              void avalonOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) void takeBackFailed();
                else if (canUndo)
                  setDeletedText({
                    id: item.entry.clientMessageId,
                    body,
                    replyTarget,
                    pendingRef,
                    personId: props.viewer.personId,
                  });
              })
            }
          />
        );
      }
      case "day":
        return <AvalonDayLine row={item} />;
      case "draft":
        return (
          <AvalonDraftBubble
            row={item}
            markdownStyle={markdownStyle}
            onLinkPress={onLinkPress}
            direct={props.direct}
            draftTextAtom={props.draftText?.(item.draft.draftId)}
          />
        );
    }
  };

  const composer =
    feed.composer === "retired" && props.retired !== null ? (
      <View
        className="items-center gap-3 bg-screen px-6 pt-3"
        style={{ paddingBottom: composerInset + 12 }}
      >
        <AppText textRole="footnote" className="text-center text-foreground-muted">
          {avalonRetiredChatLine(props.retired.name, props.retired.restore !== null)}
        </AppText>
        {props.retired.restore === null ? null : (
          <Button
            tone="secondary"
            fullWidth
            label={props.retired.restoring ? "Restoring…" : "Restore"}
            disabled={props.retired.restoring}
            onPress={props.retired.restore}
          />
        )}
      </View>
    ) : feed.composer === "read-only" ? (
      <View className="bg-screen px-6 pt-3" style={{ paddingBottom: composerInset + 12 }}>
        <AppText textRole="footnote" className="text-center text-foreground-muted">
          {readOnly}
        </AppText>
      </View>
    ) : (
      <AvalonComposer
        orgId={props.orgId}
        chatId={props.chatId}
        environmentId={props.environmentId}
        recipient={props.direct && props.agentName === null ? null : props.title}
        connected={props.connected}
        bottomInset={composerInset}
        onSend={jumpToEnd}
        onSending={markSent}
        sentAt={sentAt}
        onFocusChange={onComposerFocus}
        editorRef={editorRef}
        ref={composerRef}
        editing={
          editing === null
            ? null
            : {
                messageId: editing.messageId,
                body: editing.body,
                saving: savingEdit,
                error: editError,
                onSave: saveEditedMessage,
                onCancel: cancelEdit,
              }
        }
        mentionable={props.mentionable}
        mentionNames={props.mentionNames}
        viewerMemberId={viewerMemberId}
        onlyWhenNamed={props.onlyWhenNamed === true}
        waiting={waiting.offered || waiting.rows.length > 0 ? waiting : null}
        onMoveWaiting={
          waitingKey === null
            ? null
            : (id, to) => void avalonWaitingWatcher.move(waitingKey, id, to)
        }
        stop={
          // Offline a Stop can't reach the host, and the working state may be stale.
          onStop === null || !props.connected
            ? null
            : {
                presence: props.presence,
                mayStop: props.mayStop,
                stops: composerStops,
                agentNames: props.viewer.agentNames,
                onStop,
                onStopAll,
                ask: props.direct === false,
                refused: stopRefused,
                refusedByRule: props.stopsRefused,
                forgetRefused: chatStops.forgetRefused,
              }
        }
      />
    );

  const startSample = (body: string) => void composerRef.current?.fill(body);
  const intro =
    showIntro && props.agentName !== null ? (
      <AvalonIntro
        environmentId={props.environmentId}
        agentName={props.agentName}
        draftKey={avalonDraftKey(props.environmentId, props.orgId, props.chatId)}
        onSend={sendSample}
        onStart={startSample}
      />
    ) : null;

  const header = (
    <View className="gap-3 px-4 pb-3">
      {props.error === null ? null : (
        <View className="gap-3">
          <ErrorBanner message={props.error} />
          <View className="self-start">
            <Button tone="secondary" size="compact" label={AVALON_RETRY} onPress={props.onRetry} />
          </View>
        </View>
      )}
      {canLoadEarlier ? (
        <View className="items-center">
          <Button
            tone="secondary"
            size="compact"
            icon="chevron.up"
            label={
              loading
                ? AVALON_CHAT_COPY.loadingEarlier
                : paging.error === null
                  ? "Load earlier"
                  : AVALON_RETRY
            }
            accessibilityLabel={
              paging.error === null ? "Load earlier messages" : "Retry loading earlier messages"
            }
            loading={loading}
            disabled={loading}
            onPress={loadEarlier}
          />
        </View>
      ) : null}
      {paging.error === null ? null : <ErrorBanner message={paging.error} />}
      {rows.length === 0 ? null : intro}
    </View>
  );

  // Above the composer, so a long chat opened at its end still shows why it stopped updating.
  const noticeBar =
    notice === null ? null : (
      <View className="px-4 pb-3">
        <AvalonStaleNoticeView
          notice={notice}
          status={reconnect.status}
          reconnect={reconnect.reconnect}
          floating
        />
      </View>
    );

  // Reconnecting with a saved copy on screen isn't a search yet; what was asked for may be in it.
  const seeking =
    feed.landPending && arrived !== landOn && (props.offline || pageFailed || props.chat.live);
  const dismissLand = () => setArrived(landOn);
  const landBar =
    !seeking && (!feed.landMissing || arrived === landOn) ? null : (
      <View className="px-4 pb-3">
        {feed.landMissing ? (
          <AvalonMessageMissing onDismiss={dismissLand} />
        ) : (
          <AvalonMessageSeeking
            state={props.offline ? "offline" : pageFailed ? "failed" : "reading"}
            onRetry={() => setPaging({ ...paging, error: null })}
            onDismiss={dismissLand}
          />
        )}
      </View>
    );

  const emptyWords =
    props.retired === null
      ? avalonEmptyChat({
          direct: props.direct !== false,
          agentName: props.agentName,
          about: props.about ?? null,
        })
      : avalonRetiredEmptyChat(props.retired.name);
  // Inside the list, so the first send keeps the same tree and the composer keeps the keyboard.
  const emptyIntro = feed.empty && intro !== null ? <View className="p-4">{intro}</View> : null;
  const emptyLayout = { justifyContent: intro === null ? "flex-end" : "center" } as const;

  const actionsRow =
    actionsFor === null
      ? undefined
      : feedRows.find(
          (candidate) => candidate.type === "message" && candidate.message.messageId === actionsFor,
        );
  const actionsMessage = actionsRow?.type === "message" ? actionsRow.message : null;
  const receiptRow =
    receiptFor === null
      ? undefined
      : feedRows.find(
          (candidate) => candidate.type === "message" && candidate.message.messageId === receiptFor,
        );
  const receiptMessage = receiptRow?.type === "message" ? receiptRow.message : null;

  const content = (
    <View className="flex-1">
      {!hasTopSlot ? null : (
        <View style={{ paddingTop: barSpace }}>
          {standIn === null ? null : (
            <View className="px-4 pb-1">
              <AvalonStandInLine line={standIn} />
            </View>
          )}
          {hasTask ? (
            <AvalonChatTaskPinLive
              environmentId={props.environmentId}
              orgId={props.orgId}
              chatId={props.chatId}
              personId={props.viewer.personId}
            />
          ) : null}
          {props.recordRef === null ? null : (
            <AvalonChatRecordPin
              environmentId={props.environmentId}
              orgId={props.orgId}
              recordRef={props.recordRef}
            />
          )}
          <AvalonChatPinsStrip pins={pins} />
        </View>
      )}
      {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- AvalonFeedScrollView is passed through the iOS-only spread below, as in the thread feed. */}
      <KeyboardAwareLegendList
        ref={listRef}
        style={{ flex: 1 }}
        importantForAccessibility={editing === null ? "auto" : "no-hide-descendants"}
        // RN 0.81+ drops inset-area touches (facebook/react-native#54123).
        applyWorkaroundForContentInsetHitTestBug
        {...(Platform.OS === "ios" ? { ScrollViewComponent: AvalonFeedScrollView } : {})}
        // Manual insets, as in the thread feed: LegendList can't see the ones UIKit adds.
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
        scrollIndicatorInsets={{ top: barOverlap, bottom: 0 }}
        {...(barOverlap > 0 ? { contentInset: { top: barOverlap } } : {})}
        // The presence footer is the feed's last 32 pt, reserved even when empty.
        contentContainerStyle={{
          paddingTop: 8,
          paddingBottom: 4,
          ...(emptyMinHeight === null
            ? feed.empty
              ? { flexGrow: 1, ...emptyLayout }
              : {}
            : { minHeight: emptyMinHeight, ...(feed.empty ? emptyLayout : {}) }),
        }}
        onLayout={(event) => setListHeight(event.nativeEvent.layout.height)}
        data={rows}
        keyExtractor={(row) => row.key}
        // A draft recycles into the agent bubble its message will take.
        // A recycled WebView would load another row's page, so frames get a type of their own.
        getItemType={(row) => {
          if (row.type !== "message") return row.type === "draft" ? "other" : row.type;
          if (row.own) return "own";
          const { embeds, ui, widgetId } = row.message;
          if (embeds?.some((embed) => embed._tag === "visual")) return "page-visual";
          if (ui?.length || (widgetId !== null && widgets.get(widgetId)?.type === "ui"))
            return "page-ui";
          return "other";
        }}
        renderItem={({ item, index }: { readonly item: AvalonChatRow; readonly index: number }) => (
          <AvalonFeedReveal value={reveal}>
            {marked && index === landIndex ? (
              <View className="rounded-2xl bg-primary/12">{renderItem({ item })}</View>
            ) : (
              renderItem({ item })
            )}
          </AvalonFeedReveal>
        )}
        // These reach rows only through renderItem, which the list doesn't watch.
        extraData={[
          queueHead,
          props.connected,
          feed.composer,
          marked,
          streamed.widgets,
          streamed.reactions,
          canReact,
          canReply,
          canImport,
          markdownStyle,
          ownMarkdownStyle,
          updateMarkdownStyle,
        ]}
        // A fling reaches unmeasured rows placed by this estimate until a row of their type is
        // measured; far below real bubbles, the list drew empty space while it corrected them.
        estimatedItemSize={140}
        drawDistance={1_000}
        contentInsetEndAdjustment={contentInsetEndAdjustment}
        keyboardOffset={keyboardOffset}
        keyboardLiftBehavior="whenAtEnd"
        scrollToOverflowEnabled
        alignItemsAtEnd={!feed.empty}
        initialScrollAtEnd
        maintainScrollAtEnd={
          followsEnd
            ? { animated: false, on: { dataChange: true, itemLayout: true, layout: true } }
            : false
        }
        maintainVisibleContentPosition={followsEnd ? false : AVALON_KEEP_READER_PLACE}
        onStartReached={() => {
          const at = { following: followRef.current.following, hiddenEarlier: feed.hiddenEarlier };
          if (avalonReadsEarlierAtTop({ ...at, pageFailed: paging.error !== null })) loadEarlier();
        }}
        onScroll={onScroll}
        onScrollToTop={() => {
          leftEndByHand();
          checkEnd();
        }}
        viewabilityConfigCallbackPairs={seenPairs}
        onScrollBeginDrag={() => {
          dragging.current = true;
          keyboardDragged.value = false;
          endReleased.current = null;
          transition({ type: "drag-begin" });
        }}
        onScrollEndDrag={() => {
          dragging.current = false;
          if (keyboardDragged.value) transition({ type: "keyboard-dragged" });
          checkEnd();
        }}
        onMomentumScrollBegin={() => {
          dragging.current = true;
        }}
        onMomentumScrollEnd={() => {
          dragging.current = false;
          checkEnd();
        }}
        scrollEventThrottle={32}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        // The list measures its footer but not an empty component, so a tall empty state (large
        // text) only scrolls clear of the composer from here.
        ListFooterComponent={
          <View style={{ paddingBottom: endCoverage }}>
            {emptyIntro}
            <AvalonPresenceLines
              environmentId={props.environmentId}
              presence={props.presence}
              held={props.held}
              direct={props.direct !== false}
              messages={props.chat.value.messages}
              visible={visibleEnd}
              showName={props.direct === false}
              agentNames={props.viewer.agentNames}
              stops={stops}
            />
          </View>
        }
      />
      {!feed.empty || intro !== null || listHeight === 0 ? null : (
        <AvalonEmptyChatSpace
          height={listHeight}
          top={barOverlap}
          composerHeight={composerHeight}
          keyboardOffset={keyboardOffset}
          followsKeyboard={!keyboardSuspect}
        >
          <AvalonEmptyChat {...emptyWords} />
        </AvalonEmptyChatSpace>
      )}
      {editing === null ? null : <AvalonEditScrim onCancel={cancelEdit} />}
      <KeyboardStickyView
        enabled={!keyboardSuspect}
        accessibilityViewIsModal={editing !== null}
        pointerEvents="box-none"
        style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
        offset={{ closed: 0, opened: keyboardOffset }}
      >
        <View ref={overlayRef} onLayout={onComposerLayout} pointerEvents="box-none">
          {editing === null ? (
            <>
              {/* As under the thread composer: the feed fades out behind the foot; Android's is opaque. */}
              <View pointerEvents="none" className={AVALON_FOOT_BACKDROP} />
              <AvalonScrollToEndButton
                colorScheme={themeAppearance}
                showScrollToEnd={showScrollToEnd}
                unseen={unseen}
                onScrollToEnd={jumpToEnd}
              />
              {noticeBar}
              {landBar}
              <AvalonAnswerWaiting environmentId={props.environmentId} chatId={props.chatId} />
              {props.groupNotice === null ? null : (
                <View className="px-6 pb-2">
                  <AppText textRole="caption" className="text-center text-foreground-muted">
                    {props.groupNotice}
                  </AppText>
                </View>
              )}
              {props.pausedLine}
              {props.connected && props.chat.live && trail.saysMore ? (
                <View className="pb-2">
                  <AvalonWorkTrail
                    environmentId={props.environmentId}
                    trail={trail}
                    presence={turnsHere}
                    onStop={onStop}
                    openStep={openStep}
                  />
                </View>
              ) : null}
              {deletedText !== null &&
              deletedText.personId === props.viewer.personId &&
              feed.composer === "open" ? (
                <AvalonUndoToast
                  id={deletedText.id}
                  text={reactorWords(msg("Message deleted"))}
                  paused={!focused || !appActive}
                  bottom={8}
                  onUndo={() => {
                    const draftToRestore = deletedText;
                    const composer = composerRef.current;
                    if (composer === null) {
                      dismissDeleted();
                      return;
                    }
                    void composer.restore(draftToRestore).then((outcome) => {
                      if (outcome === "restored") {
                        dismissDeleted();
                        return;
                      }
                      void Dialog.confirm({
                        title: reactorWords(msg("Replace current draft?")),
                        message: reactorWords(
                          msg(
                            "Undoing this deletion will replace what's currently in your message box.",
                          ),
                        ),
                        confirmText: reactorWords(msg("Replace")),
                        destructive: true,
                        onConfirm: () => {
                          void composerRef.current
                            ?.restore(draftToRestore, { replace: true })
                            .then(() => dismissDeleted());
                        },
                      });
                    });
                  }}
                  onDismiss={dismissDeleted}
                />
              ) : null}
            </>
          ) : (
            <AvalonEditedMessage
              message={editing}
              environmentId={props.environmentId}
              markdownStyle={ownMarkdownStyle}
            />
          )}
          {composer}
        </View>
      </KeyboardStickyView>
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
      {actionsMessage === null ? null : (
        <AvalonFeedMessageActions
          key={actions.open}
          message={actionsMessage}
          widget={
            actionsMessage.widgetId === null ? undefined : widgets.get(actionsMessage.widgetId)
          }
          reacting={reactions.forMessage(
            actionsMessage,
            actionsMessage.widgetId === null ? undefined : widgets.get(actionsMessage.widgetId),
          )}
          environmentId={props.environmentId}
          canImport={canImport}
          markdownStyle={markdownStyle}
          {...(canReply &&
          actionsMessage.status === "posted" &&
          actionsMessage.author._tag !== "system"
            ? {
                onReply: () => {
                  const row = messageRows.get(actionsMessage.messageId);
                  if (row !== undefined) {
                    composerRef.current?.reply(avalonReplyTarget(actionsMessage, authorOf(row)));
                  }
                },
              }
            : {})}
          {...(canReply &&
          props.connected &&
          canEditMessage &&
          avalonCanModifyOwnMessage(actionsMessage, props.viewer.personId)
            ? { onEdit: () => openEditMessage(actionsMessage) }
            : {})}
          {...(canReply &&
          props.connected &&
          canDeleteMessage &&
          avalonCanModifyOwnMessage(actionsMessage, props.viewer.personId)
            ? { onDelete: () => askDeleteMessage(actionsMessage) }
            : {})}
          onClose={() => setActions((current) => ({ ...current, messageId: "" }))}
        />
      )}
      {receiptMessage === null ? null : (
        <AvalonTurnReceiptSheet
          message={receiptMessage}
          environmentId={props.environmentId}
          connected={props.connected}
          onClose={() => setReceiptFor(null)}
        />
      )}
    </View>
  );
  return (
    <AvalonDocHandoff chat={live} widgets={widgets} enabled={visibleEnd && !reduceMotion}>
      {content}
    </AvalonDocHandoff>
  );
}

/** A posted message's files whose rows can go to a Space, each under the name it goes by there. */
const avalonImportable = (message: AvalonMessage) =>
  message.status !== "posted"
    ? []
    : (message.attachments ?? []).flatMap((file) => {
        const name = avalonImportFileName(file);
        return name === null ? [] : [{ file, name }];
      });

/** The long-press sheet for one message, reacting through the same path as its chips. */
function AvalonFeedMessageActions(props: {
  readonly message: AvalonMessage;
  readonly widget: AvalonWidget | undefined;
  /** Its chips and toggle, as its bubble has them (`useAvalonChatReactions().forMessage`). */
  readonly reacting: {
    readonly chips: ReadonlyArray<AvalonReactionChip>;
    readonly onReact: ((emoji: AvalonReactionEmoji) => void) | null;
  };
  readonly environmentId: EnvironmentId;
  /** The viewer may put a file's rows in a Space. */
  readonly canImport: boolean;
  readonly markdownStyle: NativeMarkdownTextStyle;
  readonly onReply?: () => void;
  readonly onEdit?: () => void;
  readonly onDelete?: () => void;
  readonly onClose: () => void;
}) {
  const { message } = props;
  const openTarget = useAvalonOpenTarget(props.environmentId, message.orgId);
  const navigation = useNavigation();
  const { chips, onReact } = props.reacting;
  // Its words are the message's: each outside picture in them follows that message's decision.
  return (
    <AvalonOutsideMediaPlaceContext
      value={{ place: avalonMessageOutsideMedia(message), environmentId: props.environmentId }}
    >
      <AvalonMessageSheet
        body={message.status === "deleted" ? "" : avalonMessageCopyText(message)}
        files={avalonAttachmentSummary(message.attachments ?? [])}
        markdownStyle={props.markdownStyle}
        mine={new Set(chips.flatMap((chip) => (chip.mine ? [chip.emoji] : [])))}
        onReact={onReact}
        {...(props.onReply === undefined ? {} : { onReply: props.onReply })}
        {...(props.onEdit === undefined ? {} : { onEdit: props.onEdit })}
        {...(props.onDelete === undefined ? {} : { onDelete: props.onDelete })}
        opens={avalonReplyButtons(message)}
        onOpen={openTarget}
        imports={
          !props.canImport
            ? []
            : avalonImportable(message).map(({ file, name }) => {
                const params = {
                  environmentId: String(props.environmentId),
                  orgId: String(message.orgId),
                  name,
                  file: { from: "chat", id: file.id, type: file.mimeType },
                } as const;
                return {
                  id: file.id,
                  name: file.name,
                  onPress: () => navigation.navigate("AvalonEngineImportTo", params),
                };
              })
        }
        onClose={props.onClose}
      />
    </AvalonOutsideMediaPlaceContext>
  );
}

/** The feed's markdown colours for text on T3's user bubble. */
function useMarkdownStyleIn(
  base: NativeMarkdownTextStyle,
  colorClassName: string,
): NativeMarkdownTextStyle {
  const text = String(
    StyleSheet.flatten(useResolveClassNames(colorClassName))?.color ?? base.color,
  );
  return { ...base, color: text, strongColor: text };
}

const AVALON_FOOT_BACKDROP =
  Platform.OS === "android"
    ? "absolute inset-0 bg-screen"
    : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90";

function AvalonFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <AvalonUnderSheet>
        {(touches) => <Animated.ScrollView {...props} {...touches} />}
      </AvalonUnderSheet>
    </NativeScrollViewMarker>
  );
}
