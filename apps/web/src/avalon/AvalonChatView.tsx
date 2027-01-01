import { avalonPairLine } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { avalonAwayLine } from "@t3tools/client-runtime/avalon/avalonAway";
import { AvalonComposerNotice, AvalonMentionUnclear } from "./AvalonComposerNotice";
import { AvalonPausedLine } from "./AvalonPausedLine";
import { AVALON_PAUSED_CHAT } from "@t3tools/client-runtime/avalon/avalonPausedChat";
import { openAvalonProfile } from "./avalonProfileState";
import {
  AVALON_HOST_OFFLINE,
  AVALON_RETRY,
  avalonFailureText,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonOwnsDirectChat } from "@t3tools/client-runtime/avalon/avalonClearChat";
import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import { resolveTimelineIsAtEnd } from "../components/chat/MessagesTimeline.logic";
import {
  attachTimelineViewport,
  navigationReleasesFollow,
} from "../components/chat/timelineViewport";
import {
  avalonCanModifyOwnMessage,
  avalonChatGoneCopy,
  avalonFeedViewer,
  type AvalonChatScreenState,
  type AvalonFeedRow,
  type AvalonFeedViewer,
  AVALON_CHAT_COPY,
  avalonEmptyChat,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonRepinsEnd } from "@t3tools/client-runtime/avalon/avalonFeedFollow";
import {
  avalonIntroSendsTo,
  AVALON_INTRO_PROMPTS,
  AVALON_INTRO_START_HINT,
} from "@t3tools/client-runtime/avalon/avalonIntro";
import {
  avalonHeldCardAgent,
  avalonRetiredChatLine,
  avalonRetiredEmptyChat,
} from "@t3tools/client-runtime/avalon/avalonAgentRetire";
import {
  avalonComposerStopTargets,
  avalonPresenceNeedsClock,
  avalonPresenceTimerStart,
  avalonWorkingLines,
  type AvalonStopState,
  type AvalonLabelHoldSnapshot,
  type AvalonWorkingLine,
} from "@t3tools/client-runtime/avalon/avalonLive";
import { avalonAgentFaceState, avalonLiveFaces } from "@t3tools/client-runtime/avalon/avalonFaces";
import {
  useAvalonDoneFaces,
  useAvalonLineSlots,
} from "@t3tools/client-runtime/avalon/react/avalonFaceHooks";
import {
  AVALON_WORKING_COPY,
  avalonChatWorkingItems,
  avalonWorkingRereadKey,
} from "@t3tools/client-runtime/avalon/avalonChatWorking";
import { useAvalonSendHoldNow } from "@t3tools/client-runtime/avalon/react/avalonSendHold";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import {
  avalonAgentAvatar,
  avalonChatPinned,
  avalonStaleNotice,
  type AvalonAvatarView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  avalonDocAskPlaceholder,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { AuthOrchestrationOperateScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import {
  AvalonChatId,
  AvalonOrgId,
  type AvalonAttachment,
  type AvalonChatPinsResult,
  type AvalonMessageId,
  type AvalonMessageRef,
  type AvalonMessage,
  type AvalonPresence,
} from "@t3tools/contracts/avalonChat";
import { avalonComputerNoticeId, avalonNoticesOnlyChat } from "@t3tools/contracts/avalonHostCare";
import { avalonWhenFormat } from "@t3tools/contracts/avalonWhen";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link, Navigate, useRouter } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ArrowDownIcon, ArrowLeftIcon, ChevronUpIcon, SquareIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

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
import { useSidebar } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { Spinner } from "../components/ui/spinner";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { AVALON_TOUCH_HIT } from "./avalonTouchHit";
import { useAvalonChatCovered } from "./avalonChatCovered";
import { useAvalonPageVisible } from "./AvalonSinceLookedLine";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAvalonReplyRetry } from "@t3tools/client-runtime/avalon/react/avalonReplyRetryHooks";
import { toastManager } from "../components/ui/toast";
import type { AvalonFace } from "./AvalonAgentFace";
import { AvalonAvatar } from "./AvalonAvatar";
import { AvalonStopDialog } from "./AvalonStopDialog";
import {
  avalonStopDialogCopy,
  avalonStopDialogView,
} from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { useAvalonChatRail } from "./AvalonChatRail";
import { AvalonChatPinsStrip } from "./AvalonChatPins";
import { AvalonChatRecordPin, AvalonChatTaskFace, AvalonChatTaskPin } from "./AvalonChatTaskPin";
import {
  avalonChatTaskDropped,
  avalonChatTaskOf,
  avalonChatWithoutTask,
} from "./avalonChatTaskAtoms";
import { useAvalonPinZones } from "./useAvalonPins";
import { AvalonWorkingTimer } from "./AvalonPresenceControls";
import {
  AvalonComposerAttachmentStrip,
  avalonPreviewKey,
  useAvalonComposerAttachments,
  AvalonAttachButton,
} from "./AvalonComposerAttachments";
import { AvalonRestoreAgent } from "./AvalonAgentRetire";
import { AvalonConfirm } from "./AvalonConfirm";
import { avalonClient } from "./avalonClient";
import { useAtomCommand } from "../state/use-atom-command";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AVALON_OPEN_DIALOG } from "./avalonFocus";
import { avalonHookApp } from "./avalonHookApp";
import { useAvalonFormDiscard } from "./AvalonFormDiscard";
import { AvalonGroupSheet } from "./AvalonGroupSheet";
import { avalonProfileRequestAtom } from "./avalonTeamForm";
import { AvalonLeadSheet, type AvalonLeadAbout } from "./AvalonLeadSheet";
import {
  avalonMentionSharedText,
  avalonSystemLineText,
  type AvalonMentionTarget,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import {
  avalonMentionUnclear,
  type AvalonMentionName,
} from "@t3tools/client-runtime/avalon/avalonMentions";
import { avalonInboxWorkingChats } from "@t3tools/client-runtime/avalon/avalonChatQuiet";
import { avalonAskInPlace } from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  avalonLatestOwnMessage,
  avalonOtherPersonHere,
  avalonSeenByMembers,
} from "@t3tools/client-runtime/avalon/avalonSeenBy";
import { AvalonSeenByLine, AvalonTypingLine } from "./AvalonGroupLive";
import {
  deliverAvalonOutbox,
  avalonLocalPreviews,
  avalonOutbox,
  startAvalonOutbox,
} from "./avalonOutbox";
import {
  AVALON_SCROLL_TO_END_LABEL,
  AVALON_KEEP_READER_PLACE,
  avalonReadsEarlierAtTop,
  type AvalonChatRow,
} from "@t3tools/client-runtime/avalon/avalonChatScreen";
import {
  formatAvalonMessageTime,
  AvalonDayRow,
  AvalonRelayRow,
  AvalonMessageRow,
  AvalonReplyFooter,
  AvalonPendingRow,
  AvalonAskInPlaceCard,
  AvalonSystemRow,
  type AvalonQuoted,
} from "./AvalonMessageRows";
import { AvalonComposerContextStrip } from "./AvalonComposerContextStrip";
import { AvalonWorkTrail } from "./AvalonWorkTrail";
import { useAvalonPresenceNow, useNowMinuteMs } from "./useAvalonClock";
import { AvalonStandInLine } from "./AvalonStandInLine";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AVALON_COMPOSER_ATTRIBUTE, AvalonLoadingLine } from "./AvalonPageLine";
import { AVALON_UNSENT_ATTRIBUTE } from "./AvalonUpdatedLine";
import { avalonDeadEndCopy } from "./avalonTeammateMark";
import { avalonHostKeptTarget, useAvalonHost, useAvalonHostAt } from "./useAvalonHost";
import { useAvalonAgentModels } from "./useAvalonAgentModels";
import { AvalonConnectAi } from "./AvalonFirstAgent";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { clearAvalonDraft, avalonDraftAtom, avalonDraftKey, restoreDraft } from "./avalonDraft";
import { avalonWaiting } from "./avalonWaiting";
import { avalonWaitingWatcher } from "./avalonWaitingWatcher";
import { AvalonSendChoiceMenu } from "./AvalonWaitingRows";
import {
  AVALON_WAITING_DEFAULT,
  type AvalonSendChoice,
} from "@t3tools/client-runtime/avalon/avalonWaiting";
import {
  useAvalonWaiting,
  type AvalonWaitingControls,
} from "@t3tools/client-runtime/avalon/react/avalonWaitingHooks";
import {
  makeAvalonChatSessionHooks,
  type AvalonChatSession,
  type AvalonChatSessionInput,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatSession";
import { makeAvalonChatFeedStateHooks } from "@t3tools/client-runtime/avalon/react/useAvalonChatFeedState";
import { useAvalonChatStops } from "@t3tools/client-runtime/avalon/react/useAvalonChatStops";
import { useAvalonSlowRefresh } from "@t3tools/client-runtime/avalon/react/useAvalonSlowRefresh";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import { AVALON_UNDO_MS } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import { makeAvalonTypingSenderHook } from "@t3tools/client-runtime/avalon/react/avalonGroupLiveHooks";
import { makeAvalonChatReactionHooks } from "@t3tools/client-runtime/avalon/react/useAvalonChatReactions";
import {
  useAvalonChatWorkTrail,
  type AvalonWorkTrailStep,
} from "@t3tools/client-runtime/avalon/react/useAvalonChatWorkTrail";
import {
  avalonRelayReplyTarget,
  avalonReplyTarget,
  makeAvalonComposerHooks,
  type AvalonReplyTarget,
} from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import {
  SpeechTextField,
  TextFieldDictationCover,
  TextFieldSpeechControls,
  type TextFieldSpeech,
} from "../speech/useTextFieldSpeech";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { avalonPickPhotosAtom } from "@t3tools/client-runtime/avalon/avalonDraft";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/avalon/avalonPhotoFit";
import { Skeleton } from "../components/ui/skeleton";
import { ACTION_ICONS } from "./avalonActionIcons";
import { useAvalonPageTitle } from "./avalonPageTitle";

const NO_RETIRED_AGENTS: ReadonlySet<string> = new Set();
const noPinsSupportedAtom = Atom.make(false);
const noPinsAtom = Atom.make<AsyncResult.AsyncResult<AvalonChatPinsResult, unknown>>(
  AsyncResult.initial(),
);
const decodeChatId = Schema.decodeUnknownOption(AvalonChatId);

const { useAvalonChatSession } = makeAvalonChatSessionHooks(avalonHookApp);
const { useAvalonChatFeedState } = makeAvalonChatFeedStateHooks(avalonHookApp, avalonOutbox);
const { useAvalonChatReactions } = makeAvalonChatReactionHooks(avalonHookApp);
const { useAvalonTypingSender } = makeAvalonTypingSenderHook(avalonHookApp);
const { useAvalonComposerState } = makeAvalonComposerHooks(avalonHookApp, avalonOutbox);

// Typing, read marks and a task chat's task change often: the feed reads the chat without them,
// and only the pin, the header's mark and the composer read the task.
const readWebChatFeed: AvalonChatSessionInput["useFeed"] = (feed, chat) => ({
  result: useAtomValue(avalonChatWithoutTask(feed)),
  taskDropped: useAtomValue(avalonChatTaskDropped(chat)),
});

function useWebChatSession(input: Omit<AvalonChatSessionInput, "useFeed">) {
  return useAvalonChatSession({ ...input, useFeed: readWebChatFeed });
}

const AvalonConnectServer = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonConnectServer })),
);
const AvalonConnectServerButton = avalonLazy(() =>
  import("./AvalonConnectServer").then((module) => ({ default: module.AvalonConnectServerButton })),
);

