import { kinChatAgreementCandidate } from "@t3tools/client-runtime/kin/react/kinAgreementHooks";
import { KinChatPromises } from "./KinChatPromises";
import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { kinChatDirect } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { kinAwayLine } from "@t3tools/client-runtime/kin/kinAway";
import { KinComposerNotice } from "./KinComposerNotice";
import { KinPausedLine } from "./KinPausedLine";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import { openKinProfile } from "./kinProfileState";
import { KIN_HOST_OFFLINE, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinOwnsDirectChat } from "@t3tools/client-runtime/kin/kinClearChat";
import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { resolveTimelineIsAtEnd } from "../components/chat/MessagesTimeline.logic";
import {
  attachTimelineViewport,
  navigationReleasesFollow,
} from "../components/chat/timelineViewport";
import {
  kinChatGoneCopy,
  initialKinPaging,
  kinActivePaging,
  kinChatScreenState,
  kinChatStatusLine,
  kinFeedViewer,
  kinMarkReadRearms,
  kinSeqToMarkRead,
  kinUnreadToMark,
  kinNextNewLineHold,
  kinOwnReadSeq,
  type KinNewLineHold,
  type KinChatScreenState,
  type KinFeedRow,
  type KinFeedViewer,
  type KinPaging,
  KIN_CHAT_COPY,
} from "@t3tools/client-runtime/kin/kinChatFeed";
import {
  initialKinFeedFollow,
  kinRepinsEnd,
  resolveKinFeedFollow,
  type KinFeedFollowEvent,
} from "@t3tools/client-runtime/kin/kinFeedFollow";
import {
  applyKinChatHistory,
  type KinChatState,
  type KinInboxState,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinIntroSendsTo,
  KIN_INTRO_COUNTRY,
  KIN_INTRO_PROMPTS,
  KIN_INTRO_START_HINT,
} from "@t3tools/client-runtime/kin/kinIntro";
import { kinIntroSetUpLine } from "@t3tools/client-runtime/kin/kinSetUp";
import {
  kinHeldCardAgent,
  kinRetiredChatLine,
  kinRetiredEmptyChat,
  kinRetiredGroupLine,
} from "@t3tools/client-runtime/kin/kinAgentRetire";
import {
  KIN_NOTICES_ONLY_LINE,
  kinChatReadOnlyLine,
} from "@t3tools/client-runtime/kin/kinLeadPresentation";
import {
  kinComposerAction,
  kinMayStopAgent,
  kinPresenceNeedsClock,
  kinPresenceTimerStart,
  kinWorkingLines,
  kinLatestReadableSeq,
  type KinStopState,
  type KinLabelHoldSnapshot,
  type KinWorkingLine,
} from "@t3tools/client-runtime/kin/kinLive";
import {
  kinAgentFaceState,
  kinFaceTurn,
  kinLastTurnFailed,
  kinLiveFaces,
} from "@t3tools/client-runtime/kin/kinFaces";
import {
  useKinDoneFaces,
  useKinLabelHold,
  useKinLineSlots,
} from "@t3tools/client-runtime/kin/react/kinFaceHooks";
import { KIN_WORKING_COPY } from "@t3tools/client-runtime/kin/kinChatWorking";
import { useKinSendHoldNow } from "@t3tools/client-runtime/kin/react/kinSendHold";
import { kinLatestStop, useKinStopsNow } from "@t3tools/client-runtime/kin/react/kinStopPending";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";
import { KIN_MESSAGE_MAX_LENGTH, KIN_COMPOSER_COPY } from "@t3tools/client-runtime/kin/kinOutbox";
import {
  indexKinMembersById,
  indexKinReactionsByMessage,
  kinReactionChipsForMessage,
  kinReactionToggle,
  kinViewerMemberId,
} from "@t3tools/client-runtime/kin/kinReactions";
import {
  kinAgentAvatar,
  kinChatPinned,
  kinStaleNotice,
  type KinAvatarView,
} from "@t3tools/client-runtime/kin/kinScreenState";
import type { KinSynced } from "@t3tools/client-runtime/kin/kinStreams";
import {
  kinDocAskPlaceholder,
  kinDocRefLabel,
  kinPendingRefAtom,
  kinPendingRefKey,
} from "@t3tools/client-runtime/kin/kinDocs";
import {
  KinChatId,
  kinComputerNoticeId,
  kinNoticesOnlyChat,
  KinOrgId,
  type EnvironmentId,
  type KinAgentId,
  type KinAttachment,
  type KinChatMember,
  type KinChatMembersResult,
  type KinChatPinsResult,
  type KinLeadsListResult,
  type KinMessageRef,
  type KinMessage,
  type KinPresence,
  type KinReactionEmoji,
  type KinWaitingItem,
  type KinWakeupId,
  kinWhenFormat,
} from "@t3tools/contracts";
import { Link, Navigate, useRouter } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { ArrowDownIcon, ArrowLeftIcon, ChevronUpIcon, SquareIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { shouldHandleComposerAttachmentPaste } from "../components/chat/composerAttachmentFiles";
import { ExpandedImageDialogHost } from "../components/chat/ExpandedImageDialog";
import { ComposerPrimaryActions } from "../components/chat/ComposerPrimaryActions";
import { ComposerSurface, composerMainSurfaceClassName } from "../components/chat/ComposerSurface";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { Spinner } from "../components/ui/spinner";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { cn } from "../lib/utils";
import { KIN_TOUCH_HIT } from "./kinTouchHit";
import { useKinChatCovered } from "./kinChatCovered";
import { useKinPageVisible } from "./KinSinceLookedLine";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useKinReplyRetry } from "@t3tools/client-runtime/kin/react/kinReplyRetryHooks";
import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import type { KinFace } from "./KinAgentFace";
import { KinAvatar } from "./KinAvatar";
import { KinStopDialog } from "./KinStopDialog";
import {
  kinStopDialogCopy,
  kinStopDialogView,
  kinStopRefusal,
  type KinStopRefused,
} from "@t3tools/client-runtime/kin/kinStopDialog";
import { useKinChatRail } from "./KinChatRail";
import { KinChatPinsStrip } from "./KinChatPins";
import { KinChatTaskFace, KinChatTaskPin } from "./KinChatTaskPin";
import { kinChatTaskDropped, kinChatTaskOf, kinChatWithoutTask } from "./kinChatTaskAtoms";
import { useKinPinZones } from "./useKinPins";
import {
  KIN_TASK_DISCUSS_COPY,
  kinTaskChatReadOnly,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { KinWorkingTimer } from "./KinPresenceControls";
import {
  KinComposerAttachmentStrip,
  kinPreviewKey,
  useKinComposerAttachments,
  KinAttachButton,
} from "./KinComposerAttachments";
import { KinRestoreAgent, type KinAgentTarget } from "./KinAgentRetire";
import { kinClient } from "./kinClient";
import { KinGroupSheet } from "./KinGroupSheet";
import { kinProfileRequestAtom } from "./kinTeamForm";
import { KinLeadSheet, type KinLeadAbout } from "./KinLeadSheet";
import {
  kinApplyMention,
  kinMemberNames,
  kinMentionQuery,
  kinMentionSharedText,
  kinMentionTargets,
  kinSystemLineText,
  type KinMentionTarget,
} from "@t3tools/client-runtime/kin/kinGroups";
import {
  kinChatInbox,
  kinChatQuiet,
  type KinChatPeers,
} from "@t3tools/client-runtime/kin/kinChatQuiet";
import { kinMentionNames, type KinMentionName } from "@t3tools/client-runtime/kin/kinMentions";
import { kinAskInPlace } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { kinLatestOwnMessage, kinSeenByMembers } from "@t3tools/client-runtime/kin/kinSeenBy";
import { KinSeenByLine, KinTypingLine, useKinTypingSender } from "./KinGroupLive";
import { deliverKinOutbox, kinLocalPreviews, kinOutbox, startKinOutbox } from "./kinOutbox";
import {
  KIN_LAND_MARK_MS,
  KIN_SCROLL_TO_END_LABEL,
  kinChatFeedFollow,
  kinChatFeedRows,
  kinRecentCut,
  type KinRecentCut,
  kinChatReads,
  kinChatScreen,
  KIN_KEEP_READER_PLACE,
  kinReadsEarlierAtTop,
  type KinChatRow,
} from "@t3tools/client-runtime/kin/kinChatScreen";
import {
  formatKinMessageTime,
  KinDayRow,
  KinDocRefMark,
  KinDraftRow,
  KinFoldRow,
  KinRelayRow,
  KinMessageRow,
  KinReplyFooter,
  KinPendingRow,
  KinAskInPlaceCard,
  KinSystemRow,
} from "./KinMessageRows";
import { useKinDeveloperHints } from "./KinDeveloper";
import { kinDeveloperChatHints, kinDeveloperHint } from "@t3tools/client-runtime/kin/kinDeveloper";
import { useKinPresenceNow, useNowMinuteMs } from "./useKinClock";
import { KinStandInLine } from "./KinStandInLine";
import { kinLazy, KinLazy } from "./KinLazy";
import { KIN_COMPOSER_ATTRIBUTE, KinLoadingLine } from "./KinPageLine";
import { KIN_UNSENT_ATTRIBUTE } from "./KinUpdatedLine";
import { kinDeadEndCopy } from "./kinTeammateMark";
import { kinHostKeptTarget, useKinHost, useKinHostAt } from "./useKinHost";
import { useKinCountryNeeded } from "./useKinMoney";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinWhatWeSellAnswer } from "./useKinDocs";
import { kinStopNotice } from "@t3tools/client-runtime/kin/kinStop";
import { useKinStopLine } from "./useKinStop";
import { openKinSettings } from "./kinSettingsAddress";
import { useKinProfiles } from "./kinPictures";
import { clearKinDraft, kinDraftAtom, kinDraftKey, restoreDraft } from "./kinDraft";
import { kinWaiting } from "./kinWaiting";
import { kinWaitingWatcher } from "./kinWaitingWatcher";
import { KinSendChoiceMenu, KinWaitingRows } from "./KinWaitingRows";
import {
  KIN_WAITING_COPY,
  kinWaitingRefusal,
  KIN_WAITING_DEFAULT,
  kinWaitingChat,
  type KinSendChoice,
  type KinWaitingChat,
} from "@t3tools/client-runtime/kin/kinWaiting";
import {
  useKinWaiting,
  type KinWaitingControls,
} from "@t3tools/client-runtime/kin/react/kinWaitingHooks";
import type { KinWaitingSendResult } from "@t3tools/client-runtime/kin/kinWaitingWatcher";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import { primaryServerKeybindingsAtom } from "../state/server";
import { kinPickPhotosAtom } from "@t3tools/client-runtime/kin/kinDraft";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { KIN_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/kin/kinPhotoFit";
import { Skeleton } from "../components/ui/skeleton";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";

type ChatResult = AsyncResult.AsyncResult<KinSynced<KinChatState>, unknown> | null;
type InboxResult = AsyncResult.AsyncResult<KinSynced<KinInboxState>, unknown> | null;
const NO_RETIRED_AGENTS: ReadonlySet<string> = new Set();
type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown> | null;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(null);
type GroupResult = AsyncResult.AsyncResult<KinChatMembersResult, unknown> | null;
const noGroupAtom: Atom.Atom<GroupResult> = Atom.make<GroupResult>(null);
const noChatAtom: Atom.Atom<ChatResult> = Atom.make<ChatResult>(null);
const noInboxAtom: Atom.Atom<InboxResult> = Atom.make<InboxResult>(null);
const noPinsSupportedAtom = Atom.make(false);
const noPinsAtom = Atom.make<AsyncResult.AsyncResult<KinChatPinsResult, unknown>>(
  AsyncResult.initial(),
);
const decodeChatId = Schema.decodeUnknownOption(KinChatId);

const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinConnectServerButton = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServerButton })),
);

// Mirrors the host's reactable cards; the host still refuses the rest.
const REACTABLE_WIDGETS = new Set(["choice", "task", "routine"]);

type ChatViewProps = {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: string;
  /** A message a notification opened the chat on, brought into view once it has loaded. */
  readonly message?: string | undefined;
};

export function KinChatView(props: ChatViewProps) {
  return kinNoticesOnlyChat(props) || kinComputerNoticeId(props.message) ? (
    <ComputerLink {...props} />
  ) : (
    <Conversation {...props} />
  );
}

function ComputerLink(props: ChatViewProps) {
  const host = useKinHost();
  const target = kinHostKeptTarget(host);
  if (host._tag === "searching" || (host._tag === "host" && host.probe._tag === "pending"))
    return null;
  return target?.environmentId === props.environmentId && target.orgId === props.orgId ? (
    <Navigate to="/kin" search={{ settings: "host" }} replace />
  ) : (
    <Navigate to="/kin" replace />
  );
}

function Conversation(props: ChatViewProps) {
  startKinOutbox();
  kinWaitingWatcher.start();
  // The route's host, not the saved one: every Kin host uses the same org id.
  const host = useKinHostAt(props.environmentId);
  const chatId = Option.getOrNull(decodeChatId(props.chatId));
  const environmentId = host._tag === "host" ? host.environmentId : null;
  const chatAtom: Atom.Atom<ChatResult> =
    environmentId === null || chatId === null
      ? noChatAtom
      : kinClient.chat({ environmentId, input: { chatId } });
  const inboxAtom: Atom.Atom<InboxResult> =
    environmentId === null ? noInboxAtom : kinClient.inbox({ environmentId, input: {} });
  // Typing and read marks change often, and so does a task chat's task: the feed reads the chat
  // without them, and only the pin, the header's mark and the composer read the task.
  const quiet = kinChatQuiet(chatAtom);
  const chatResult = useAtomValue(kinChatWithoutTask(quiet.feed));
  const streamDropped = useAtomValue(kinChatTaskDropped(chatAtom));
  const inboxSlice = useAtomValue(kinChatInbox(inboxAtom, chatId, props.orgId));
  const canInterrupt = useAtomValue(kinClient.leadInterrupt.permissionAtom(props.environmentId));
  const canStopAll = useAtomValue(kinClient.chatStopAll.permissionAtom(props.environmentId));
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const state: KinChatScreenState =
    chatId === null ? { _tag: "gone", reason: "not_found" } : kinChatScreenState(host, chatResult);
  const viewer = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(props.environmentId));
  const nowMs = useNowMinuteMs();
  const chats = !inboxSlice.loaded
    ? null
    : inboxSlice.summary === undefined
      ? []
      : [inboxSlice.summary];
  const reads = kinChatReads({ chatId, chats, canRestore });
  const leadsAtom: Atom.Atom<LeadsResult> =
    environmentId === null || reads.orgId === null || reads.leads === null
      ? noLeadsAtom
      : reads.leads === "agents"
        ? kinClient.agents({ environmentId, orgId: reads.orgId })
        : kinClient.leads({ environmentId, input: { orgId: reads.orgId } });
  const leads = useAtomValue(leadsAtom);
  // A group's row carries only the viewer's own member; who else is in it is read by name.
  const groupAtom: Atom.Atom<GroupResult> =
    environmentId === null || chatId === null || !reads.group
      ? noGroupAtom
      : kinClient.chatMembers({ environmentId, input: { chatId } });
  const groupResult = useAtomValue(groupAtom);
  // What was last read stays up while a change is read again.
  const group = groupResult === null ? null : Option.getOrNull(AsyncResult.value(groupResult));
  const screen = kinChatScreen({
    chatId,
    orgId: props.orgId,
    viewer,
    chats,
    teamRoomId: inboxSlice.teamRoomId,
    canRestore,
    namesKnown:
      host._tag === "host" && (host.probe._tag === "ready" || host.probe._tag === "noIdentity"),
    nowMs,
    leads: leads?._tag === "Success" ? leads.value : null,
    group,
  });
  const { summary, teamRoomId, ownedAgentId, lead, contact, isGroup, pairWith, muted, title } =
    screen;
  const about: KinLeadAbout | null =
    lead !== null ? { kind: "own", lead } : contact !== null ? { kind: "contact", contact } : null;
  const restorable: KinAgentTarget | null =
    screen.retired?.restorable == null || environmentId === null
      ? null
      : {
          environmentId,
          orgId: screen.retired.restorable.orgId,
          agentId: screen.retired.restorable.agentId,
          name: screen.retired.restorable.name,
        };
  const [profileHeld, setProfileHeld] = useState(false);
  // A teammate's row on the Team page leads here with the lead's details already open.
  const profileRequested = useAtomValue(kinProfileRequestAtom) === chatId && chatId !== null;
  const profileOpen = profileHeld || profileRequested;
  const setProfileOpen = (open: boolean) => {
    setProfileHeld(open);
    if (!open && profileRequested) appAtomRegistry.set(kinProfileRequestAtom, null);
  };
  // Already read for every avatar; a group's @ list takes people's handles from it.
  const profiles = useKinProfiles(
    pairWith === null && !isGroup ? null : environmentId,
    summary === undefined ? null : summary.orgId,
  );
  const { avatar } = screen;

  const retry = () => {
    if (environmentId === null) return;
    if (state._tag === "error" && state.retry === "orgs") {
      appAtomRegistry.refresh(kinClient.orgs({ environmentId, input: {} }));
    } else {
      appAtomRegistry.refresh(chatAtom);
    }
  };

  const presence =
    state._tag === "ready" && state.connected && state.chat.live
      ? state.chat.value.presence
      : NO_PRESENCE;
  const tasks = state._tag === "ready" ? kinChatStatusLine(state.chat.value.widgets) : null;
  const messages = state._tag === "ready" ? state.chat.value.messages : null;
  const held = useKinLabelHold(presence);
  const headerRow = kinWorkingLines(presence, nowMs, noStop, held).find(
    (row) => avatar !== null && kinAgentAvatar(row.presence.agentId).seed === avatar.seed,
  );
  // A direct chat's agent: alive in the header, showing what its turn does.
  const headerFace: KinFace | undefined =
    avatar?.kind !== "agent" || isGroup || messages === null
      ? undefined
      : {
          state: kinAgentFaceState(headerRow, kinLastTurnFailed(messages)),
          landing: { turn: headerRow === undefined ? null : kinFaceTurn(headerRow), messages },
          live: kinLiveFaces({ direct: true, lines: [] }).header,
          quietSince: messages.at(-1)?.createdAt ?? null,
        };
  const pairProfile =
    pairWith === null || profiles === null
      ? undefined
      : Option.getOrNull(AsyncResult.value(profiles))?.profiles.find(
          (profile) => profile.personId === pairWith,
        );
  const away = pairProfile === undefined ? null : kinAwayLine(pairProfile, { mine: false });
  const profileList =
    profiles === null ? null : (Option.getOrNull(AsyncResult.value(profiles))?.profiles ?? null);
  const handles = new Map(profileList?.map((profile) => [profile.personId, profile.handle]));
  const mentionable = isGroup
    ? kinMentionTargets(group?.members ?? null, {
        viewerPersonId: viewer.personId,
        retiredAgents: viewer.retiredAgents ?? NO_RETIRED_AGENTS,
        handles,
      })
    : NO_TARGETS;
  const mentionNames = isGroup
    ? kinMentionNames(group?.members ?? null, {
        retiredAgents: viewer.retiredAgents ?? NO_RETIRED_AGENTS,
        handles,
      })
    : NO_MENTION_NAMES;
  const stopWords = useMessages();
  const stopLocale = useLocale();
  // A chat between people goes on while agents are stopped.
  const stopLine = useKinStopLine(
    environmentId === null || summary === undefined || pairWith !== null
      ? null
      : { environmentId, orgId: summary.orgId },
    stopWords,
    stopLocale,
  );
  const pinsOrgId = summary?.orgId ?? KinOrgId.make(props.orgId);
  const pinsReady = state._tag === "ready" && environmentId !== null && chatId !== null;
  const pinsSupported = useAtomValue(
    pinsReady
      ? kinClient.chatPinsSupported({ environmentId, input: { orgId: pinsOrgId } })
      : noPinsSupportedAtom,
  );
  // Shares the atom KinChatPinsStrip already subscribes to; adds no read.
  const pinsResult = useAtomValue(
    pinsReady && pinsSupported
      ? kinClient.chatPins({ environmentId, input: { orgId: pinsOrgId, chatId } })
      : noPinsAtom,
  );
  const hasPins = (Option.getOrUndefined(AsyncResult.value(pinsResult))?.pins.length ?? 0) > 0;
  // A task's chat: its task on top, kept current by the chat's stream once it has one.
  const taskHeld = summary?.task;
  const isTaskChat =
    taskHeld !== undefined || (state._tag === "ready" && state.chat.value.task !== undefined);
  const dropped = streamDropped ?? kinTaskChatReadOnly(taskHeld);
  const resolve = useMessages();
  const pausedLead =
    lead !== null && lead.paused !== undefined && lead.retired === undefined ? lead : null;
  const taskZones = useKinPinZones(
    { environmentId: props.environmentId, orgId: pinsOrgId },
    viewer.personId,
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KinChatHeader
        title={title}
        avatar={avatar}
        face={headerFace}
        taskFace={
          isTaskChat ? <KinChatTaskFace taskAtom={kinChatTaskOf(chatAtom)} held={taskHeld} /> : null
        }
        tasks={
          pausedLead !== null
            ? tasks === null
              ? resolve(KIN_PAUSED_CHAT.label)
              : `${resolve(KIN_PAUSED_CHAT.label)} · ${tasks}`
            : (tasks ??
              (pairWith === null
                ? null
                : away === null
                  ? KIN_PEOPLE_CHAT.privacy
                  : KIN_CHAT_COPY.awayHolds(away)))
        }
        muted={muted}
        onOpenProfile={
          pairWith !== null && environmentId !== null && summary !== undefined
            ? () => openKinProfile({ environmentId, orgId: summary.orgId, personId: pairWith })
            : about === null && group === null
              ? null
              : () => setProfileOpen(true)
        }
      />
      {isTaskChat ? (
        <KinChatTaskPin
          environmentId={props.environmentId}
          orgId={props.orgId}
          taskAtom={kinChatTaskOf(chatAtom)}
          held={taskHeld}
          names={taskZones}
          now={new Date(nowMs)}
        />
      ) : null}
      {pinsReady ? (
        <KinChatPinsStrip
          environmentId={environmentId}
          orgId={pinsOrgId}
          chatId={chatId}
          personId={viewer.personId}
          members={group?.members ?? summary?.members ?? []}
        />
      ) : null}
      {group === null ||
      environmentId === null ||
      summary === undefined ||
      pairWith !== null ? null : (
        <KinGroupSheet
          open={profileOpen}
          onOpenChange={setProfileOpen}
          group={group}
          environmentId={environmentId}
          orgId={summary.orgId}
          personId={viewer.personId}
          muted={muted}
          hasPins={hasPins}
          retiredAgents={viewer.retiredAgents ?? NO_RETIRED_AGENTS}
        />
      )}
      {about === null || avatar === null || environmentId === null || chatId === null ? null : (
        <KinLeadSheet
          open={profileOpen}
          onOpenChange={setProfileOpen}
          about={about}
          avatar={avatar}
          environmentId={environmentId}
          chatId={chatId}
          muted={muted}
          hasPins={hasPins}
          pinned={
            // The main agent's chat is always on top, so it offers no pin.
            summary === undefined ||
            viewer.personId === null ||
            (about.kind === "own" ? about.lead.agentId : about.contact.agentId) ===
              (leads?._tag === "Success" ? leads.value.teamAgentId : undefined)
              ? null
              : kinChatPinned(summary, new Set([viewer.personId]))
          }
          activeAgents={screen.activeAgents}
          ownsChat={
            summary !== undefined &&
            kinOwnsDirectChat(summary.kind, summary.members, viewer.personId)
          }
        />
      )}
      {state._tag === "ready" ? (
        <KinChatFeed
          // Paging, folds and follow belong to one chat.
          key={`${state.environmentId}:${props.chatId}`}
          orgId={props.orgId}
          title={title ?? "Chat"}
          environmentId={state.environmentId}
          chatId={chatId ?? (props.chatId as KinChatId)}
          agentName={screen.agentName}
          landOn={props.message ?? null}
          chat={state.chat}
          connected={state.connected}
          offline={state.offline}
          error={state.error}
          onRetry={retry}
          viewer={
            isGroup
              ? { ...viewer, resolve, memberNames: kinMemberNames(group?.members ?? null) }
              : { ...viewer, resolve }
          }
          mentionable={mentionable}
          mentionNames={mentionNames}
          handles={handles}
          peers={quiet.peers}
          draftText={quiet.draftText}
          groupMembers={isGroup ? (group?.members ?? null) : null}
          onlyWhenNamed={group?.chat.defaultAnswerer === false && screen.mentionable.length > 0}
          stopAll={
            summary === undefined || chatId === null || !canStopAll
              ? null
              : () =>
                  runKinCommand(appAtomRegistry, kinClient.chatStopAll, {
                    environmentId: state.environmentId,
                    input: { chatId },
                  }).then((result) =>
                    result._tag !== "Success"
                      ? (kinStopRefusal(result) ?? "unanswered")
                      : result.value.interrupted + result.value.cancelled > 0
                        ? "stopped"
                        : "nothing",
                  )
          }
          unread={kinUnreadToMark(summary)}
          presence={presence}
          held={held}
          mayStop={kinMayStopAgent({
            canInterrupt,
            direct: summary?.kind === "direct",
            ownedAgentId,
            retired: screen.retired !== null,
            ownerLevel,
            personId: viewer.personId,
            groupAllows: isGroup ? group?.canStopAgents : undefined,
          })}
          stopLead={
            summary === undefined
              ? null
              : (wakeupId, again) =>
                  runKinCommand(
                    appAtomRegistry,
                    kinClient[again ? "leadInterruptAgain" : "leadInterrupt"],
                    {
                      environmentId: state.environmentId,
                      input: { orgId: summary.orgId, wakeupId: wakeupId as KinWakeupId },
                    },
                  ).then((result) => kinStopRefusal(result) ?? result._tag === "Success")
          }
          stopsRefused={isGroup && group?.canStopAgents === false}
          charter={screen.charter}
          setsUp={screen.setsUp}
          members={group?.members ?? summary?.members ?? []}
          direct={kinChatDirect(summary)}
          waitingChat={kinWaitingChat(summary)}
          waiting={inboxSlice.waiting}
          teamRoomId={teamRoomId}
          ownsLead={ownedAgentId !== null}
          about={screen.about}
          readOnly={
            dropped
              ? resolve(KIN_TASK_DISCUSS_COPY.dropped)
              : !screen.readOnly
                ? null
                : screen.noticesOnly
                  ? KIN_NOTICES_ONLY_LINE
                  : kinChatReadOnlyLine(
                      pairWith === null
                        ? {
                            kind: "agent",
                            name: screen.agentName,
                          }
                        : {
                            kind: "person",
                            name: pairProfile?.displayName ?? null,
                            gone: screen.pairGone,
                          },
                    )
          }
          retired={screen.retired === null ? null : { name: screen.retired.name, restorable }}
          paused={
            pausedLead === null
              ? null
              : { orgId: pausedLead.orgId, agentId: pausedLead.agentId, name: pausedLead.name }
          }
          groupNotice={kinStopNotice(
            stopLine,
            screen.silentAnswerer === null
              ? null
              : kinRetiredGroupLine(screen.silentAnswerer, canRestore),
          )}
        />
      ) : (
        <KinChatStateView
          state={state}
          onRetry={retry}
          draftKey={chatId === null ? null : kinDraftKey(props.environmentId, props.orgId, chatId)}
        />
      )}
    </div>
  );
}