type ChatViewProps = {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly chatId: string;
  /** A message a notification opened the chat on, brought into view once it has loaded. */
  readonly message?: string | undefined;
};

export function AvalonChatView(props: ChatViewProps) {
  return avalonNoticesOnlyChat(props) || avalonComputerNoticeId(props.message) ? (
    <ComputerLink {...props} />
  ) : (
    <Conversation {...props} />
  );
}

function ComputerLink(props: ChatViewProps) {
  const host = useAvalonHost();
  const target = avalonHostKeptTarget(host);
  if (host._tag === "searching" || (host._tag === "host" && host.probe._tag === "pending"))
    return null;
  return target?.environmentId === props.environmentId && target.orgId === props.orgId ? (
    <Navigate to="/avalon" search={{ settings: "host" }} replace />
  ) : (
    <Navigate to="/avalon" replace />
  );
}

function Conversation(props: ChatViewProps) {
  startAvalonOutbox();
  avalonWaitingWatcher.start();
  // The route's host, not the saved one: every Avalon host uses the same org id.
  const host = useAvalonHostAt(props.environmentId);
  const chatId = Option.getOrNull(decodeChatId(props.chatId));
  const viewer = avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const nowMs = useNowMinuteMs();
  const resolve = useMessages();
  const locale = useLocale();
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const session = useWebChatSession({
    host,
    routeEnvironmentId: props.environmentId,
    orgId: props.orgId,
    chatId,
    viewer,
    namesKnown:
      host._tag === "host" && (host.probe._tag === "ready" || host.probe._tag === "noIdentity"),
    nowMs,
    ownerLevel,
    resolve,
    locale,
  });
  const { state, screen, summary, group, environmentId, chatAtom } = session;
  const { lead, contact, isGroup, pairWith, muted, title, avatar } = screen;
  const about: AvalonLeadAbout | null =
    lead !== null ? { kind: "own", lead } : contact !== null ? { kind: "contact", contact } : null;
  const [profileHeld, setProfileHeld] = useState(false);
  // A teammate's row on the Team page leads here with the lead's details already open.
  const profileRequested = useAtomValue(avalonProfileRequestAtom) === chatId && chatId !== null;
  const profileOpen = profileHeld || profileRequested;
  const setProfileOpen = (open: boolean) => {
    setProfileHeld(open);
    if (!open && profileRequested) appAtomRegistry.set(avalonProfileRequestAtom, null);
  };
  const away =
    session.pairProfile === undefined ? null : avalonAwayLine(session.pairProfile, { mine: false });
  const pinsOrgId = session.orgKey;
  const pinsReady = state._tag === "ready" && environmentId !== null && chatId !== null;
  const pinsSupported = useAtomValue(
    pinsReady
      ? avalonClient.chatPinsSupported({ environmentId, input: { orgId: pinsOrgId } })
      : noPinsSupportedAtom,
  );
  // Shares the atom AvalonChatPinsStrip already subscribes to; adds no read.
  const pinsResult = useAtomValue(
    pinsReady && pinsSupported
      ? avalonClient.chatPins({ environmentId, input: { orgId: pinsOrgId, chatId } })
      : noPinsAtom,
  );
  const hasPins = (Option.getOrUndefined(AsyncResult.value(pinsResult))?.pins.length ?? 0) > 0;
  const { tasks, taskHeld } = session;
  const recordRef = group?.chat.recordRef ?? summary?.recordRef;
  const taskZones = useAvalonPinZones(
    { environmentId: props.environmentId, orgId: pinsOrgId },
    viewer.personId,
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <AvalonChatHeader
        chats={{ environmentId: props.environmentId, orgId: props.orgId }}
        title={title}
        avatar={avatar}
        face={session.headerFace ?? undefined}
        taskFace={
          session.isTaskChat ? (
            <AvalonChatTaskFace taskAtom={avalonChatTaskOf(chatAtom)} held={taskHeld} />
          ) : null
        }
        tasks={
          session.paused !== null
            ? tasks === null
              ? resolve(AVALON_PAUSED_CHAT.label)
              : `${resolve(AVALON_PAUSED_CHAT.label)} · ${tasks}`
            : (tasks ?? (pairWith === null ? null : avalonPairLine(away)))
        }
        muted={muted}
        onOpenProfile={
          pairWith !== null && environmentId !== null && summary !== undefined
            ? () => openAvalonProfile({ environmentId, orgId: summary.orgId, personId: pairWith })
            : about === null && group === null
              ? null
              : () => setProfileOpen(true)
        }
      />
      {session.isTaskChat ? (
        <AvalonChatTaskPin
          environmentId={props.environmentId}
          orgId={props.orgId}
          taskAtom={avalonChatTaskOf(chatAtom)}
          held={taskHeld}
          names={taskZones}
          now={new Date(nowMs)}
        />
      ) : recordRef !== undefined ? (
        <AvalonChatRecordPin
          environmentId={props.environmentId}
          orgId={props.orgId}
          recordRef={recordRef}
        />
      ) : null}
      {pinsReady ? (
        <AvalonChatPinsStrip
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
        <AvalonGroupSheet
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
        <AvalonLeadSheet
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
              session.leads?.teamAgentId
              ? null
              : avalonChatPinned(summary, new Set([viewer.personId]))
          }
          activeAgents={screen.activeAgents}
          ownsChat={
            summary !== undefined &&
            avalonOwnsDirectChat(summary.kind, summary.members, viewer.personId)
          }
        />
      )}
      {state._tag === "ready" ? (
        <AvalonChatFeed
          // Paging, folds and follow belong to one chat.
          key={`${state.environmentId}:${props.chatId}`}
          session={session}
          ready={state}
          orgId={props.orgId}
          title={title ?? "Chat"}
          chatId={chatId ?? (props.chatId as AvalonChatId)}
          landOn={props.message ?? null}
          viewer={
            isGroup && session.memberNames !== null
              ? { ...viewer, resolve, memberNames: session.memberNames }
              : { ...viewer, resolve }
          }
          onlyWhenNamed={group?.chat.defaultAnswerer === false && screen.mentionable.length > 0}
        />
      ) : (
        <AvalonChatStateView
          state={state}
          onRetry={session.retry}
          draftKey={
            chatId === null ? null : avalonDraftKey(props.environmentId, props.orgId, chatId)
          }
        />
      )}
    </div>
  );
}