/** Who the chat is with, and their open tasks. What the lead is doing right now reads under the feed. */
function KinChatHeader(props: {
  /** Null while a direct chat's agent isn't named yet. */
  readonly title: string | null;
  readonly avatar: KinAvatarView | null;
  readonly face: KinFace | undefined;
  /** A task's chat shows its task's mark in place of a face. */
  readonly taskFace: ReactNode;
  readonly tasks: string | null;
  readonly muted: boolean;
  /** Opens the lead's profile; null for a chat that has none to show. */
  readonly onOpenProfile: (() => void) | null;
}) {
  const gt = useGT();
  const backLabel = gt`Back to chats`;
  const subtitle = props.tasks;
  const titleId = useId();
  const face =
    props.taskFace !== null ? (
      props.taskFace
    ) : props.avatar === null ? null : (
      <KinAvatar avatar={props.avatar} size="header" face={props.face} />
    );
  const title = (
    <WorkspaceBreadcrumbText id={titleId}>
      {props.title ?? <Skeleton className="inline-block h-3.5 w-24 align-middle" />}
    </WorkspaceBreadcrumbText>
  );
  const open = props.onOpenProfile;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={backLabel}
        title={backLabel}
        className="[-webkit-app-region:no-drag]"
        render={<Link to="/kin" />}
      >
        <ArrowLeftIcon />
      </Button>
      {open === null ? face : null}
      {/* The details button sits in the heading, never a heading or a nav in a button. */}
      <WorkspaceBreadcrumb
        ariaLabel="Chat"
        className={open === null ? "shrink" : "-mx-1.5 shrink [-webkit-app-region:no-drag]"}
      >
        <WorkspaceBreadcrumbItem current>
          <h1 className="min-w-0" aria-labelledby={titleId}>
            {open === null ? (
              title
            ) : (
              <button
                type="button"
                aria-label={`${props.title ?? "Chat"}: open details`}
                className={`${KIN_TOUCH_HIT} flex min-w-0 items-center gap-3 rounded-md px-1.5 py-1 outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset`}
                onClick={open}
              >
                {face}
                {title}
              </button>
            )}
          </h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      {props.muted ? <span className="sr-only">Muted</span> : null}
      {subtitle === null ? null : (
        <p className="line-clamp-2 min-w-0 flex-1 text-xs leading-tight text-muted-foreground sm:truncate sm:text-sm sm:leading-normal">
          {subtitle}
        </p>
      )}
    </WorkspacePageHeader>
  );
}

const OFFLINE_COPY = {
  title: KIN_HOST_OFFLINE,
  detail: "This chat loads when Avalon Flow reconnects.",
};

function KinChatStateView(props: {
  readonly state: Exclude<KinChatScreenState, { readonly _tag: "ready" }>;
  readonly onRetry: () => void;
  /** The chat's box, whose unsent words a chat that is gone hands back. */
  readonly draftKey: string | null;
}) {
  const m = useMessages();
  const { state } = props;
  if (state._tag === "loading") {
    return (
      <div className="flex flex-1 items-center justify-center" role="status">
        <Spinner aria-label="Loading chat" />
      </div>
    );
  }
  if (state._tag === "error") {
    return (
      <div className="flex flex-1 flex-col items-start gap-3 p-4">
        <Alert variant="error">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
        <Button size="sm" variant="outline" onClick={props.onRetry}>
          {m(KIN_RETRY)}
        </Button>
      </div>
    );
  }
  if (state._tag === "noHost") {
    return (
      <KinLazy fallback={<KinLoadingLine />}>
        <KinConnectServer />
      </KinLazy>
    );
  }
  const copy =
    state._tag === "gone"
      ? kinChatGoneCopy(state.reason)
      : state._tag === "offline"
        ? { ...OFFLINE_COPY, title: m(OFFLINE_COPY.title) }
        : kinDeadEndCopy(state._tag, m);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        <EmptyDescription>{copy.detail}</EmptyDescription>
      </EmptyHeader>
      {state._tag === "unpaired" ? (
        <EmptyContent>
          <KinLazy fallback={<KinLoadingLine />}>
            <KinConnectServerButton />
          </KinLazy>
        </EmptyContent>
      ) : null}
      {state._tag === "gone" && props.draftKey !== null ? (
        <KinGoneDraft draftKey={props.draftKey} />
      ) : null}
    </Empty>
  );
}

/** What was typed in a chat that is gone: shown, so it can be copied out, and let go. */
function KinGoneDraft(props: { readonly draftKey: string }) {
  const gt = useGT();
  const text = useAtomValue(kinDraftAtom(props.draftKey));
  const [copied, setCopied] = useState(false);
  if (text.trim() === "") return null;
  return (
    <EmptyContent>
      <div className="flex w-full max-w-md flex-col gap-2 text-start">
        <p className="text-xs text-muted-foreground">{gt`What you hadn't sent yet:`}</p>
        <p className="line-clamp-6 rounded-lg border border-border bg-card px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
          {text}
        </p>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
          >
            {copied ? gt`Copied` : gt({ context: "button: copy unsent text" })`Copy`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => clearKinDraft(props.draftKey)}>
            {gt({ context: "button: throw away unsent text" })`Discard`}
          </Button>
        </div>
      </div>
    </EmptyContent>
  );
}

const offlineTime = kinWhenFormat("time");

const NO_PRESENCE: ReadonlyArray<KinPresence> = [];
const NO_TARGETS: ReadonlyArray<KinMentionTarget> = [];
const NO_MENTION_NAMES: ReadonlyArray<KinMentionName> = [];

function KinChatFeed(props: {
  readonly orgId: string;
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly chatId: KinChatId;
  readonly agentName: string | null;
  readonly landOn: string | null;
  readonly chat: KinSynced<KinChatState>;
  readonly connected: boolean;
  /** Known unreachable, not just still on its first connection attempt. */
  readonly offline: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly viewer: KinFeedViewer;
  readonly unread: number | null;
  readonly presence: ReadonlyArray<KinPresence>;
  /** The chat's label hold, shared with the header face. */
  readonly held: KinLabelHoldSnapshot;
  /** Whether the viewer may stop this agent's run here; the host still decides. */
  readonly mayStop: (agentId: string, presence?: KinPresence) => boolean;
  /** Resolves to the host's refusal when it says this person may not stop it. */
  readonly stopLead:
    | ((wakeupId: string, again: boolean) => Promise<boolean | KinStopRefused>)
    | null;
  /** The host says this person may not stop agents in this group. */
  readonly stopsRefused: boolean;
  /** What the owner wrote this lead is for; the intro shows it before the first message. */
  readonly charter: string | null;
  /** The viewer's own Chief of staff, whose intro may name the company's answer. */
  readonly setsUp: boolean;
  readonly members: ReadonlyArray<KinChatMember>;
  /** Who a message in this group can name, which the composer offers on `@`. */
  readonly mentionable: ReadonlyArray<KinMentionTarget>;
  /** Every name the host reads `@` against here, to show who a message named. */
  readonly mentionNames: ReadonlyArray<KinMentionName>;
  /** People's handles by person id, to tell apart two people with one name. */
  readonly handles: ReadonlyMap<string, string>;
  /** Who is typing and who has read, apart from the feed so they never redraw it. */
  readonly peers: Atom.Atom<KinChatPeers | null>;
  /** Live streaming text for one active draft, subscribed to only by its own row. */
  readonly draftText: (draftId: string) => Atom.Atom<string | null>;
  /** A group's members with their names; null outside a group. */
  readonly groupMembers: KinChatMembersResult["members"] | null;
  /** The group's agents answer only when named. */
  readonly onlyWhenNamed: boolean;
  /** Stops every agent answering here that this person may stop; null where it can't be asked. */
  readonly stopAll: (() => Promise<"stopped" | "nothing" | "unanswered" | KinStopRefused>) | null;
  /** Undefined until the chat is read: its cards show their neutral form meanwhile. */
  readonly direct: boolean | undefined;
  /** A direct chat's agent, which messages can wait on; null until the chat is known. */
  readonly waitingChat: KinWaitingChat;
  /** The viewer's open waiting items from the inbox; null until it is read. */
  readonly waiting: ReadonlyArray<KinWaitingItem> | null;
  /** The org's Team room, where a discussion's outcome links to. */
  readonly teamRoomId: KinChatId | null;
  readonly ownsLead: boolean;
  /** What the owner of someone else's lead wrote for the people it talks to. */
  readonly about: string | null;
  /** The viewer reads this chat and can no longer write in it: the line saying so. */
  readonly readOnly: string | null;
  /** This direct chat's agent is retired: its history stays, with Restore where the owner may. */
  readonly retired: { readonly name: string; readonly restorable: KinAgentTarget | null } | null;
  /** This direct chat's own agent is paused: said over the composer, with Resume where allowed. */
  readonly paused: {
    readonly orgId: KinOrgId;
    readonly agentId: KinAgentId;
    readonly name: string;
  } | null;
  /** Said over the composer of a group whose answering agent is retired. */
  readonly groupNotice: string | null;
}) {
  const router = useRouter();
  const listRef = useRef<LegendListRef | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const markedSeq = useRef(0);
  const attemptedSeq = useRef(0);
  const marking = useRef(false);
  const lastRequest = useRef(0);
  const nowMs = useNowMinuteMs();
  const draftKey = kinDraftKey(props.environmentId, props.orgId, props.chatId);
  const previewKey = kinPreviewKey(draftKey);
  const [heldPaging, setPaging] = useState<KinPaging>(initialKinPaging);
  const [expandedRuns, setExpandedRuns] = useState<ReadonlySet<string>>(new Set());
  // Opens on today's and yesterday's messages; "Load earlier activity" shows the rest held.
  const [allHeld, setAllHeld] = useState(false);
  const gt = useGT();
  const lineWords = useMessages();
  const [follow, setFollow] = useState(() =>
    initialKinFeedFollow(
      kinLatestReadableSeq(props.chat.value.messages, props.chat.value.presence),
    ),
  );
  // Per wake-up, so a new run starts with a fresh Stop and one agent's Stop never shows on another.
  const [stops, setStops] = useState<ReadonlyMap<string, KinStopState>>(new Map());
  const [stopPressedAt, setStopPressedAt] = useState<ReadonlyMap<string, number>>(new Map());
  const [latestStop] = useState(kinLatestStop);
  // The host refused a group Stop: the Stop dialog says who may, instead of a failure.
  const [stopRefused, setStopRefused] = useState(false);
  // A Stop that never lands is usable again after a while, as on a coding thread.
  const composerStops = useKinStopsNow(stops, stopPressedAt);
  // This person's last send here, from the box, an intro prompt or Retry: the composer's Stop waits on it.
  const [sentAt, setSentAt] = useState<number | null>(null);

  const live = props.chat.value;
  const paging = kinActivePaging(heldPaging, live);
  const outbox = useAtomValue(kinOutbox.chatAtom(props.environmentId, props.chatId));
  const dayStartMs = (() => {
    const day = new Date(nowMs);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  })();
  const dayStart = new Date(dayStartMs);
  const viewerMemberId = kinViewerMemberId(props.members, props.viewer.personId);
  const [heldLine, setHeldLine] = useState<KinNewLineHold | null>(null);
  const covered = useKinChatCovered();
  const [wasCovered, setWasCovered] = useState(covered);
  if (covered !== wasCovered) {
    setWasCovered(covered);
    // Back from the main view, what came while it covered the chat is new, as on opening it.
    const latest = kinLatestReadableSeq(live.messages, live.presence);
    if (!covered && heldLine !== null && latest > heldLine.upTo) setHeldLine(null);
  }
  const newLine = kinNextNewLineHold(
    heldLine,
    props.chatId,
    kinOwnReadSeq(live, viewerMemberId),
    heldLine?.upTo ?? kinLatestReadableSeq(live.messages, live.presence),
  );
  if (newLine !== heldLine) setHeldLine(newLine);
  const [heldCut, setHeldCut] = useState<KinRecentCut | null>(null);
  const recentCut = kinRecentCut(heldCut, dayStart, live.messages);
  if (recentCut !== heldCut) setHeldCut(recentCut);
  const feed = kinChatFeedRows({
    chatId: props.chatId,
    live,
    earlier: paging.earlier,
    exhausted: paging.exhausted,
    outbox,
    viewer: props.viewer,
    expandedRuns,
    dayStart,
    teamRoomId: props.teamRoomId,
    direct: props.direct === true,
    formatTime: formatKinMessageTime,
    landOn: props.landOn,
    caughtUp: props.chat.live,
    ownsLead: props.ownsLead,
    agentName: props.agentName,
    retired: props.retired !== null,
    readOnly: props.readOnly !== null,
    newLine,
    waiting: props.waiting,
    recentSince: allHeld ? null : (recentCut?.since ?? null),
    recentUpTo: recentCut?.upTo ?? null,
  });
  const { followsEnd, unseen } = kinChatFeedFollow(
    feed.visibleMessages,
    follow,
    props.viewer.personId,
  );
  const { streamed, widgets, rows, display, landIndex, openRow } = feed;
  // One polite line for screen readers: this person's last send, and each reply after opening.
  const lastSend = outbox.at(-1);
  const reply = rows.findLast((row) => row.type === "message" && !row.own);
  const [heard, setHeard] = useState({ outbox, reply: reply?.key, line: "" });
  if (heard.outbox !== outbox || heard.reply !== reply?.key) {
    // Removing an echoed send can expose an older failure without changing its status.
    const previous = heard.outbox.find(
      (entry) => entry.clientMessageId === lastSend?.clientMessageId,
    );
    const line =
      heard.reply !== reply?.key && reply?.type === "message"
        ? gt`New reply from ${{ name: reply.authorLabel }}`
        : lastSend === undefined ||
            (previous?.state === lastSend.state && previous.refusal === lastSend.refusal)
          ? heard.line
          : lastSend.state === "failed" || lastSend.refusal !== undefined
            ? gt`Not sent`
            : lastSend.state === "sent"
              ? gt`Sent`
              : gt`Sending…`;
    setHeard({ outbox, reply: reply?.key, line });
  }
  const echoedKey = feed.echoed.join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees outbox entries once the stream carries their message
  useEffect(() => {
    if (echoedKey !== "") kinOutbox.forgetEchoed(new Set(echoedKey.split("\n")));
  }, [echoedKey]);
  const hasWaitingRefusal = outbox.some(
    (entry) => entry.state === "waiting" && entry.refusal !== undefined,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- settles a refused send once a later live stream read doesn't carry it
  useEffect(() => {
    if (!props.chat.live || !hasWaitingRefusal || props.chat.savedAt === null) return;
    const readAt = new Date(props.chat.savedAt);
    if (Number.isNaN(readAt.getTime())) return;
    const ids = new Set<string>();
    for (const message of streamed.messages) {
      if (message.clientMessageId !== undefined && message.clientMessageId !== null)
        ids.add(message.clientMessageId);
    }
    void kinOutbox.settleUnseen(props.environmentId, props.chatId, ids, readAt);
  }, [
    props.environmentId,
    props.chatId,
    props.chat.live,
    props.chat.savedAt,
    hasWaitingRefusal,
    streamed.messages,
  ]);
  const replyRetry = useKinReplyRetry(
    kinClient.retryReply,
    appAtomRegistry,
    props.environmentId,
    lineWords,
  );
  const canReactHere = useAtomValue(kinClient.react.permissionAtom(props.environmentId));
  const react = useAtomCommand(kinClient.react, "react");
  const canReact =
    canReactHere &&
    viewerMemberId !== null &&
    props.members.some((member) => member.memberId === viewerMemberId && member.role !== "guest");
  const membersById = indexKinMembersById(props.members);
  const reactorName = (memberId: string) => {
    const member = membersById.get(memberId);
    if (member === undefined) return null;
    return member.principal._tag === "agent"
      ? (props.viewer.agentNames.get(member.principal.agentId) ?? lineWords(msg("Agent")))
      : (props.viewer.memberNames?.get(memberId) ?? lineWords(msg("Member")));
  };
  const { landOn } = props;
  const landed = useRef<string | null>(null);
  const openingLine = useRef(false);
  // The message a row opened, tinted a moment once it has loaded so the eye lands on it.
  const [markDone, setMarkDone] = useState<string | null>(null);

  const { stopLead } = props;
  const waiting = useKinWaiting(kinWaiting, kinWaitingWatcher, {
    key:
      props.viewer.personId === null
        ? null
        : {
            environmentId: props.environmentId,
            personId: props.viewer.personId,
            chatId: props.chatId,
          },
    chat: props.waitingChat,
    live: props.connected && props.chat.live,
    presence: props.presence,
    messages: props.chat.value.messages,
  });
  const setStopState = (wakeupId: string, state: KinStopState) =>
    setStops((current) => new Map(current).set(wakeupId, state));
  const refuse = (wakeupIds: ReadonlyArray<string>) => {
    for (const wakeupId of wakeupIds) setStopState(wakeupId, "idle");
    setStopPressedAt((current) => {
      const next = new Map(current);
      for (const wakeupId of wakeupIds) next.delete(wakeupId);
      return next;
    });
    setStopRefused(true);
  };
  const onStop =
    stopLead === null
      ? null
      : (wakeupId: string) => {
          // What waits behind it is held before the Stop goes anywhere.
          waiting.stopped(wakeupId);
          if (composerStops.get(wakeupId) === "stopping") return;
          const at = kinNowMs();
          setStopState(wakeupId, "stopping");
          setStopPressedAt((current) => new Map(current).set(wakeupId, at));
          // Stopping holds until the wake-up's presence clears; past the window it asks again.
          // Any press after the first asks afresh: the first request may still be in flight.
          const sent = stopLead(wakeupId, stopPressedAt.has(wakeupId)).then((outcome) => {
            if (typeof outcome === "boolean") return outcome;
            // Only a group's Stop dialog says the refusal; elsewhere it stays a failed Stop.
            if (props.direct !== false) return false;
            refuse([wakeupId]);
            return true;
          });
          void latestStop(wakeupId, sent).then((ok) => {
            if (!ok) setStopState(wakeupId, "failed");
          });
        };

  const { stopAll } = props;
  const onStopAll =
    onStop === null || stopAll === null
      ? null
      : (wakeupIds: ReadonlyArray<string>) => {
          const at = kinNowMs();
          for (const wakeupId of wakeupIds) {
            waiting.stopped(wakeupId);
            setStopState(wakeupId, "stopping");
          }
          setStopPressedAt((current) => {
            const next = new Map(current);
            for (const wakeupId of wakeupIds) next.set(wakeupId, at);
            return next;
          });
          // One call stops them together, and the agents still waiting to answer. A host
          // without it is asked for each running one instead.
          void stopAll().then((outcome) => {
            if (outcome === "stopped") return;
            // Refused is an answer: asking for each agent would only be refused again.
            if (typeof outcome === "object") return refuse(wakeupIds);
            if (outcome === "nothing") {
              for (const wakeupId of wakeupIds) setStopState(wakeupId, "finished");
              return;
            }
            for (const wakeupId of wakeupIds) {
              const sent = stopLead!(wakeupId, true).then((outcome) => outcome === true);
              void latestStop(wakeupId, sent).then((stopped) => {
                if (!stopped) setStopState(wakeupId, "failed");
              });
            }
          });
        };
  const seenMembers = kinSeenByMembers(props.groupMembers, props.handles);
  const ownLatest =
    props.groupMembers === null ? null : kinLatestOwnMessage(live.messages, props.viewer.personId);

  const { earlierPage, latestSeq, showIntro, hiddenEarlier } = feed;
  const loading = paging.request !== null;
  const canLoadEarlier = props.connected && earlierPage !== null;
  const showHeld = () => {
    transition({ type: "page-start" });
    setAllHeld(true);
    transition({ type: "page-settled", added: true });
  };

  const { connected, unread } = props;
  // Under the main view the chat is mounted but unseen, so nothing in it is read.
  const focused = useKinPageVisible() && !covered;
  const markRead = (seq: number) =>
    runKinCommand(appAtomRegistry, kinClient.markRead, {
      environmentId: props.environmentId,
      input: { chatId: props.chatId, seq },
    }).then((result) => result._tag === "Success");
  const seesEnd = followsEnd && focused && connected && props.chat.live;
  const reading = useRef({ markRead, seesEnd, latestSeq, unread, connected, focused });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the host what the reader has seen, one call in flight at a time
  useEffect(() => {
    const next = { markRead, seesEnd, latestSeq, unread, connected, focused };
    if (kinMarkReadRearms(reading.current, next)) attemptedSeq.current = markedSeq.current;
    reading.current = next;
    const send = () => {
      const current = reading.current;
      if (marking.current) return;
      const seq = kinSeqToMarkRead({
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
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- markRead is rebuilt each render; the ref carries the latest.
  }, [seesEnd, latestSeq, unread, connected, focused]);

  // Read by scroll listeners in the same frame as the person's input, before React renders.
  const followRef = useRef(follow);
  const transition = (event: KinFeedFollowEvent) => {
    const next = resolveKinFeedFollow(followRef.current, event);
    if (next === followRef.current) return;
    followRef.current = next;
    setFollow(next);
  };
  const rail = useKinChatRail(rows, listRef, () =>
    transition({ type: "navigated", seq: reading.current.latestSeq }),
  );

  const loadEarlier = () => {
    if (!canLoadEarlier || earlierPage === null || loading) return;
    const request = ++lastRequest.current;
    // Starts from the paging that fits the stream, so pages dropped by a reset stay dropped.
    setPaging({
      ...paging,
      anchorSeq: paging.anchorSeq ?? live.messages[0]?.seq ?? null,
      request,
      error: null,
    });
    transition({ type: "page-start" });
    void kinClient.readHistoryPage(props.environmentId, earlierPage).then((exit) => {
      if (lastRequest.current !== request) return;
      setPaging((current) =>
        Exit.isSuccess(exit)
          ? {
              ...current,
              earlier: applyKinChatHistory(current.earlier, exit.value),
              exhausted: !exit.value.hasMore,
              request: null,
            }
          : { ...current, request: null, error: KIN_CHAT_COPY.earlierFailed },
      );
      transition({
        type: "page-settled",
        added: Exit.isSuccess(exit) && exit.value.messages.length > 0,
      });
    });
  };

  const seekBefore = feed.landPage?.beforeSeq ?? null;
  const pageFailed = paging.error !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads back, a page at a time, to the message the chat was opened on; stops at the chat's start or a failed page
  useEffect(() => {
    if (seekBefore === null || pageFailed || loading || !canLoadEarlier) return;
    if (landed.current === landOn) return;
    loadEarlier();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- loadEarlier is rebuilt each render and reads the page these name.
  }, [seekBefore, pageFailed, loading, canLoadEarlier, landOn, landed]);

  const openKind = openRow?.kind ?? null;
  const openKey = openRow?.key ?? null;
  const openIndex = openRow?.index ?? -1;
  const openViewPosition = openRow?.viewPosition ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list, outside React, to the requested message or the "New" line on open
  useEffect(() => {
    if (openKind === null || openKey === null || openIndex < 0) return;
    if (openKind === "new-line" ? landed.current !== null : landed.current === openKey) return;
    // Leave the scroll position alone when the reader already moved away before the backlog arrived.
    if (openKind === "new-line" && !followsEnd && !openingLine.current) {
      landed.current = openKey;
      return;
    }
    // Let go of the end first, so the list's pin to its end can't take the reader back down.
    if (followsEnd) {
      if (openKind === "new-line") openingLine.current = true;
      return transition({ type: "land", seq: reading.current.latestSeq });
    }
    openingLine.current = false;
    landed.current = openKey;
    const list = listRef.current;
    if (list === null) return;
    let active = true;
    void list
      .scrollToIndex({ index: openIndex, animated: false, viewPosition: openViewPosition })
      .then(() => {
        if (!active || openKind !== "new-line" || followRef.current.away) return;
        const scrollNode = list.getScrollableNode();
        const atEnd =
          scrollNode instanceof HTMLElement && scrollNode.clientHeight > 0
            ? scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight <= 2
            : list.getState().isAtEnd;
        if (atEnd) transition({ type: "jump-to-end" });
      });
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- transition reads only refs and the stable setFollow.
  }, [openKind, openKey, openIndex, openViewPosition, followsEnd, listRef, landed]);
  const marked = landOn !== null && landIndex >= 0 && markDone !== landOn;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the mark on the message a row opened lasts a moment, then goes
  useEffect(() => {
    if (!marked || landOn === null) return;
    const timer = setTimeout(() => setMarkDone(landOn), KIN_LAND_MARK_MS);
    return () => clearTimeout(timer);
  }, [marked, landOn]);

  const checkEnd = () => {
    const isAtEnd = listRef.current?.getState().isAtEnd ?? true;
    // The list skips its own re-pin while its opening scroll runs, so a message landing then
    // would leave it short of the end; following, we pin it ourselves.
    if (kinRepinsEnd(followRef.current, isAtEnd))
      void listRef.current?.scrollToEnd({ animated: false });
    transition({ type: "end-check", isAtEnd });
    if (isAtEnd) transition({ type: "seen", seq: reading.current.latestSeq });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hears the person's own scrolling on the list's DOM node, and the list's re-pin to its end
  useEffect(() => {
    const list = listRef.current;
    const scrollNode = list?.getScrollableNode();
    if (!list || !(scrollNode instanceof HTMLElement)) return;
    // The coding thread's own input listeners: only these let go of the end.
    const viewport = attachTimelineViewport(scrollNode);
    const unsubscribe = viewport.subscribe((navigation) => {
      const state = list.getState();
      const releases = navigationReleasesFollow(navigation, {
        contentScrollsUp: () => state.scroll > 0,
        awayFromEnd: () => resolveTimelineIsAtEnd(state) === false,
      });
      if (releases) transition({ type: "navigated", seq: reading.current.latestSeq });
    });
    const unlisten = list.getState().listen("isAtEnd", checkEnd);
    return () => {
      unlisten();
      unsubscribe();
      viewport.dispose();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- checkEnd and transition read only refs and the stable setFollow.
  }, []);

  const prefersReducedMotion =
    typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const jumpToEnd = () => {
    transition({ type: "jump-to-end" });
    transition({ type: "seen", seq: latestSeq });
    void listRef.current?.scrollToEnd({ animated: !prefersReducedMotion });
  };

  const toggleRun = (runId: string) => {
    setExpandedRuns((current) => {
      const next = new Set(current);
      if (!next.delete(runId)) next.add(runId);
      return next;
    });
  };

  const sendText = async (
    body: string,
    attachments: ReadonlyArray<KinAttachment> = [],
    images: ReadonlyArray<Blob> = [],
    refs: ReadonlyArray<KinMessageRef> = [],
  ) => (await sendBody(body, attachments, images, refs)) === "queued";

  const sendBody = async (
    body: string,
    attachments: ReadonlyArray<KinAttachment> = [],
    images: ReadonlyArray<Blob> = [],
    refs: ReadonlyArray<KinMessageRef> = [],
  ): Promise<KinWaitingSendResult> => {
    const queued = await kinOutbox.enqueue({
      environmentId: props.environmentId,
      chatId: props.chatId,
      body,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(refs.length > 0 ? { refs } : {}),
    });
    if (queued._tag !== "queued") return queued._tag;
    setSentAt(kinNowMs());
    kinLocalPreviews.remember(
      queued.entry.clientMessageId,
      images.map((image) => URL.createObjectURL(image)),
    );
    jumpToEnd();
    void deliverKinOutbox();
    return "queued";
  };

  const developerHints = useKinDeveloperHints(props.environmentId);
  const hints = developerHints
    ? kinDeveloperChatHints(props.chat.value.messages, {
        presence: props.presence,
        connected: props.connected,
      })
    : null;
  const reactionsByMessage = indexKinReactionsByMessage(streamed.reactions);
  const renderMessage = (
    item: Extract<KinFeedRow, { readonly type: "message" }>,
    group?: Extract<KinChatRow, { readonly type: "cards" }>,
  ) => {
    const { message } = item;
    const shown = display.get(item.key);
    const widget = message.widgetId === null ? undefined : widgets.get(message.widgetId);
    const chips = kinReactionChipsForMessage(
      reactionsByMessage.get(message.messageId),
      viewerMemberId,
      reactorName,
    );
    // The host refuses reactions on approval and deferral cards.
    const reactable =
      canReact &&
      message.status === "posted" &&
      (message.widgetId === null || (widget !== undefined && REACTABLE_WIDGETS.has(widget.type)));
    return (
      <>
        <KinMessageRow
          row={item}
          head={shown?.head ?? null}
          direct={props.direct}
          widget={widget}
          environmentId={props.environmentId}
          viewerPersonId={props.viewer.personId}
          firstName={props.viewer.firstName ?? null}
          heldFor={kinHeldCardAgent(message.author, props.viewer, props.retired?.name ?? null)}
          readOnly={props.readOnly !== null}
          orgId={props.orgId}
          reactions={chips}
          onReact={
            reactable
              ? (emoji: KinReactionEmoji) =>
                  void react({
                    environmentId: props.environmentId,
                    input: kinReactionToggle(chips, message.messageId, emoji),
                  })
              : null
          }
          previewKey={previewKey}
          connected={props.connected}
          developer={
            hints === null ? null : { chatId: props.chatId, hint: kinDeveloperHint(message, hints) }
          }
          mentionNames={props.mentionNames}
          seenBy={
            ownLatest?.messageId === message.messageId && props.connected ? (
              <KinSeenByLine
                peers={props.peers}
                seq={ownLatest.seq}
                members={seenMembers}
                viewerMemberId={viewerMemberId}
              />
            ) : null
          }
          {...(group === undefined
            ? {}
            : {
                group: {
                  question:
                    group.question?.message.widgetId == null
                      ? undefined
                      : widgets.get(group.question.message.widgetId),
                  tasks: group.tasks.map((task) =>
                    task.message.widgetId === null ? undefined : widgets.get(task.message.widgetId),
                  ),
                },
              })}
        />
        {kinChatAgreementCandidate(message, props.viewer.personId) ? (
          <KinChatPromises
            key={message.messageId}
            environmentId={props.environmentId}
            orgId={message.orgId}
            result="open"
            messageId={message.messageId}
          />
        ) : null}
      </>
    );
  };

  const renderItem = ({ item }: { readonly item: KinChatRow }) => {
    switch (item.type) {
      case "message":
        return renderMessage(item);
      case "footer":
        return (
          <KinReplyFooter
            standalone
            message={item.message}
            environmentId={props.environmentId}
            orgId={props.orgId}
            connected={props.connected}
          />
        );
      case "cards":
        return renderMessage(item.first, item);
      case "system": {
        const { retry } = item;
        const inPlace = kinAskInPlace(item.message, { personId: props.viewer.personId });
        return (
          <>
            <KinSystemRow
              title={item.title}
              body={kinSystemLineText(item, lineWords)}
              onOpenAgents={
                item.openAgents ? () => openKinSettings(router.history, "agents") : null
              }
              retryDisabled={!props.connected || replyRetry.busy}
              onRetry={
                retry === null ||
                !replyRetry.allowed ||
                props.readOnly !== null ||
                props.retired !== null
                  ? null
                  : () => {
                      void replyRetry.run(retry).then((failure) => {
                        if (failure !== null) toastManager.add({ type: "error", title: failure });
                      });
                    }
              }
              open={
                item.open === null
                  ? null
                  : { target: item.open, environmentId: props.environmentId, orgId: props.orgId }
              }
              discussion={
                item.discussionId === null || props.teamRoomId === null
                  ? null
                  : {
                      discussionId: item.discussionId,
                      teamRoomId: props.teamRoomId,
                      environmentId: props.environmentId,
                      orgId: props.orgId,
                    }
              }
            />
            {inPlace.kind === "card" ? (
              <div className="mx-auto w-full max-w-4xl px-4 pb-1">
                <div className="min-w-0 w-full max-w-[85%]">
                  <KinAskInPlaceCard
                    askId={inPlace.askId}
                    ended={item.message.askRef?.ended?.ending ?? null}
                    environmentId={props.environmentId}
                    orgId={props.orgId}
                    viewerPersonId={props.viewer.personId}
                    chatId={item.message.chatId}
                    direct={props.direct}
                  />
                </div>
              </div>
            ) : null}
          </>
        );
      }
      case "fold":
        return <KinFoldRow row={item} onToggle={() => toggleRun(item.runId)} />;
      case "relay":
        return (
          <KinRelayRow
            row={item}
            environmentId={props.environmentId}
            orgId={props.orgId}
            teamRoomId={props.teamRoomId}
            previewKey={previewKey}
          />
        );
      case "pending":
        return (
          <KinPendingRow
            entry={item.entry}
            connected={props.connected}
            environmentId={props.environmentId}
            orgId={props.orgId}
            previewKey={previewKey}
            continues={item.continues}
            onEdit={() =>
              void kinOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) return;
                kinLocalPreviews.forget(item.entry.clientMessageId);
                restoreDraft(draftKey, body);
                composerRef.current?.focus();
              })
            }
            onDiscard={() =>
              void kinOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body !== null) kinLocalPreviews.forget(item.entry.clientMessageId);
              })
            }
          />
        );
      case "day":
        return <KinDayRow label={item.label} />;
      case "draft":
        return (
          <KinDraftRow
            row={item}
            environmentId={props.environmentId}
            orgId={props.orgId}
            direct={props.direct === true}
            draftTextAtom={props.draftText(item.draft.draftId)}
          />
        );
    }
  };

  const notice =
    kinStaleNotice(
      {
        connected: props.connected,
        offline: props.offline,
        live: props.chat.live,
        savedAt: props.chat.savedAt,
      },
      "idle",
      (date) => offlineTime.format(date),
    )?.message ?? null;

  const intro =
    showIntro && props.agentName !== null ? (
      <KinIntro
        environmentId={props.environmentId}
        orgId={props.orgId}
        agentName={props.agentName}
        charter={props.charter}
        setsUp={props.setsUp}
        onSend={(text) => void sendText(text)}
        onStart={(text) => {
          appAtomRegistry.set(kinDraftAtom(draftKey), text);
          composerRef.current?.focus();
        }}
      />
    ) : null;

  const header = (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 pb-3 pt-3">
      {props.error === null ? null : (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="error">
            <AlertDescription>{props.error}</AlertDescription>
          </Alert>
          <Button size="sm" variant="outline" onClick={props.onRetry}>
            {lineWords(KIN_RETRY)}
          </Button>
        </div>
      )}
      {hiddenEarlier > 0 ? (
        <Button size="sm" variant="outline" className="self-center" onClick={showHeld}>
          <ChevronUpIcon />
          {gt`Load earlier activity`}
        </Button>
      ) : canLoadEarlier ? (
        <Button
          size="sm"
          variant="outline"
          className="self-center"
          aria-busy={loading}
          disabled={loading}
          onClick={loadEarlier}
        >
          {loading ? <Spinner /> : <ChevronUpIcon />}
          {loading
            ? KIN_CHAT_COPY.loadingEarlier
            : paging.error === null
              ? "Load earlier"
              : "Retry loading earlier"}
        </Button>
      ) : null}
      {paging.error === null ? null : (
        <Alert variant="error">
          <AlertDescription>{paging.error}</AlertDescription>
        </Alert>
      )}
      {rows.length === 0 ? null : intro}
    </div>
  );

  const retiredEmpty = props.retired === null ? null : kinRetiredEmptyChat(props.retired.name);
  const empty = feed.empty
    ? (intro ?? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              {retiredEmpty !== null
                ? retiredEmpty.title
                : props.agentName === null
                  ? KIN_CHAT_COPY.none
                  : KIN_CHAT_COPY.sayHello(props.agentName)}
            </EmptyTitle>
            <EmptyDescription>
              {retiredEmpty !== null
                ? retiredEmpty.detail
                : props.agentName === null
                  ? KIN_CHAT_COPY.empty
                  : (props.about ?? KIN_CHAT_COPY.emptyDirect)}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ))
    : null;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {heard.line}
      </p>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <LegendList<KinChatRow>
          ref={listRef}
          data={rows}
          keyExtractor={(row) => row.key}
          // A draft recycles into the agent bubble its message will take.
          getItemType={(row) =>
            row.type === "message"
              ? row.own
                ? "own"
                : "other"
              : row.type === "draft"
                ? "other"
                : row.type
          }
          renderItem={({ item, index }: { readonly item: KinChatRow; readonly index: number }) =>
            marked && index === landIndex ? (
              <div className="rounded-lg bg-primary/10">{renderItem({ item })}</div>
            ) : (
              renderItem({ item })
            )
          }
          // Both reach rows only through renderItem, which the list doesn't watch.
          extraData={[marked, streamed.widgets, streamed.reactions, canReact, display, hints]}
          estimatedItemSize={72}
          recycleItems={false}
          alignItemsAtEnd
          initialScrollAtEnd
          maintainScrollAtEnd={
            followsEnd
              ? { animated: false, on: { dataChange: true, itemLayout: true, layout: true } }
              : false
          }
          maintainVisibleContentPosition={followsEnd ? false : KIN_KEEP_READER_PLACE}
          onStartReached={() => {
            const at = { following: followRef.current.following, hiddenEarlier };
            if (kinReadsEarlierAtTop({ ...at, pageFailed: paging.error !== null })) loadEarlier();
          }}
          onScroll={() => {
            checkEnd();
            rail.onScroll();
          }}
          className="scrollbar-gutter-both min-h-0 flex-1 overflow-x-hidden overscroll-y-contain"
          ListHeaderComponent={header}
          ListEmptyComponent={empty}
          ListFooterComponent={
            <>
              {props.groupMembers === null || !props.connected ? null : (
                <KinTypingLine
                  peers={props.peers}
                  members={seenMembers}
                  viewerMemberId={viewerMemberId}
                />
              )}
              <KinPresenceLines
                environmentId={props.environmentId}
                presence={
                  // The paused line over the composer already says why the message waits.
                  props.paused === null
                    ? props.presence
                    : props.presence.filter((line) => line.state !== "paused")
                }
                held={props.held}
                direct={props.direct === true}
                messages={props.chat.value.messages}
                showName={props.direct !== true}
                stops={stops}
                agentNames={props.viewer.agentNames}
              />
            </>
          }
        />
        {rail.rail}
      </div>
      <div className="relative mx-auto w-full max-w-4xl px-4 pb-4">
        {unseen > 0 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-full flex justify-center pb-3">
            <Button
              size="sm-pill"
              variant="glass"
              className="pointer-events-auto"
              aria-label={KIN_CHAT_COPY.unseen(unseen)}
              onClick={jumpToEnd}
            >
              <ArrowDownIcon />
              New messages
            </Button>
          </div>
        ) : !followsEnd && rows.length > 0 ? (
          // At the lane's right edge, not its centre, where it sat on the page's words.
          <div className="pointer-events-none absolute right-4 bottom-full pb-3">
            <Button
              size="icon-pill"
              variant="glass"
              className="pointer-events-auto"
              aria-label={KIN_SCROLL_TO_END_LABEL}
              onPointerDown={(event) => event.preventDefault()}
              onClick={jumpToEnd}
            >
              <ArrowDownIcon />
            </Button>
          </div>
        ) : null}
        {notice === null ? (
          <KinStandInLine
            environmentId={props.environmentId}
            className="pb-2 text-center text-xs text-muted-foreground"
          />
        ) : (
          <p role="status" className="pb-2 text-center text-xs text-muted-foreground">
            {notice}
          </p>
        )}
        {props.groupNotice === null ? null : (
          <p role="status" className="pb-2 text-center text-xs text-muted-foreground">
            {props.groupNotice}
          </p>
        )}
        {feed.composer === "retired" && props.retired !== null ? (
          <div role="status" className="flex flex-col items-center gap-2 py-3">
            <p className="text-center text-sm text-muted-foreground">
              {kinRetiredChatLine(props.retired.name, props.retired.restorable !== null)}
            </p>
            {props.retired.restorable === null ? null : (
              <KinRestoreAgent agent={props.retired.restorable} />
            )}
          </div>
        ) : feed.composer === "read-only" ? (
          <p role="status" className="py-3 text-center text-sm text-muted-foreground">
            {props.readOnly}
          </p>
        ) : (
          <>
            {props.paused === null ? null : (
              <KinPausedLine environmentId={props.environmentId} {...props.paused} />
            )}
            <KinWaitingRows waiting={waiting} onEdit={(body) => restoreDraft(draftKey, body)} />
            <KinComposer
              waiting={waiting.offered ? waiting : null}
              draftKey={draftKey}
              environmentId={props.environmentId}
              pendingRefKey={kinPendingRefKey(props.environmentId, props.chatId)}
              recipient={props.title}
              textareaRef={composerRef}
              onSend={sendText}
              mentionable={props.mentionable}
              onlyWhenNamed={props.onlyWhenNamed}
              typing={{
                environmentId: props.environmentId,
                chatId: props.chatId,
                enabled:
                  props.connected &&
                  (props.groupMembers ?? []).some(
                    (member) =>
                      member.leftAt === null &&
                      member.principal._tag === "person" &&
                      member.principal.personId !== props.viewer.personId,
                  ),
              }}
              sentAt={sentAt}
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
                      forgetRefused: () => setStopRefused(false),
                    }
              }
            />
          </>
        )}
      </div>
      <ExpandedImageDialogHost threadKey={previewKey} />
    </div>
  );
}