/** Who the chat is with, and their open tasks. What the lead is doing right now reads under the feed. */
function AvalonChatHeader(props: {
  /** Whose list Back opens on a narrow window. */
  readonly chats: { readonly environmentId: EnvironmentId; readonly orgId: string };
  /** Null while a direct chat's agent isn't named yet. */
  readonly title: string | null;
  readonly avatar: AvalonAvatarView | null;
  readonly face: AvalonFace | undefined;
  /** A task's chat shows its task's mark in place of a face. */
  readonly taskFace: ReactNode;
  readonly tasks: string | null;
  readonly muted: boolean;
  /** Opens the lead's profile; null for a chat that has none to show. */
  readonly onOpenProfile: (() => void) | null;
}) {
  const gt = useGT();
  const backLabel = gt`Back to chats`;
  const { isMobile } = useSidebar();
  useAvalonPageTitle(props.title);
  const subtitle = props.tasks;
  const titleId = useId();
  const face =
    props.taskFace !== null ? (
      props.taskFace
    ) : props.avatar === null ? null : (
      <AvalonAvatar avatar={props.avatar} size="header" face={props.face} />
    );
  const title = (
    <WorkspaceBreadcrumbText id={titleId}>
      {props.title ?? <Skeleton className="inline-block h-3.5 w-24 align-middle" />}
    </WorkspaceBreadcrumbText>
  );
  const open = props.onOpenProfile;
  return (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      {!isMobile ? null : (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={backLabel}
          title={backLabel}
          className="[-webkit-app-region:no-drag]"
          render={<Link to="/avalon/$environmentId/$orgId/chats" params={props.chats} />}
        >
          <ArrowLeftIcon />
        </Button>
      )}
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
                className={`${AVALON_TOUCH_HIT} flex min-w-0 items-center gap-3 rounded-md px-1.5 py-1 outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset`}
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
  title: AVALON_HOST_OFFLINE,
  detail: "This chat loads when Avalon Flow reconnects.",
};

function AvalonChatStateView(props: {
  readonly state: Exclude<AvalonChatScreenState, { readonly _tag: "ready" }>;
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
          {m(AVALON_RETRY)}
        </Button>
      </div>
    );
  }
  if (state._tag === "noHost") {
    return (
      <AvalonLazy fallback={<AvalonLoadingLine />}>
        <AvalonConnectServer />
      </AvalonLazy>
    );
  }
  const copy =
    state._tag === "gone"
      ? avalonChatGoneCopy(state.reason)
      : state._tag === "offline"
        ? { ...OFFLINE_COPY, title: m(OFFLINE_COPY.title) }
        : avalonDeadEndCopy(state._tag, m);
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        <EmptyDescription>{copy.detail}</EmptyDescription>
      </EmptyHeader>
      {state._tag === "unpaired" ? (
        <EmptyContent>
          <AvalonLazy fallback={<AvalonLoadingLine />}>
            <AvalonConnectServerButton />
          </AvalonLazy>
        </EmptyContent>
      ) : null}
      {state._tag === "gone" && props.draftKey !== null ? (
        <AvalonGoneDraft draftKey={props.draftKey} />
      ) : null}
    </Empty>
  );
}

/** What was typed in a chat that is gone: shown, so it can be copied out, and let go. */
function AvalonGoneDraft(props: { readonly draftKey: string }) {
  const gt = useGT();
  const text = useAtomValue(avalonDraftAtom(props.draftKey));
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard();
  if (text.trim() === "") return null;
  return (
    <EmptyContent>
      <div className="flex w-full max-w-md flex-col gap-2 text-start">
        <p className="text-xs text-muted-foreground">{gt`What you hadn't sent yet:`}</p>
        <p className="line-clamp-6 rounded-lg border border-border bg-card px-3 py-2 text-sm whitespace-pre-wrap text-foreground">
          {text}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => copyToClipboard(text)}>
            {copied ? gt`Copied` : gt({ context: "button: copy unsent text" })`Copy`}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => clearAvalonDraft(props.draftKey)}>
            {gt({ context: "button: throw away unsent text" })`Discard`}
          </Button>
        </div>
      </div>
    </EmptyContent>
  );
}

const offlineTime = avalonWhenFormat("time");

type ReadyChat = Extract<AvalonChatScreenState, { readonly _tag: "ready" }>;
type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;