/**
 * What each working agent is doing, with its pebble, one line each under the feed. The row keeps
 * its height when empty, so a reply landing never shifts the feed. Static text: it changes on
 * 15 s ticks. Stop is the composer's; the line only says how a Stop is going.
 */
function KinPresenceLines(props: {
  readonly environmentId: EnvironmentId;
  readonly presence: ReadonlyArray<KinPresence>;
  readonly held: KinLabelHoldSnapshot;
  readonly direct: boolean;
  /** The chat's messages: a finished line hops only once its reply has landed. */
  readonly messages: ReadonlyArray<KinMessage>;
  readonly showName: boolean;
  readonly stops: ReadonlyMap<string, KinStopState>;
  readonly agentNames: ReadonlyMap<string, string>;
}) {
  const now = useKinPresenceNow(props.presence.some(kinPresenceNeedsClock));
  const done = useKinDoneFaces(props.presence, props.messages);
  const rows = kinWorkingLines(props.presence, now, noStop, props.held);
  const finished = done.filter((agentId) => !rows.some((row) => row.presence.agentId === agentId));
  const live = kinLiveFaces({
    direct: props.direct,
    lines: [...rows.map((row) => row.presence.agentId), ...finished],
  }).lines;
  const slots = useKinLineSlots([...rows.map((row) => row.presence.agentId), ...finished]);
  if (slots.length === 0) return <div className="h-9" />;
  return (
    <>
      {slots.map((agentId) => {
        const row = rows.find((one) => one.presence.agentId === agentId);
        return row === undefined ? (
          // Where the line stood, its face alone takes the reply in, then the row goes.
          <div
            key={agentId}
            aria-hidden
            className="mx-auto flex h-9 w-full max-w-4xl items-center px-5"
          >
            <KinAvatar
              avatar={kinAgentAvatar(agentId)}
              size="sm"
              face={{ state: "done", live: live.has(agentId) }}
            />
          </div>
        ) : (
          <KinPresenceLine
            key={row.presence.agentId}
            environmentId={props.environmentId}
            row={row}
            live={live.has(row.presence.agentId)}
            name={props.agentNames.get(row.presence.agentId) ?? null}
            showName={props.showName}
            stop={
              row.presence.wakeupId === null
                ? "idle"
                : (props.stops.get(row.presence.wakeupId) ?? "idle")
            }
          />
        );
      })}
    </>
  );
}