function AvalonChatFeed(props: {
  /** The open chat's reads and what it offers (`useAvalonChatSession`). */
  readonly session: AvalonChatSession;
  readonly ready: ReadyChat;
  readonly orgId: string;
  readonly title: string;
  readonly chatId: AvalonChatId;
  readonly landOn: string | null;
  readonly viewer: AvalonFeedViewer;
  /** The group's agents answer only when named. */
  readonly onlyWhenNamed: boolean;
}) {
  const { session, ready } = props;
  const { environmentId, connected } = ready;
  const chat = ready.chat;
  const live = chat.value;
  const { screen } = session;
  const router = useRouter();
  const listRef = useRef<LegendListRef | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const composerHandle = useRef<AvalonComposerHandle | null>(null);
  const openingLine = useRef(false);
  const nowMs = useNowMinuteMs();
  const draftKey = avalonDraftKey(environmentId, props.orgId, props.chatId);
  const previewKey = avalonPreviewKey(draftKey);
  const gt = useGT();
  const lineWords = useMessages();
  const takeBackFailed = () =>
    toastManager.add({
      type: "error",
      title: lineWords(AVALON_SCREEN_COPY.takeBackFailed),
      description: lineWords(AVALON_SCREEN_COPY.takeBackFailedDetail),
    });
  // This person's last send here, from the box, an intro prompt or Retry: the composer's Stop waits on it.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const members = session.group?.members ?? session.summary?.members ?? [];
  const groupMembers = screen.isGroup ? (session.group?.members ?? null) : null;
  const { readOnly, retired, paused, presence } = session;
  // Under the main view the chat is mounted but unseen, so nothing in it is read.
  const covered = useAvalonChatCovered();
  const visible = useAvalonPageVisible();
  const {
    feed,
    paging,
    loading,
    canLoadEarlier,
    loadEarlier,
    showHeld,
    followsEnd,
    unseen,
    followRef,
    transition,
    reading,
    viewerMemberId,
    arrived,
    setArrived,
    opening,
    seekToEnd,
    finishSeekToEnd,
    landMarked: marked,
    outbox,
  } = useAvalonChatFeedState({
    environmentId,
    chatId: props.chatId,
    chat,
    connected,
    viewer: props.viewer,
    members,
    direct: session.direct !== false,
    landOn: props.landOn,
    ownsLead: screen.ownedAgentId !== null,
    agentName: screen.agentName,
    retired: retired !== null,
    readOnly: readOnly !== null,
    waiting: session.inboxSlice.waiting,
    unread: session.unread,
    markRead: session.markRead,
    covered,
    visible,
    canMarkRead: () => document.visibilityState === "visible",
    nowMs,
    formatTime: formatAvalonMessageTime,
  });
  const { streamed, widgets, rows, display, landIndex, openRow, showIntro, hiddenEarlier } = feed;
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
  const replyRetry = useAvalonReplyRetry(
    avalonClient.retryReply,
    appAtomRegistry,
    environmentId,
    lineWords,
  );
  const reactions = useAvalonChatReactions({
    environmentId,
    members,
    viewer: props.viewer,
    reactions: streamed.reactions,
    resolve: lineWords,
  });
  const waitingKey =
    props.viewer.personId === null
      ? null
      : { environmentId, personId: props.viewer.personId, chatId: props.chatId };
  const waiting = useAvalonWaiting(avalonWaiting, avalonWaitingWatcher, {
    key: waitingKey,
    chat: session.waitingChat,
    live: connected && chat.live,
    presence,
    messages: live.messages,
  });
  const stops = useAvalonChatStops({
    stopLead: session.stopLead,
    stopAll: session.stopAll,
    direct: session.direct !== false,
    holdWaiting: waiting.stopped,
  });
  const groupLive = {
    peers: session.quiet.peers,
    members: avalonSeenByMembers(groupMembers, session.handles),
    viewerMemberId,
  };
  const ownLatest =
    groupMembers === null ? null : avalonLatestOwnMessage(live.messages, props.viewer.personId);

  // What works for this chat besides the lines under the feed: hand-offs and task workers too.
  const workingAtom = avalonClient.chatWorking({ environmentId, input: { chatId: props.chatId } });
  const workingRead = useAtomValue(workingAtom);
  const workingChats = useAtomValue(avalonInboxWorkingChats(session.inboxAtom));
  const rereadKey = avalonWorkingRereadKey({ presence, workingChats });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's hand-offs again when a turn here or another chat's work starts or ends; the host pushes those, never a timer
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the atom is keyed by this chat; the key is what moves.
    appAtomRegistry.refresh(workingAtom);
  }, [rereadKey]);
  const trailNow = useAvalonPresenceNow(presence.some(avalonPresenceNeedsClock));
  const working = {
    presence,
    widgets: live.widgets,
    messages: live.messages,
    handoffs: Option.getOrNull(AsyncResult.value(workingRead))?.handoffs ?? [],
    workingChats,
    agentNames: props.viewer.agentNames,
    now: trailNow,
  };
  const trail = useAvalonChatWorkTrail({
    ...working,
    mayStop: session.mayStop,
    stops: stops.stops,
  });
  const opens = new Map(avalonChatWorkingItems(working).map((item) => [item.key, item.open]));

  // Bumped by whatever takes the reader elsewhere: an opening scroll settles some frames later.
  const landScroll = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an opening scroll that settles after the feed is gone moves nothing
  useEffect(() => () => void (landScroll.current += 1), []);

  const rail = useAvalonChatRail(environmentId, rows, listRef, () => {
    landScroll.current += 1;
    transition({ type: "navigated", seq: reading.current.latestSeq });
  });

  const openKind = openRow?.kind ?? null;
  const openKey = openRow?.key ?? null;
  const openIndex = openRow?.index ?? -1;
  const openViewPosition = openRow?.viewPosition ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list, outside React, to the requested message or the "New" line on open
  useEffect(() => {
    if (openKind === null || openKey === null || openIndex < 0) return;
    if (openKind === "new-line" ? arrived !== null : arrived === openKey) return;
    // Leave the scroll position alone when the reader already moved away before the backlog arrived.
    if (openKind === "new-line" && !followsEnd && !openingLine.current) {
      setArrived(openKey);
      return;
    }
    // Let go of the end first, so the list's pin to its end can't take the reader back down.
    if (followsEnd) {
      if (openKind === "new-line") openingLine.current = true;
      return transition({ type: "land", seq: reading.current.latestSeq });
    }
    openingLine.current = false;
    setArrived(openKey);
    const list = listRef.current;
    if (list === null) return;
    const token = (landScroll.current += 1);
    void list
      .scrollToIndex({ index: openIndex, animated: false, viewPosition: openViewPosition })
      .then(() => {
        const { away, holding } = followRef.current;
        if (token !== landScroll.current || away || holding) return;
        const scrollNode = list.getScrollableNode();
        const atEnd =
          scrollNode instanceof HTMLElement && scrollNode.clientHeight > 0
            ? scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight <= 2
            : list.getState().isAtEnd;
        if (!atEnd) {
          transition({ type: "end-check", isAtEnd: false });
          return;
        }
        transition({ type: "jump-to-end" });
      });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- transition and setArrived read only refs and stable setters.
  }, [openKind, openKey, openIndex, openViewPosition, followsEnd, listRef, arrived]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- when paging back for a target ends with no row to land on, scroll to the end instead of stranding mid-history
  useEffect(() => {
    if (!seekToEnd) return;
    const list = listRef.current;
    if (list === null) {
      finishSeekToEnd();
      return;
    }
    const token = (landScroll.current += 1);
    void list.scrollToEnd({ animated: false }).then(() => {
      finishSeekToEnd();
      const { holding } = followRef.current;
      if (token !== landScroll.current || holding) return;
      const scrollNode = list.getScrollableNode();
      const atEnd =
        scrollNode instanceof HTMLElement && scrollNode.clientHeight > 0
          ? scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight <= 2
          : list.getState().isAtEnd;
      if (atEnd) transition({ type: "jump-to-end" });
      else transition({ type: "end-check", isAtEnd: false });
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- finishSeekToEnd and transition read only refs and stable setters.
  }, [seekToEnd]);

  const checkEnd = () => {
    const isAtEnd = listRef.current?.getState().isAtEnd ?? true;
    // The list skips its own re-pin while its opening scroll runs, so a message landing then
    // would leave it short of the end; following, we pin it ourselves.
    if (!reading.current.opening && avalonRepinsEnd(followRef.current, isAtEnd))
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
      if (releases) {
        landScroll.current += 1;
        transition({ type: "navigated", seq: reading.current.latestSeq });
      }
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
    landScroll.current += 1;
    transition({ type: "jump-to-end" });
    transition({ type: "seen", seq: feed.latestSeq });
    void listRef.current?.scrollToEnd({ animated: !prefersReducedMotion });
  };
  // Every message a row draws, for a reply's quote and a jump to the message it answers.
  const messageRows = new Map<string, MessageRow>();
  const relayTargets = new Map<string, AvalonReplyTarget>();
  for (const row of rows) {
    if (row.type === "message") messageRows.set(row.message.messageId, row);
    else if (row.type === "relay")
      relayTargets.set(row.message.messageId, avalonRelayReplyTarget(row));
    else if (row.type === "cards")
      for (const one of [row.first, ...row.cards]) messageRows.set(one.message.messageId, one);
  }
  const jumpToMessage = (messageId: string) => {
    landScroll.current += 1;
    const index = rows.findIndex(
      (row) =>
        ((row.type === "message" || row.type === "relay" || row.type === "system") &&
          row.message.messageId === messageId) ||
        (row.type === "cards" &&
          [row.first, ...row.cards].some((one) => one.message.messageId === messageId)),
    );
    if (index < 0) return;
    transition({ type: "navigated", seq: reading.current.latestSeq });
    void listRef.current?.scrollToIndex({
      index,
      animated: !prefersReducedMotion,
      viewPosition: 0.3,
    });
  };
  const authorOf = (row: MessageRow) => (row.own ? gt`You` : row.authorLabel);
  const quoteOf = (messageId: AvalonMessageId | null | undefined): AvalonQuoted | null => {
    if (messageId == null) return null;
    const row = messageRows.get(messageId);
    const target =
      row === undefined
        ? relayTargets.get(messageId)
        : avalonReplyTarget(row.message, authorOf(row));
    if (target === undefined)
      return { author: null, line: gt`Replying to an earlier message`, onOpen: null };
    return {
      author: target.author,
      line: target.line,
      onOpen: () => jumpToMessage(messageId),
    };
  };
  const openStep = (step: AvalonWorkTrailStep) => {
    const open = opens.get(step.key) ?? null;
    if (open === null || open.kind === "end") return null;
    if (open.kind === "message") return () => jumpToMessage(open.messageId);
    return () =>
      void router.navigate({
        to: "/avalon/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId: props.orgId, chatId: open.chatId },
      });
  };

  const sendMessage = async (message: AvalonComposerMessage) => {
    const { attachments = [], images = [], refs = [], replyTo = null } = message;
    const queued = await avalonOutbox.enqueue({
      environmentId,
      chatId: props.chatId,
      body: message.body,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(refs.length > 0 ? { refs } : {}),
      ...(replyTo === null ? {} : { replyTo }),
    });
    if (queued._tag !== "queued") return false;
    setSentAt(avalonNowMs());
    avalonLocalPreviews.remember(
      queued.entry.clientMessageId,
      images.map((image) => URL.createObjectURL(image)),
    );
    jumpToEnd();
    void deliverAvalonOutbox();
    return true;
  };

  const canReply = feed.composer === "open";
  const canEditMessage = useAtomValue(avalonClient.editMessage.permissionAtom(environmentId));
  const canDeleteMessage = useAtomValue(avalonClient.deleteMessage.permissionAtom(environmentId));
  const runEditMessage = useAtomCommand(avalonClient.editMessage, { reportFailure: false });
  const runDeleteMessage = useAtomCommand(avalonClient.deleteMessage, { reportFailure: false });
  const [editingMessageId, setEditingMessageId] = useState<AvalonMessageId | null>(null);
  const [editDrafts, setEditDrafts] = useState<
    Readonly<Record<string, { readonly text: string; readonly posted: string }>>
  >({});
  const [savingEdit, setSavingEdit] = useState<AvalonMessageId | null>(null);
  const [deletingMessage, setDeletingMessage] = useState<AvalonMessage | null>(null);

  const clearEditDraft = (messageId: AvalonMessageId) => {
    setEditDrafts((current) => {
      if (!(messageId in current)) return current;
      const next = { ...current };
      delete next[messageId];
      return next;
    });
  };
  // A side panel or Settings opens over the chat, which stays with its edit.
  const editDiscard = useAvalonFormDiscard(
    Object.entries(editDrafts).some(
      ([id, { text, posted }]) => id !== savingEdit && text.trim() !== posted.trim(),
    ),
    () => {
      setEditDrafts({});
      setEditingMessageId(null);
    },
    { staysOnPage: true },
  );

  const saveMessageEdit = (messageId: AvalonMessageId, body: string) => {
    setSavingEdit(messageId);
    void runEditMessage({ environmentId, input: { chatId: props.chatId, messageId, body } }).then(
      (result) => {
        setSavingEdit(null);
        if (AsyncResult.isFailure(result)) {
          toastManager.add({
            type: "error",
            title: avalonFailureText(
              squashAtomCommandFailure(result),
              AVALON_CHAT_COPY.editMessageFailed,
              undefined,
              lineWords,
            ),
          });
          return;
        }
        clearEditDraft(messageId);
        setEditingMessageId((current) => (current === messageId ? null : current));
      },
    );
  };

  const confirmDeleteMessage = () => {
    const target = deletingMessage;
    if (target === null) return;
    setDeletingMessage(null);
    void runDeleteMessage({
      environmentId,
      input: { chatId: props.chatId, messageId: target.messageId },
    }).then((result) => {
      if (AsyncResult.isFailure(result)) {
        toastManager.add({
          type: "error",
          title: avalonFailureText(
            squashAtomCommandFailure(result),
            AVALON_CHAT_COPY.deleteMessageFailed,
            undefined,
            lineWords,
          ),
        });
        return;
      }
      clearEditDraft(target.messageId);
      setEditingMessageId((current) => (current === target.messageId ? null : current));
    });
  };

  const renderMessage = (
    item: Extract<AvalonFeedRow, { readonly type: "message" }>,
    group?: Extract<AvalonChatRow, { readonly type: "cards" }>,
  ) => {
    const { message } = item;
    const shown = display.get(item.key);
    const widget = message.widgetId === null ? undefined : widgets.get(message.widgetId);
    const reacting = reactions.forMessage(message, widget);
    const ownModifiable =
      canReply && connected && avalonCanModifyOwnMessage(message, props.viewer.personId);
    return (
      <AvalonMessageRow
        row={item}
        head={shown?.head ?? null}
        direct={session.direct}
        widget={widget}
        papers={feed.papers.get(message.widgetId ?? "")}
        environmentId={environmentId}
        viewerPersonId={props.viewer.personId}
        heldFor={avalonHeldCardAgent(message.author, props.viewer, retired?.name ?? null)}
        readOnly={readOnly !== null}
        orgId={props.orgId}
        reactions={reacting.chips}
        onReact={reacting.onReact}
        replyQuote={quoteOf(message.replyTo)}
        onReply={
          canReply && message.status === "posted" && message.author._tag !== "system"
            ? () => composerHandle.current?.reply(avalonReplyTarget(message, authorOf(item)))
            : null
        }
        onEdit={
          ownModifiable && canEditMessage ? () => setEditingMessageId(message.messageId) : null
        }
        onDelete={ownModifiable && canDeleteMessage ? () => setDeletingMessage(message) : null}
        editing={
          editingMessageId === message.messageId
            ? {
                draft: editDrafts[message.messageId]?.text ?? message.body,
                onDraftChange: (next) =>
                  setEditDrafts((current) => ({
                    ...current,
                    [message.messageId]: {
                      text: next,
                      posted: current[message.messageId]?.posted ?? message.body,
                    },
                  })),
                saving: savingEdit !== null,
                onSave: (body) => saveMessageEdit(message.messageId, body),
                onCancel: () => {
                  const held = editDrafts[message.messageId];
                  // Another message's unfinished edit stays.
                  const drop = () => {
                    clearEditDraft(message.messageId);
                    setEditingMessageId(null);
                  };
                  if (held !== undefined && held.text.trim() !== held.posted.trim())
                    editDiscard.askAbout(drop);
                  else drop();
                },
              }
            : null
        }
        previewKey={previewKey}
        connected={connected}
        mentionNames={session.mentionNames}
        seenBy={
          ownLatest?.messageId === message.messageId && connected ? (
            <AvalonSeenByLine live={groupLive} seq={ownLatest.seq} />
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
                cards: group.cards.map((card) =>
                  card.message.widgetId === null ? undefined : widgets.get(card.message.widgetId),
                ),
                papers: feed.papers,
              },
            })}
      />
    );
  };

  // A page opened from inside a row comes back to it (`avalonLeftChat.ts`).
  const inRow = (messageId: string, row: ReactNode) => (
    <div className="contents" data-avalon-message={messageId}>
      {row}
    </div>
  );
  const renderItem = ({ item }: { readonly item: AvalonChatRow }) => {
    switch (item.type) {
      case "message":
        return inRow(item.message.messageId, renderMessage(item));
      case "footer":
        return (
          <AvalonReplyFooter
            standalone
            message={item.message}
            environmentId={environmentId}
            orgId={props.orgId}
            connected={connected}
          />
        );
      case "cards":
        return inRow(item.first.message.messageId, renderMessage(item.first, item));
      case "system": {
        const { retry } = item;
        const inPlace = avalonAskInPlace(item.message, { personId: props.viewer.personId });
        return (
          <>
            <AvalonSystemRow
              body={avalonSystemLineText(item, lineWords)}
              retryDisabled={!connected || replyRetry.busy}
              onRetry={
                retry === null || !replyRetry.allowed || readOnly !== null || retired !== null
                  ? null
                  : () => {
                      void replyRetry.run(retry).then((failure) => {
                        if (failure !== null) toastManager.add({ type: "error", title: failure });
                      });
                    }
              }
              names={{ environmentId, orgId: props.orgId, links: item.message.links }}
            />
            {inPlace.kind === "card" ? (
              <div className="mx-auto w-full max-w-4xl px-4 pb-1">
                <div className="min-w-0 w-full">
                  <AvalonAskInPlaceCard
                    askId={inPlace.askId}
                    ended={item.message.askRef?.ended?.ending ?? null}
                    environmentId={environmentId}
                    orgId={props.orgId}
                    viewerPersonId={props.viewer.personId}
                    chatId={item.message.chatId}
                    direct={session.direct}
                  />
                </div>
              </div>
            ) : null}
          </>
        );
      }
      case "relay":
        return (
          <AvalonRelayRow
            row={item}
            environmentId={environmentId}
            orgId={props.orgId}
            previewKey={previewKey}
            direct={session.direct}
            onReply={
              canReply && item.message.status === "posted"
                ? () => composerHandle.current?.reply(avalonRelayReplyTarget(item))
                : null
            }
          />
        );
      case "pending":
        return (
          <AvalonPendingRow
            entry={item.entry}
            connected={connected}
            environmentId={environmentId}
            orgId={props.orgId}
            previewKey={previewKey}
            continues={item.continues}
            replyQuote={quoteOf(item.entry.replyTo)}
            onEdit={() =>
              void avalonOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) return void takeBackFailed();
                avalonLocalPreviews.forget(item.entry.clientMessageId);
                restoreDraft(draftKey, body);
                composerRef.current?.focus();
              })
            }
            onDiscard={(canUndo) =>
              void avalonOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) return void takeBackFailed();
                avalonLocalPreviews.forget(item.entry.clientMessageId);
                if (!canUndo) return;
                const toast = toastManager.add({
                  title: lineWords(msg("Message deleted")),
                  timeout: AVALON_UNDO_MS,
                  actionProps: {
                    children: lineWords(AVALON_FILES.undo),
                    onClick: () => {
                      toastManager.close(toast);
                      restoreDraft(draftKey, body);
                    },
                  },
                });
              })
            }
          />
        );
      case "day":
        return <AvalonDayRow label={item.label} />;
    }
  };

  const slow = useAvalonSlowRefresh(connected && !chat.live);
  const notice =
    avalonStaleNotice(
      { connected, offline: ready.offline, live: chat.live, savedAt: chat.savedAt, slow },
      "idle",
      (date) => offlineTime.format(date),
    )?.message ?? null;

  const intro =
    showIntro && screen.agentName !== null ? (
      <AvalonIntro
        environmentId={environmentId}
        orgId={session.orgKey}
        agentName={screen.agentName}
        onSend={(text) => void sendMessage({ body: text })}
        onStart={(text) => {
          appAtomRegistry.set(avalonDraftAtom(draftKey), text);
          composerRef.current?.focus();
        }}
      />
    ) : null;

  const header = (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-3 px-4 pb-3 pt-3">
      {ready.error === null ? null : (
        <div className="flex flex-col items-start gap-2">
          <Alert variant="error">
            <AlertDescription>{ready.error}</AlertDescription>
          </Alert>
          <Button size="sm" variant="outline" onClick={session.retry}>
            {lineWords(AVALON_RETRY)}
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
            ? AVALON_CHAT_COPY.loadingEarlier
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

  const emptyWords =
    retired === null
      ? avalonEmptyChat({
          direct: session.direct !== false,
          agentName: screen.agentName,
          about: screen.about ?? null,
        })
      : avalonRetiredEmptyChat(retired.name);
  const empty = feed.empty
    ? (intro ?? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>{emptyWords.title}</EmptyTitle>
            {emptyWords.detail === null ? null : (
              <EmptyDescription>{emptyWords.detail}</EmptyDescription>
            )}
          </EmptyHeader>
        </Empty>
      ))
    : null;

  const { onStop, onStopAll } = stops;
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {heard.line}
      </p>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <LegendList<AvalonChatRow>
          ref={listRef}
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => (row.type === "message" ? (row.own ? "own" : "other") : row.type)}
          renderItem={({ item, index }: { readonly item: AvalonChatRow; readonly index: number }) =>
            marked && index === landIndex ? (
              <div className="rounded-lg bg-primary/10">{renderItem({ item })}</div>
            ) : (
              renderItem({ item })
            )
          }
          // These reach rows only through renderItem, which the list doesn't watch.
          extraData={[
            marked,
            streamed.widgets,
            streamed.reactions,
            reactions.canReact,
            display,
            canReply,
          ]}
          estimatedItemSize={72}
          recycleItems={false}
          alignItemsAtEnd
          initialScrollAtEnd={!opening}
          maintainScrollAtEnd={
            followsEnd && !opening
              ? { animated: false, on: { dataChange: true, itemLayout: true, layout: true } }
              : false
          }
          maintainVisibleContentPosition={followsEnd ? false : AVALON_KEEP_READER_PLACE}
          onStartReached={() => {
            const at = { following: followRef.current.following, hiddenEarlier };
            if (avalonReadsEarlierAtTop({ ...at, pageFailed: paging.error !== null }))
              loadEarlier();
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
              {groupMembers === null || !connected ? null : <AvalonTypingLine live={groupLive} />}
              <AvalonPresenceLines
                environmentId={environmentId}
                presence={
                  // The paused line over the composer already says why the message waits.
                  paused === null ? presence : presence.filter((line) => line.state !== "paused")
                }
                held={session.held}
                direct={session.direct !== false}
                messages={live.messages}
                showName={session.direct === false}
                stops={stops.stops}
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
              aria-label={AVALON_CHAT_COPY.unseen(unseen)}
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
              aria-label={AVALON_SCROLL_TO_END_LABEL}
              onPointerDown={(event) => event.preventDefault()}
              onClick={jumpToEnd}
            >
              <ArrowDownIcon />
            </Button>
          </div>
        ) : null}
        {notice === null ? (
          <AvalonStandInLine
            environmentId={environmentId}
            className="pb-2 text-center text-xs text-muted-foreground"
          />
        ) : (
          <p role="status" className="pb-2 text-center text-xs text-muted-foreground">
            {notice}
          </p>
        )}
        {feed.landMissing ? (
          <p role="status" className="pb-2 text-center text-xs text-muted-foreground">
            {lineWords(AVALON_CHAT_COPY.landMissing)}
          </p>
        ) : null}
        {session.groupNotice === null ? null : (
          <p role="status" className="pb-2 text-center text-xs text-muted-foreground">
            {session.groupNotice}
          </p>
        )}
        {feed.composer === "retired" && retired !== null ? (
          <div role="status" className="flex flex-col items-center gap-2 py-3">
            <p className="text-center text-sm text-muted-foreground">
              {avalonRetiredChatLine(retired.name, retired.restorable !== null)}
            </p>
            {retired.restorable === null ? null : <AvalonRestoreAgent agent={retired.restorable} />}
          </div>
        ) : feed.composer === "read-only" ? (
          <p role="status" className="py-3 text-center text-sm text-muted-foreground">
            {readOnly}
          </p>
        ) : (
          <>
            {paused === null ? null : (
              <AvalonPausedLine environmentId={environmentId} {...paused} />
            )}
            {connected && chat.live && trail.saysMore ? (
              <ComposerSurface.Shell className="mb-2">
                <AvalonWorkTrail
                  environmentId={environmentId}
                  trail={trail}
                  presence={presence}
                  onStop={onStop}
                  openStep={openStep}
                />
              </ComposerSurface.Shell>
            ) : null}
            <AvalonComposer
              handle={composerHandle}
              waiting={waiting}
              onMove={
                waitingKey === null
                  ? null
                  : (id, to) => void avalonWaitingWatcher.move(waitingKey, id, to)
              }
              draftKey={draftKey}
              environmentId={environmentId}
              pendingRefKey={avalonPendingRefKey(environmentId, props.chatId)}
              recipient={props.title}
              textareaRef={composerRef}
              startsTyping={!covered && props.landOn === null}
              onSend={sendMessage}
              mentionable={session.mentionable}
              mentionNames={session.mentionNames}
              viewerMemberId={viewerMemberId}
              onlyWhenNamed={props.onlyWhenNamed}
              typing={{
                environmentId,
                chatId: props.chatId,
                enabled: connected && avalonOtherPersonHere(groupMembers, props.viewer.personId),
              }}
              sentAt={sentAt}
              stop={
                // Offline a Stop can't reach the host, and the working state may be stale.
                onStop === null || !connected
                  ? null
                  : {
                      presence,
                      mayStop: session.mayStop,
                      stops: stops.composerStops,
                      agentNames: props.viewer.agentNames,
                      onStop,
                      onStopAll,
                      ask: session.direct === false,
                      refused: stops.stopRefused,
                      refusedByRule: session.stopsRefused,
                      forgetRefused: stops.forgetRefused,
                    }
              }
            />
          </>
        )}
      </div>
      <ExpandedImageDialogHost threadKey={previewKey} />
      <AvalonConfirm
        ask={
          deletingMessage === null
            ? null
            : {
                title: lineWords(AVALON_CHAT_COPY.deleteMessageTitle),
                detail: lineWords(AVALON_CHAT_COPY.deleteMessageDetail),
                action: gt`Delete`,
                destructive: true,
              }
        }
        onConfirm={confirmDeleteMessage}
        onClose={() => setDeletingMessage(null)}
      />
      {editDiscard.ask}
    </div>
  );
}