const noStop = () => false;

function KinPresenceLine(props: {
  readonly environmentId: EnvironmentId;
  readonly row: KinWorkingLine;
  readonly live: boolean;
  readonly name: string | null;
  readonly showName: boolean;
  readonly stop: KinStopState;
}) {
  const gt = useGT();
  const { presence, line } = props.row;
  const timerStart = kinPresenceTimerStart(presence);
  const { stop } = props;
  const showName = props.showName && props.name !== null;
  return (
    <div className="mx-auto flex h-9 w-full max-w-4xl items-center gap-2 px-5 text-muted-foreground text-xs">
      <div className="shrink-0">
        <KinAvatar
          avatar={kinAgentAvatar(presence.agentId)}
          size="sm"
          face={{ state: kinAgentFaceState(props.row, false), live: props.live }}
        />
      </div>
      <p role="status" aria-live="polite" className="flex min-w-0 items-center gap-1.5">
        {showName ? (
          <>
            <span className="max-w-44 truncate font-medium text-foreground">{props.name}</span>
            <span aria-hidden="true" className="shrink-0">
              ·
            </span>
          </>
        ) : null}
        <span className="min-w-0 truncate">{line.text}</span>
      </p>
      {timerStart === null ? null : (
        // The timer ticks on its own; screen readers hear the presence text, not every second.
        <span aria-hidden="true" className="shrink-0">
          <KinWorkingTimer createdAt={timerStart} environmentId={props.environmentId} />
        </span>
      )}
      {stop === "idle" ? null : (
        <span role={stop === "failed" ? "alert" : "status"} className="shrink-0">
          {stop === "failed"
            ? "Couldn't stop"
            : stop === "finished"
              ? gt`Nothing was running`
              : KIN_WORKING_COPY.stopping}
        </span>
      )}
    </div>
  );
}