/**
 * What each working agent is doing, with its pebble, one line each under the feed. The row keeps
 * its height when empty, so a reply landing never shifts the feed. Static text: it changes on
 * 15 s ticks. Stop is the composer's; the line only says how a Stop is going.
 */
function AvalonPresenceLines(props: {
  readonly environmentId: EnvironmentId;
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly held: AvalonLabelHoldSnapshot;
  readonly direct: boolean;
  /** The chat's messages: a finished line hops only once its reply has landed. */
  readonly messages: ReadonlyArray<AvalonMessage>;
  readonly showName: boolean;
  readonly stops: ReadonlyMap<string, AvalonStopState>;
  readonly agentNames: ReadonlyMap<string, string>;
}) {
  const now = useAvalonPresenceNow(props.presence.some(avalonPresenceNeedsClock));
  const done = useAvalonDoneFaces(props.presence, props.messages);
  const rows = avalonWorkingLines(props.presence, now, noStop, props.held);
  const finished = done.filter((agentId) => !rows.some((row) => row.presence.agentId === agentId));
  const live = avalonLiveFaces({
    direct: props.direct,
    lines: [...rows.map((row) => row.presence.agentId), ...finished],
  }).lines;
  const slots = useAvalonLineSlots([...rows.map((row) => row.presence.agentId), ...finished]);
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
            <AvalonAvatar
              avatar={avalonAgentAvatar(agentId)}
              size="sm"
              face={{ state: "done", live: live.has(agentId) }}
            />
          </div>
        ) : (
          <AvalonPresenceLine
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

function AvalonPresenceLine(props: {
  readonly environmentId: EnvironmentId;
  readonly row: AvalonWorkingLine;
  readonly live: boolean;
  readonly name: string | null;
  readonly showName: boolean;
  readonly stop: AvalonStopState;
}) {
  const gt = useGT();
  const { presence, line } = props.row;
  const timerStart = avalonPresenceTimerStart(presence);
  const { stop } = props;
  const showName = props.showName && props.name !== null;
  return (
    <div className="mx-auto flex h-9 w-full max-w-4xl items-center gap-2 px-5 text-muted-foreground text-xs">
      <div className="shrink-0">
        <AvalonAvatar
          avatar={avalonAgentAvatar(presence.agentId)}
          size="sm"
          face={{ state: avalonAgentFaceState(props.row, false), live: props.live }}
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
          <AvalonWorkingTimer createdAt={timerStart} environmentId={props.environmentId} />
        </span>
      )}
      {stop === "idle" ? null : (
        <span role={stop === "failed" ? "alert" : "status"} className="shrink-0">
          {stop === "failed"
            ? "Couldn't stop"
            : stop === "finished"
              ? gt`Nothing was running`
              : AVALON_WORKING_COPY.stopping}
        </span>
      )}
    </div>
  );
}