/** First run in the owner's chat with their lead: what it does and a few asks to start with. */
function KinIntro(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly agentName: string;
  readonly charter: string | null;
  readonly setsUp: boolean;
  readonly onSend: (text: string) => void;
  readonly onStart: (text: string) => void;
}) {
  const router = useRouter();
  const countryNeeded = useKinCountryNeeded(props);
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const countryFirst = countryNeeded && ownerLevel;
  const answer = useKinWhatWeSellAnswer(
    { environmentId: props.environmentId, orgId: KinOrgId.make(props.orgId) },
    props.setsUp && ownerLevel,
  );
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{KIN_CHAT_COPY.sayHello(props.agentName)}</EmptyTitle>
        <EmptyDescription>
          {props.charter ??
            `Ask for what you need in plain words. ${props.agentName} replies here, and asks you when a decision is yours.`}
        </EmptyDescription>
        {typeof answer === "string" ? (
          <EmptyDescription>{kinIntroSetUpLine(props.agentName, answer)}</EmptyDescription>
        ) : null}
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {countryFirst ? (
          <Button size="sm" onClick={() => openKinSettings(router.history, "company")}>
            {KIN_INTRO_COUNTRY}
          </Button>
        ) : null}
        {KIN_INTRO_PROMPTS.map((prompt) =>
          prompt.send ? (
            <Button
              key={prompt.text}
              size="sm"
              variant="outline"
              title={kinIntroSendsTo(props.agentName)}
              onClick={() => props.onSend(prompt.text)}
            >
              {prompt.label}
            </Button>
          ) : (
            <Button
              key={prompt.text}
              size="sm"
              variant="outline"
              title={KIN_INTRO_START_HINT}
              onClick={() => props.onStart(prompt.text)}
            >
              {prompt.label}
            </Button>
          ),
        )}
      </div>
    </Empty>
  );
}

const lengthFormat = new Intl.NumberFormat();
const noop = () => {};

/**
 * The chat's text box. A send goes to the outbox, which shows it at once and delivers it when the
 * host is reachable. Enter sends; Shift+Enter adds a line.
 */