/** First run in the owner's chat with their lead: a few asks to start with, once it can answer. */
function AvalonIntro(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly agentName: string;
  readonly onSend: (text: string) => void;
  readonly onStart: (text: string) => void;
}) {
  const { checking, offered } = useAvalonAgentModels(props.environmentId);
  const canSignIn = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  if (canSignIn && !checking && offered.length === 0) return <AvalonConnectAi {...props} />;
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>{AVALON_CHAT_COPY.sayHello(props.agentName)}</EmptyTitle>
      </EmptyHeader>
      <div className="flex flex-wrap justify-center gap-2">
        {AVALON_INTRO_PROMPTS.map((prompt) => (
          <Button
            key={prompt.text}
            size="sm"
            variant="outline"
            title={prompt.send ? avalonIntroSendsTo(props.agentName) : AVALON_INTRO_START_HINT}
            onClick={() => (prompt.send ? props.onSend : props.onStart)(prompt.text)}
          >
            {prompt.label}
          </Button>
        ))}
      </div>
    </Empty>
  );
}

const noop = () => {};

/** What a send carries from the box, the intro or Retry to the outbox. */
interface AvalonComposerMessage {
  readonly body: string;
  readonly attachments?: ReadonlyArray<AvalonAttachment>;
  readonly images?: ReadonlyArray<Blob>;
  readonly refs?: ReadonlyArray<AvalonMessageRef>;
  readonly replyTo?: AvalonMessageId | null;
}

/** A mouse or trackpad is in use, and nobody is typing elsewhere or in a dialog. A phone's keyboard stays down. */
const cursorIsFree = () => {
  const held = document.activeElement;
  return (
    window.matchMedia("(pointer: fine)").matches &&
    !(held instanceof HTMLElement && held.matches("input, textarea, select, [contenteditable]")) &&
    document.querySelector(AVALON_OPEN_DIALOG) === null
  );
};

/** How the feed writes into the composer. */
interface AvalonComposerHandle {
  /** Puts a message in the reply line over the box, and the caret in the box. */
  readonly reply: (target: AvalonReplyTarget) => void;
}

/**
 * The chat's text box. A send goes to the outbox, which shows it at once and delivers it when the
 * host is reachable. Enter sends; Shift+Enter adds a line. While an agent works, Stop sits beside
 * Send whatever is typed; the reply, a doc section and the queue sit in one bar over the box.
 */
function AvalonComposer(props: {
  readonly handle: RefObject<AvalonComposerHandle | null>;
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly recipient: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** The chat was opened to write in, not on one of its messages: the box takes the cursor. */
  readonly startsTyping: boolean;
  /** False when the outbox didn't keep it, and the words go back in the box. */
  readonly onSend: (message: AvalonComposerMessage) => Promise<boolean>;
  /** Where a doc section pointed at for this chat waits until it is sent. */
  readonly pendingRefKey: string;
  /** Who the message can name, offered on `@`; a named agent answers it. */
  readonly mentionable: ReadonlyArray<AvalonMentionTarget>;
  /** Every name the host reads `@` against here, the viewer's own too. */
  readonly mentionNames: ReadonlyArray<AvalonMentionName>;
  readonly viewerMemberId: string | null;
  /** The group's agents answer only when named, which the empty box says. */
  readonly onlyWhenNamed: boolean;
  readonly typing: Parameters<typeof useAvalonTypingSender>[0];
  /** When this person last sent in this chat, from any send path; null before any. */
  readonly sentAt: number | null;
  /** What Stop can end; null where this person can stop nothing here. */
  readonly stop: AvalonComposerStopProps | null;
  /** This chat's waiting messages: a message can queue behind the agent's reply. */
  readonly waiting: AvalonWaitingControls;
  /** Moves a queued message; null where the order can't change here. */
  readonly onMove: ((id: string, to: number) => void) | null;
}) {
  const { draftKey, environmentId, recipient, textareaRef } = props;
  const typing = useAvalonTypingSender(props.typing);
  const m = useMessages();
  const gt = useGT();
  const canOperateSpeech = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const waitShortcut = { context: { composerFocus: true, turnRunning: true } };
  const atom = avalonDraftAtom(draftKey);
  const text = useAtomValue(atom);
  const files = useAvalonComposerAttachments({
    environmentId,
    draftKey,
    photoMaxEdge: AVALON_CHAT_PHOTO_MAX_EDGE,
  });
  const composer = useAvalonComposerState({
    environmentId,
    draft: {
      text,
      read: () => appAtomRegistry.get(atom),
      write: (next) => appAtomRegistry.set(atom, next),
    },
    pendingRefKey: props.pendingRefKey,
    mentionable: props.mentionable,
    files: { count: files.count, blockReason: files.blockReason, refusal: files.refusal },
    waiting: props.waiting,
    stop: props.stop,
    sentAt: props.sentAt,
    onSend: async ({ body, refs, replyTo }) => {
      // A failed upload loses nothing: the words come back to the box.
      const settled = await files.settle();
      if (settled._tag === "blocked") return false;
      typing.stopped();
      if (body.length === 0 && settled.attachments.length === 0) return false;
      const kept = await props.onSend({
        body,
        attachments: settled.attachments,
        images: settled.images,
        refs,
        replyTo,
      });
      if (kept) files.clear(settled.taken);
      return kept;
    },
  });
  useImperativeHandle(props.handle, () => ({
    reply: (target) => {
      composer.setReplyTo(target);
      textareaRef.current?.focus();
    },
  }));
  const pending = composer.context.pendingRef;
  const [startsTyping] = useState(props.startsTyping);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- once, as the chat opens: only the page as drawn says whether the cursor is free
  useEffect(() => {
    if (startsTyping && cursorIsFree()) textareaRef.current?.focus();
  }, [startsTyping, textareaRef]);
  const pickPhotos = useAtomValue(avalonPickPhotosAtom(draftKey));
  const pickedOnArrival = () => appAtomRegistry.set(avalonPickPhotosAtom(draftKey), false);
  const [dragOver, setDragOver] = useState(false);
  const { hasContent, canSend, sending, stop } = composer;
  // A group's Stop dialog: the runs it opened on, and whether it has stopped any yet.
  const [asking, setAsking] = useState<{
    readonly wakeupIds: ReadonlyArray<string>;
    readonly sent: boolean;
  } | null>(null);
  const now = useAvalonSendHoldNow(props.sentAt);
  const stopView =
    props.stop === null || asking === null
      ? ({ kind: "none" } as const)
      : avalonStopDialogView({
          presence: props.stop.presence,
          asked: asking.wakeupIds,
          stops: props.stop.stops,
          now,
        });
  const stopRefusal =
    props.stop === null
      ? null
      : props.stop.refused || (asking !== null && props.stop.refusedByRule)
        ? avalonStopDialogCopy(m).cannotStopHere
        : null;

  const send = async (choice?: AvalonSendChoice) => {
    const result = await composer.send(choice);
    // A clicked Send went disabled while it sent, which drops focus: the next message starts here.
    if (result !== "refused") textareaRef.current?.focus();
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

  const mention = composer.mention.query;
  const activeMention = composer.mention.active;
  const unclear =
    mention === null
      ? avalonMentionUnclear(text, props.mentionNames, props.viewerMemberId, m)
      : null;
  const mentionListId = useId();
  const pickMention = (target: AvalonMentionTarget) => {
    // Written before the caret moves: a letter typed in between would land in the wrong place.
    const cursor = flushSync(() => composer.mention.pick(target));
    if (cursor === null) return;
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(cursor, cursor);
  };
  const stopNow = (targets: NonNullable<typeof stop>) => {
    const wakeupIds = targets.targets.map((target) => target.wakeupId);
    if (props.stop === null) return;
    if (props.stop.ask && targets.several) setAsking({ wakeupIds, sent: false });
    else if (wakeupIds.length > 1 && props.stop.onStopAll !== null) props.stop.onStopAll(wakeupIds);
    else for (const wakeupId of wakeupIds) props.stop.onStop(wakeupId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>, speech?: TextFieldSpeech) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && speech && speech.state.phase !== "idle") {
      event.preventDefault();
      speech.cancel();
      return;
    }
    if (mention !== null) {
      if (event.key === "Escape") {
        event.preventDefault();
        composer.mention.dismiss();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const by = event.key === "ArrowDown" ? 1 : -1;
        const count = mention.matches.length;
        composer.mention.move(by);
        // A long list scrolls in its own box; the chosen name stays in sight.
        document
          .getElementById(`${mentionListId}-${(activeMention + by + count) % count}`)
          ?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        pickMention(mention.matches[activeMention]!);
        return;
      }
    }
    if (event.key === "Escape" && composer.replyTo !== null) {
      event.preventDefault();
      composer.clearReplyTo();
      return;
    }
    if (
      composer.canQueue &&
      resolveShortcutCommand(event, keybindings, waitShortcut) === "composer.sendAlternate"
    ) {
      event.preventDefault();
      if (canSend && !speech?.freezesEditor)
        void send(AVALON_WAITING_DEFAULT === "now" ? "wait" : "now");
      return;
    }
    // The coding thread's Stop shortcut, where people set one: one agent, or all at once.
    if (
      stop !== null &&
      !stop.stopping &&
      resolveShortcutCommand(event, keybindings, waitShortcut) === "thread.stop"
    ) {
      event.preventDefault();
      stopNow(stop);
      return;
    }
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (canSend && !speech?.freezesEditor) void send();
  };

  const renderComposer = (speech?: TextFieldSpeech) => (
    <div className="flex flex-col gap-1">
      <AvalonComposerNotice notice={composer.notice} />
      <AvalonMentionUnclear text={unclear} />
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
              <AvalonAvatar avatar={target.avatar} size="xs" />
              {target.name}
              {target.handle !== null ? (
                <span className="text-muted-foreground">@{target.handle}</span>
              ) : target.names > 1 ? (
                <span className="text-muted-foreground">
                  {avalonMentionSharedText(target.names, m)}
                </span>
              ) : null}
            </Button>
          ))}
        </div>
      )}
      <AvalonComposerContextStrip
        context={composer.context}
        onClearReply={composer.clearReplyTo}
        onClearRef={composer.clearPendingRef}
        queue={{ ...composer.queue, move: props.onMove }}
        onDone={() => textareaRef.current?.focus()}
      />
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
              {...(hasContent || sending ? { [AVALON_UNSENT_ATTRIBUTE]: "" } : {})}
              onSubmit={(event) => {
                event.preventDefault();
                if (canSend && !speech?.freezesEditor) void send();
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
              <AvalonComposerAttachmentStrip
                environmentId={environmentId}
                draftKey={draftKey}
                state={files}
              />
              {/* The thread composer's editor box, so both composers are one size. */}
              <div className="px-4 pt-3.5 pb-2 sm:pt-4">
                <TextFieldDictationCover speech={speech} inset="flush">
                  <textarea
                    className="-m-1 block field-sizing-content max-h-52 min-h-[calc(2lh+--spacing(2))] w-[calc(100%+--spacing(2))] resize-none overflow-y-auto bg-transparent p-1 text-sm leading-relaxed wrap-break-word pointer-coarse:text-(length:--font-size-prompt-touch) text-foreground outline-none placeholder:text-placeholder"
                    ref={textareaRef}
                    // Arriving from a doc with a section in hand, the next thing is to type.
                    autoFocus={pending !== null}
                    readOnly={speech?.freezesEditor}
                    value={text}
                    aria-label={`Message ${recipient}`}
                    {...{ [AVALON_COMPOSER_ATTRIBUTE]: "" }}
                    {...(mention === null
                      ? {}
                      : {
                          "aria-controls": mentionListId,
                          "aria-activedescendant": `${mentionListId}-${activeMention}`,
                          "aria-autocomplete": "list" as const,
                        })}
                    placeholder={
                      pending !== null
                        ? avalonDocAskPlaceholder(pending)
                        : props.onlyWhenNamed
                          ? m(AVALON_CHAT_COPY.nameAgent)
                          : `Message ${recipient}`
                    }
                    onChange={(event) => {
                      composer.setText(event.target.value, event.target.selectionStart);
                      typing.typed(event.target.value);
                    }}
                    onBlur={typing.stopped}
                    onSelect={(event) =>
                      composer.mention.setCaret(event.currentTarget.selectionStart)
                    }
                    onKeyDown={(event) => onKeyDown(event, speech)}
                    onPaste={onPaste}
                  />
                </TextFieldDictationCover>
              </div>
              <div className="flex items-center justify-between px-2 pb-2">
                <div className="flex items-center">
                  {files.canAttach ? (
                    <AvalonAttachButton
                      key={draftKey}
                      addComposerAttachments={(picked) => files.add(picked)}
                      focusComposer={() => textareaRef.current?.focus()}
                      pickOnArrival={{
                        ask: pickPhotos,
                        asked: pickedOnArrival,
                        line: AVALON_BILLS.attachLine,
                      }}
                    />
                  ) : null}
                </div>
                <div className="flex items-center gap-1">
                  {/* Speech dictation inserts into the draft only, and is hidden without operate scope. */}
                  {speech ? <TextFieldSpeechControls speech={speech} disabled={sending} /> : null}
                  {/* Beside Send, never in its place: typing never hides it, and Send never moves. */}
                  {stop === null || props.stop === null ? null : (
                    <AvalonComposerStop
                      targets={stop}
                      stop={props.stop}
                      onAsk={
                        props.stop.ask && stop.several
                          ? () =>
                              setAsking({
                                wakeupIds: stop.targets.map((target) => target.wakeupId),
                                sent: false,
                              })
                          : null
                      }
                      // Stop turns into "Stopping…" and then goes: the person's place is the box.
                      onStopped={() => textareaRef.current?.focus()}
                    />
                  )}
                  {!composer.canQueue || !hasContent ? null : (
                    <AvalonSendChoiceMenu
                      disabled={!canSend || speech?.freezesEditor === true}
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
                    isSendBusy={sending || speech?.freezesEditor === true}
                    sendDisabledReason={composer.hint}
                    isEnvironmentUnavailable={false}
                    isPreparingWorktree={false}
                    hasSendableContent={hasContent}
                    onPreviousPendingQuestion={noop}
                    onInterrupt={noop}
                    {...(!composer.canQueue
                      ? {}
                      : {
                          onSubmitMessage: (event: MouseEvent<HTMLButtonElement>) => {
                            // As in a coding thread: a modifier-click does the other.
                            if (!event.metaKey && !event.ctrlKey) return;
                            event.preventDefault();
                            if (canSend && !speech?.freezesEditor)
                              void send(AVALON_WAITING_DEFAULT === "now" ? "wait" : "now");
                          },
                        })}
                  />
                </div>
              </div>
            </form>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {props.stop === null || (asking === null && stopRefusal === null) ? null : (
        <AvalonStopDialog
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
            const current = props.stop;
            if (current === null) return;
            if (current.onStopAll === null)
              for (const wakeupId of wakeupIds) current.onStop(wakeupId);
            else current.onStopAll(wakeupIds);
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

  return canOperateSpeech ? (
    <SpeechTextField
      environmentId={environmentId}
      ownerKey={`avalon:${draftKey}`}
      label={recipient}
      text={text}
      textareaRef={textareaRef}
      onTextChange={(next) => {
        composer.setText(next);
        typing.typed(next);
      }}
      disabled={sending}
    >
      {renderComposer}
    </SpeechTextField>
  ) : (
    renderComposer()
  );
}

interface AvalonComposerStopProps {
  readonly presence: ReadonlyArray<AvalonPresence>;
  readonly mayStop: (agentId: string, presence?: AvalonPresence) => boolean;
  readonly stops: ReadonlyMap<string, AvalonStopState>;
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
 * The composer's Stop, beside Send at its size: one agent stops at once, several open a menu of
 * each still running (and Stop all), so a second click never stops another agent unasked. While
 * every run is stopping it reads "Stopping…" and does nothing.
 */
function AvalonComposerStop(props: {
  readonly targets: NonNullable<ReturnType<typeof avalonComposerStopTargets>>;
  readonly stop: AvalonComposerStopProps;
  readonly onStopped: () => void;
  /** Opens the group's Stop dialog instead; null where Stop stops at once. */
  readonly onAsk: (() => void) | null;
}) {
  const { stop } = props;
  const { targets, several } = props.targets;
  const name = (agentId: string) => stop.agentNames.get(agentId) ?? "the agent";
  const [only] = targets;
  const stopping = props.targets.stopping || only === undefined;
  const menu = !stopping && several && props.onAsk === null;
  const copy = avalonStopDialogCopy(useMessages());
  const label = stopping
    ? copy.stopping
    : several || props.onAsk !== null
      ? copy.stop
      : stop.stops.get(only.wakeupId) === "failed"
        ? AVALON_CHAT_COPY.stopAgain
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
              <ACTION_ICONS.stop />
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
              <ACTION_ICONS.stop />
              {AVALON_CHAT_COPY.stopAll}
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