function KinComposer(props: {
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly recipient: string;
  readonly textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onSend: (
    body: string,
    attachments: ReadonlyArray<KinAttachment>,
    images: ReadonlyArray<Blob>,
    refs: ReadonlyArray<KinMessageRef>,
  ) => Promise<boolean>;
  /** Where a doc section pointed at for this chat waits until it is sent. */
  readonly pendingRefKey: string;
  /** Who the message can name, offered on `@`; a named agent answers it. */
  readonly mentionable: ReadonlyArray<KinMentionTarget>;
  /** The group's agents answer only when named, which the empty box says. */
  readonly onlyWhenNamed: boolean;
  readonly typing: Parameters<typeof useKinTypingSender>[0];
  /** When this person last sent in this chat, from any send path; null before any. */
  readonly sentAt: number | null;
  /** What an empty composer's Stop can end; null where this person can stop nothing here. */
  readonly stop: KinComposerStopProps | null;
  /** While a direct chat's agent works: a message can wait for its reply instead. */
  readonly waiting: Pick<KinWaitingControls, "add"> | null;
}) {
  const { draftKey, environmentId, recipient, textareaRef, onSend } = props;
  const typing = useKinTypingSender(props.typing);
  const m = useMessages();
  const gt = useGT();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const waitShortcut = { context: { composerFocus: true, turnRunning: true } };
  // The text a wait was refused for, and why: said until the box changes.
  const [refused, setRefused] = useState<{ readonly text: string; readonly why: string } | null>(
    null,
  );
  // Where the caret is, and the text the suggestions were last dismissed for.
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const atom = kinDraftAtom(draftKey);
  const text = useAtomValue(atom);
  const pendingAtom = kinPendingRefAtom(props.pendingRefKey);
  const pending = useAtomValue(pendingAtom);
  const full = useAtomValue(kinOutbox.fullAtom(environmentId));
  const files = useKinComposerAttachments({
    environmentId,
    draftKey,
    photoMaxEdge: KIN_CHAT_PHOTO_MAX_EDGE,
  });
  const pickPhotos = useAtomValue(kinPickPhotosAtom(draftKey));
  const pickedOnArrival = () => appAtomRegistry.set(kinPickPhotosAtom(draftKey), false);
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const length = text.trim().length;
  const tooLong = length > KIN_MESSAGE_MAX_LENGTH;
  const hasContent = length > 0 || files.count > 0;
  const canSend = hasContent && !tooLong && !full && files.blockReason === null && !sending;
  const now = useKinSendHoldNow(props.sentAt);
  // As in a coding thread: with nothing typed or attached, the Send spot is Stop while an agent
  // works. Enter never stops: it only sends, and an empty box sends nothing.
  const action =
    props.stop === null || sending
      ? ({ kind: "send" } as const)
      : kinComposerAction({ ...props.stop, hasContent, sentAt: props.sentAt, now });
  // A group's Stop dialog: the runs it opened on, and whether it has stopped any yet.
  const [asking, setAsking] = useState<{
    readonly wakeupIds: ReadonlyArray<string>;
    readonly sent: boolean;
  } | null>(null);
  const stopView =
    props.stop === null || asking === null
      ? ({ kind: "none" } as const)
      : kinStopDialogView({
          presence: props.stop.presence,
          asked: asking.wakeupIds,
          stops: props.stop.stops,
          now,
        });
  const stopRefusal =
    props.stop === null
      ? null
      : props.stop.refused || (asking !== null && props.stop.refusedByRule)
        ? kinStopDialogCopy(m).cannotStopHere
        : null;
  const hint = tooLong
    ? KIN_COMPOSER_COPY.tooLong(
        lengthFormat.format(length),
        lengthFormat.format(KIN_MESSAGE_MAX_LENGTH),
      )
    : full
      ? KIN_COMPOSER_COPY.tooMany
      : files.blockReason;
  const notice = hint ?? files.refusal ?? (refused?.text === text ? refused.why : null);

  const send = async (choice: KinSendChoice = KIN_WAITING_DEFAULT) => {
    const drafted = appAtomRegistry.get(atom);
    const body = drafted.trim();
    if (body.length > KIN_MESSAGE_MAX_LENGTH) return;
    if (choice === "wait" && props.waiting !== null) {
      const onlyText = kinWaitingRefusal(files.count, appAtomRegistry.get(pendingAtom) !== null);
      if (onlyText !== null) return setRefused({ text: drafted, why: onlyText });
      if (body.length === 0) return;
      // The same guard as Send: a second press while this one saves does nothing.
      setSending(true);
      const added = await props.waiting.add(body).finally(() => setSending(false));
      // Not saved in this browser: the text stays as typed, and the notice line says so.
      if (added === "notSaved") return setRefused({ text: drafted, why: KIN_WAITING_COPY.notKept });
      if (added === "added") {
        // Only once it is kept; anything typed meanwhile stays.
        const typed = appAtomRegistry.get(atom);
        appAtomRegistry.set(atom, typed.startsWith(drafted) ? typed.slice(drafted.length) : typed);
        return textareaRef.current?.focus();
      }
    }
    setSending(true);
    // `deliver` rejects only if a rejection escapes the outbox; the button must come back either way.
    await deliver(drafted, body).catch(() => undefined);
    setSending(false);
    // A clicked Send went disabled while it sent, which drops focus: the next message starts here.
    textareaRef.current?.focus();
  };

  const deliver = async (drafted: string, body: string) => {
    // The text stays in the box while files upload, so a failed upload loses nothing.
    const settled = await files.settle();
    if (settled._tag === "blocked") return;
    typing.stopped();
    if (body.length === 0 && settled.attachments.length === 0) return;
    const held = appAtomRegistry.get(pendingAtom);
    // The words leave the box as their Sending bubble appears; anything typed meanwhile stays.
    const typed = appAtomRegistry.get(atom);
    const took = typed.startsWith(drafted);
    if (took) appAtomRegistry.set(atom, typed.slice(drafted.length));
    // A rejection counts as not kept (`send` drops it anyway); React Compiler can't take `finally`.
    const kept = await onSend(
      body,
      settled.attachments,
      settled.images,
      held === null ? [] : [held.ref],
    ).catch(() => false);
    if (!kept) {
      if (took) appAtomRegistry.set(atom, drafted + appAtomRegistry.get(atom));
      return;
    }
    if (appAtomRegistry.get(pendingAtom) === held) appAtomRegistry.set(pendingAtom, null);
    files.clear();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files);
    if (!files.canAttach || pasted.length === 0) return;
    const plainText = event.clipboardData.getData("text/plain");
    if (!shouldHandleComposerAttachmentPaste({ files: pasted, plainText })) return;
    event.preventDefault();
    void files.add(pasted);
  };

  const dropsFiles = (event: DragEvent<HTMLFormElement>) =>
    files.canAttach && event.dataTransfer.types.includes("Files");

  const mention = dismissed === text ? null : kinMentionQuery(text, caret, props.mentionable);
  // The highlighted suggestion, kept only for the query it was moved in.
  const mentionKey = mention === null ? "" : text.slice(mention.start, caret);
  const [moved, setMoved] = useState({ key: "", index: 0 });
  const activeMention =
    mention === null || moved.key !== mentionKey
      ? 0
      : Math.min(moved.index, mention.matches.length - 1);
  const mentionListId = useId();
  const pickMention = (target: KinMentionTarget) => {
    if (mention === null) return;
    const next = kinApplyMention(text, mention.start, caret, target.insert);
    appAtomRegistry.set(atom, next.text);
    setCaret(next.cursor);
    // The caret moves once React has written the new text into the box.
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (mention !== null) {
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(text);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const count = mention.matches.length;
        const step = event.key === "ArrowDown" ? 1 : count - 1;
        const index = (activeMention + step) % count;
        setMoved({ key: mentionKey, index });
        // A long list scrolls in its own box; the chosen name stays in sight.
        document.getElementById(`${mentionListId}-${index}`)?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        pickMention(mention.matches[activeMention]!);
        return;
      }
    }
    if (
      props.waiting !== null &&
      resolveShortcutCommand(event, keybindings, waitShortcut) === "composer.sendAlternate"
    ) {
      event.preventDefault();
      if (canSend) void send(KIN_WAITING_DEFAULT === "now" ? "wait" : "now");
      return;
    }
    // The coding thread's Stop shortcut, where people set one: one agent, or all at once.
    if (
      action.kind === "stop" &&
      props.stop !== null &&
      !action.stopping &&
      resolveShortcutCommand(event, keybindings, waitShortcut) === "thread.stop"
    ) {
      event.preventDefault();
      const wakeupIds = action.targets.map((target) => target.wakeupId);
      if (props.stop.ask && action.several) setAsking({ wakeupIds, sent: false });
      else if (wakeupIds.length > 1 && props.stop.onStopAll !== null)
        props.stop.onStopAll(wakeupIds);
      else for (const wakeupId of wakeupIds) props.stop.onStop(wakeupId);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (canSend) void send();
  };

  return (
    <div className="flex flex-col gap-1">
      <KinComposerNotice notice={notice} />
      {mention === null ? null : (
        <div
          id={mentionListId}
          role="listbox"
          aria-label={gt`People and agents you can name`}
          className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto px-1 py-0.5"
        >
          {mention.matches.map((target, index) => (
            <Button
              key={target.key}
              id={`${mentionListId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === activeMention}
              size="xs"
              variant={index === activeMention ? "outline" : "ghost"}
              // Keeps the caret in the box, so the name lands where it was typed.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pickMention(target)}
            >
              <KinAvatar avatar={target.avatar} size="xs" />
              {target.name}
              {target.handle !== null ? (
                <span className="text-muted-foreground">@{target.handle}</span>
              ) : target.names > 1 ? (
                <span className="text-muted-foreground">
                  {kinMentionSharedText(target.names, m)}
                </span>
              ) : null}
            </Button>
          ))}
        </div>
      )}
      {pending === null ? null : (
        <div className="flex items-center gap-1 px-1">
          <KinDocRefMark label={kinDocRefLabel(pending.ref)} />
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={`Remove ${kinDocRefLabel(pending.ref)}`}
            onClick={() => appAtomRegistry.set(pendingAtom, null)}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div
            data-chat-composer-main-surface="true"
            // The ring an input shows while typed in, so the box says it has the keyboard.
            className={composerMainSurfaceClassName(
              "ring-ring/64 dark:ring-ring/80 has-[textarea:focus-visible]:ring-[3px] has-[textarea:focus-visible]:ring-inset has-[textarea:focus-visible]:after:border-ring",
            )}
          >
            <form
              className={cn(
                dragOver && "rounded-[inherit] bg-accent/45 ring-1 ring-inset ring-primary/70",
              )}
              {...(hasContent || sending ? { [KIN_UNSENT_ATTRIBUTE]: "" } : {})}
              onSubmit={(event) => {
                event.preventDefault();
                if (canSend) void send();
              }}
              onDragOver={(event) => {
                if (!dropsFiles(event)) return;
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setDragOver(false);
              }}
              onDrop={(event) => {
                if (!dropsFiles(event)) return;
                event.preventDefault();
                setDragOver(false);
                void files.add(Array.from(event.dataTransfer.files));
                textareaRef.current?.focus();
              }}
            >
              <KinComposerAttachmentStrip
                environmentId={environmentId}
                draftKey={draftKey}
                state={files}
              />
              {/* The thread composer's editor box, so both composers are one size. */}
              <div className="px-4 pt-3.5 pb-2 sm:pt-4">
                <textarea
                  className="-m-1 block field-sizing-content max-h-52 min-h-[calc(2lh+--spacing(2))] w-[calc(100%+--spacing(2))] resize-none overflow-y-auto bg-transparent p-1 text-sm leading-relaxed wrap-break-word pointer-coarse:text-(length:--font-size-prompt-touch) text-foreground outline-none placeholder:text-placeholder"
                  ref={textareaRef}
                  // Arriving from a doc with a section in hand, the next thing is to type.
                  autoFocus={pending !== null}
                  value={text}
                  aria-label={`Message ${recipient}`}
                  {...{ [KIN_COMPOSER_ATTRIBUTE]: "" }}
                  {...(mention === null
                    ? {}
                    : {
                        "aria-controls": mentionListId,
                        "aria-activedescendant": `${mentionListId}-${activeMention}`,
                        "aria-autocomplete": "list" as const,
                      })}
                  placeholder={
                    pending !== null
                      ? kinDocAskPlaceholder(pending)
                      : props.onlyWhenNamed
                        ? gt`Name an agent with @ to get an answer`
                        : `Message ${recipient}`
                  }
                  onChange={(event) => {
                    appAtomRegistry.set(atom, event.target.value);
                    setCaret(event.target.selectionStart);
                    typing.typed(event.target.value);
                  }}
                  onBlur={typing.stopped}
                  onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
                  onKeyDown={onKeyDown}
                  onPaste={onPaste}
                />
              </div>
              <div className="flex items-center justify-between px-2 pb-2">
                <div className="flex items-center">
                  {files.canAttach ? (
                    <KinAttachButton
                      key={draftKey}
                      addComposerAttachments={(picked) => files.add(picked)}
                      focusComposer={() => textareaRef.current?.focus()}
                      pickOnArrival={{
                        ask: pickPhotos,
                        asked: pickedOnArrival,
                        line: KIN_BILLS.attachLine,
                      }}
                    />
                  ) : null}
                </div>
                {action.kind === "stop" && props.stop !== null ? (
                  <KinComposerStop
                    action={action}
                    stop={props.stop}
                    onAsk={
                      props.stop.ask && action.several
                        ? () =>
                            setAsking({
                              wakeupIds: action.targets.map((target) => target.wakeupId),
                              sent: false,
                            })
                        : null
                    }
                    // Stop turns into "Stopping…" and then goes: the person's place is the box.
                    onStopped={() => textareaRef.current?.focus()}
                  />
                ) : (
                  <div className="flex items-center gap-1">
                    {props.waiting === null || !hasContent ? null : (
                      <KinSendChoiceMenu
                        disabled={!canSend}
                        shortcut={shortcutLabelForCommand(
                          keybindings,
                          "composer.sendAlternate",
                          waitShortcut,
                        )}
                        onChoose={(choice) => void send(choice)}
                      />
                    )}
                    <ComposerPrimaryActions
                      compact={false}
                      canOperateThread
                      pendingAction={null}
                      isRunning={false}
                      canInterrupt={false}
                      isSendBusy={sending}
                      sendDisabledReason={hint}
                      isEnvironmentUnavailable={false}
                      isPreparingWorktree={false}
                      hasSendableContent={hasContent}
                      onPreviousPendingQuestion={noop}
                      onInterrupt={noop}
                      {...(props.waiting === null
                        ? {}
                        : {
                            onSubmitMessage: (event: MouseEvent<HTMLButtonElement>) => {
                              // As in a coding thread: a modifier-click does the other.
                              if (!event.metaKey && !event.ctrlKey) return;
                              event.preventDefault();
                              if (canSend)
                                void send(KIN_WAITING_DEFAULT === "now" ? "wait" : "now");
                            },
                          })}
                    />
                  </div>
                )}
              </div>
            </form>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {props.stop === null || (asking === null && stopRefusal === null) ? null : (
        <KinStopDialog
          open={
            stopRefusal !== null || (asking !== null && !(asking.sent && stopView.kind === "none"))
          }
          view={stopView}
          refused={stopRefusal}
          agentNames={props.stop.agentNames}
          sent={asking?.sent ?? false}
          onStop={(wakeupId) => {
            props.stop?.onStop(wakeupId);
            if (asking !== null) setAsking({ ...asking, sent: true });
          }}
          onStopAll={(wakeupIds) => {
            const stop = props.stop;
            if (stop === null) return;
            if (stop.onStopAll === null) for (const wakeupId of wakeupIds) stop.onStop(wakeupId);
            else stop.onStopAll(wakeupIds);
            if (asking !== null) setAsking({ ...asking, sent: true });
          }}
          onClose={() => {
            props.stop?.forgetRefused();
            setAsking(null);
          }}
          returnFocus={textareaRef}
        />
      )}
    </div>
  );
}

interface KinComposerStopProps {
  readonly presence: ReadonlyArray<KinPresence>;
  readonly mayStop: (agentId: string, presence?: KinPresence) => boolean;
  readonly stops: ReadonlyMap<string, KinStopState>;
  readonly agentNames: ReadonlyMap<string, string>;
  readonly onStop: (wakeupId: string) => void;
  /** Stops these and every agent still waiting to answer, in one go; null where unsupported. */
  readonly onStopAll: ((wakeupIds: ReadonlyArray<string>) => void) | null;
  /** A group's Stop asks first which agents, and says it never touches people. */
  readonly ask: boolean;
  /** The host refused a Stop asked here, or says this person may no longer stop agents here
   * (as when an owner joins meanwhile): the dialog says who may in place of its choices. */
  readonly refused: boolean;
  readonly refusedByRule: boolean;
  readonly forgetRefused: () => void;
}

/**
 * The composer's Stop, in Send's place and at its size: one agent stops at once, several open a
 * menu of each still running (and Stop all), so a second click never stops another agent unasked.
 * While every run is stopping it reads "Stopping…" and does nothing.
 */
function KinComposerStop(props: {
  readonly action: Extract<ReturnType<typeof kinComposerAction>, { readonly kind: "stop" }>;
  readonly stop: KinComposerStopProps;
  readonly onStopped: () => void;
  /** Opens the group's Stop dialog instead; null where Stop stops at once. */
  readonly onAsk: (() => void) | null;
}) {
  const { stop } = props;
  const { targets, several } = props.action;
  const name = (agentId: string) => stop.agentNames.get(agentId) ?? "the agent";
  const [only] = targets;
  const stopping = props.action.stopping || only === undefined;
  const menu = !stopping && several && props.onAsk === null;
  const copy = kinStopDialogCopy(useMessages());
  const label = stopping
    ? copy.stopping
    : several || props.onAsk !== null
      ? copy.stop
      : stop.stops.get(only.wakeupId) === "failed"
        ? KIN_CHAT_COPY.stopAgain
        : copy.stopAgent(name(only.agentId));
  const button = (
    <Button
      size="icon-pill"
      variant="destructive"
      aria-label={label}
      // Stays focusable while stopping, so a keyboard user's place is kept.
      aria-disabled={stopping || undefined}
      // A tap keeps the box focused: on a phone the box's focus hides the bottom bar, and the bar
      // coming back mid-tap moved Stop out from under the finger.
      onPointerDown={menu ? undefined : (event) => event.preventDefault()}
      onClick={() => {
        if (stopping) return;
        if (props.onAsk !== null) return props.onAsk();
        if (several) return;
        stop.onStop(only.wakeupId);
        props.onStopped();
      }}
    />
  );
  const glyph = <SquareIcon className="size-3 fill-current" aria-hidden="true" />;
  if (menu)
    return (
      <Menu>
        <MenuTrigger render={button}>{glyph}</MenuTrigger>
        <MenuPopup side="top" align="end">
          {targets.map((target) => (
            <MenuItem
              key={target.wakeupId}
              variant="destructive"
              onClick={() => {
                stop.onStop(target.wakeupId);
                props.onStopped();
              }}
            >
              {copy.stopAgent(name(target.agentId))}
            </MenuItem>
          ))}
          {targets.length > 1 ? (
            <MenuItem
              variant="destructive"
              onClick={() => {
                if (stop.onStopAll === null)
                  for (const target of targets) stop.onStop(target.wakeupId);
                else stop.onStopAll(targets.map((target) => target.wakeupId));
                props.onStopped();
              }}
            >
              {KIN_CHAT_COPY.stopAll}
            </MenuItem>
          ) : null}
        </MenuPopup>
      </Menu>
    );
  return (
    <Tooltip>
      <TooltipTrigger render={button}>{glyph}</TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}
