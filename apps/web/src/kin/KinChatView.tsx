import { KIN_PEOPLE_CHAT } from "@t3tools/client-runtime/kin/kinPeopleChat";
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
  kinFeedViewer,
  type KinChatScreenState,
  type KinFeedRow,
  type KinFeedViewer,
  KIN_CHAT_COPY,
} from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinRepinsEnd } from "@t3tools/client-runtime/kin/kinFeedFollow";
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
} from "@t3tools/client-runtime/kin/kinAgentRetire";
import {
  kinComposerStopTargets,
  kinPresenceNeedsClock,
  kinPresenceTimerStart,
  kinWorkingLines,
  type KinStopState,
  type KinLabelHoldSnapshot,
  type KinWorkingLine,
} from "@t3tools/client-runtime/kin/kinLive";
import { kinAgentFaceState, kinLiveFaces } from "@t3tools/client-runtime/kin/kinFaces";
import { useKinDoneFaces, useKinLineSlots } from "@t3tools/client-runtime/kin/react/kinFaceHooks";
import {
  KIN_WORKING_COPY,
  kinChatWorkingItems,
  kinWorkingRereadKey,
} from "@t3tools/client-runtime/kin/kinChatWorking";
import { useKinSendHoldNow } from "@t3tools/client-runtime/kin/react/kinSendHold";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";
import {
  kinAgentAvatar,
  kinChatPinned,
  kinStaleNotice,
  type KinAvatarView,
} from "@t3tools/client-runtime/kin/kinScreenState";
import { kinDocAskPlaceholder, kinPendingRefKey } from "@t3tools/client-runtime/kin/kinDocs";
import {
  AuthOrchestrationOperateScope,
  KinChatId,
  kinComputerNoticeId,
  kinNoticesOnlyChat,
  KinOrgId,
  type EnvironmentId,
  type KinAttachment,
  type KinChatPinsResult,
  type KinMessageId,
  type KinMessageRef,
  type KinMessage,
  type KinPresence,
  kinWhenFormat,
} from "@t3tools/contracts";
import { Link, Navigate, useRouter } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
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
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { cn } from "../lib/utils";
import { KIN_TOUCH_HIT } from "./kinTouchHit";
import { useKinChatCovered } from "./kinChatCovered";
import { useKinPageVisible } from "./KinSinceLookedLine";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useKinReplyRetry } from "@t3tools/client-runtime/kin/react/kinReplyRetryHooks";
import { toastManager } from "../components/ui/toast";
import type { KinFace } from "./KinAgentFace";
import { KinAvatar } from "./KinAvatar";
import { KinStopDialog } from "./KinStopDialog";
import { kinStopDialogCopy, kinStopDialogView } from "@t3tools/client-runtime/kin/kinStopDialog";
import { useKinChatRail } from "./KinChatRail";
import { KinChatPinsStrip } from "./KinChatPins";
import { KinChatRecordPin, KinChatTaskFace, KinChatTaskPin } from "./KinChatTaskPin";
import { kinChatTaskDropped, kinChatTaskOf, kinChatWithoutTask } from "./kinChatTaskAtoms";
import { useKinPinZones } from "./useKinPins";
import { KinWorkingTimer } from "./KinPresenceControls";
import {
  KinComposerAttachmentStrip,
  kinPreviewKey,
  useKinComposerAttachments,
  KinAttachButton,
} from "./KinComposerAttachments";
import { KinRestoreAgent } from "./KinAgentRetire";
import { kinClient } from "./kinClient";
import { kinHookApp } from "./kinHookApp";
import { KinGroupSheet } from "./KinGroupSheet";
import { kinProfileRequestAtom } from "./kinTeamForm";
import { KinLeadSheet, type KinLeadAbout } from "./KinLeadSheet";
import {
  kinMentionSharedText,
  kinSystemLineText,
  type KinMentionTarget,
} from "@t3tools/client-runtime/kin/kinGroups";
import { kinInboxWorkingChats } from "@t3tools/client-runtime/kin/kinChatQuiet";
import { kinAskInPlace } from "@t3tools/client-runtime/kin/kinAskBlocks";
import { kinLatestOwnMessage, kinSeenByMembers } from "@t3tools/client-runtime/kin/kinSeenBy";
import { KinSeenByLine, KinTypingLine, useKinTypingSender } from "./KinGroupLive";
import { deliverKinOutbox, kinLocalPreviews, kinOutbox, startKinOutbox } from "./kinOutbox";
import {
  KIN_SCROLL_TO_END_LABEL,
  KIN_KEEP_READER_PLACE,
  kinReadsEarlierAtTop,
  type KinChatRow,
} from "@t3tools/client-runtime/kin/kinChatScreen";
import {
  formatKinMessageTime,
  KinDayRow,
  KinDraftRow,
  KinRelayRow,
  KinMessageRow,
  KinReplyFooter,
  KinPendingRow,
  KinAskInPlaceCard,
  KinSystemRow,
  type KinQuoted,
} from "./KinMessageRows";
import { KinComposerContextStrip } from "./KinComposerContextStrip";
import { KinWorkTrail } from "./KinWorkTrail";
import { useKinPresenceNow, useNowMinuteMs } from "./useKinClock";
import { KinStandInLine } from "./KinStandInLine";
import { kinLazy, KinLazy } from "./KinLazy";
import { KIN_COMPOSER_ATTRIBUTE, KinLoadingLine } from "./KinPageLine";
import { KIN_UNSENT_ATTRIBUTE } from "./KinUpdatedLine";
import { kinDeadEndCopy } from "./kinTeammateMark";
import { kinHostKeptTarget, useKinHost, useKinHostAt } from "./useKinHost";
import { useKinCountryNeeded } from "./useKinCompany";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useKinWhatWeSellAnswer } from "./useKinDocs";
import { openKinSettings } from "./kinSettingsAddress";
import { clearKinDraft, kinDraftAtom, kinDraftKey, restoreDraft } from "./kinDraft";
import { kinWaiting } from "./kinWaiting";
import { kinWaitingWatcher } from "./kinWaitingWatcher";
import { KinSendChoiceMenu } from "./KinWaitingRows";
import { KIN_WAITING_DEFAULT, type KinSendChoice } from "@t3tools/client-runtime/kin/kinWaiting";
import {
  useKinWaiting,
  type KinWaitingControls,
} from "@t3tools/client-runtime/kin/react/kinWaitingHooks";
import {
  makeKinChatSessionHooks,
  type KinChatSession,
  type KinChatSessionInput,
} from "@t3tools/client-runtime/kin/react/useKinChatSession";
import { makeKinChatFeedStateHooks } from "@t3tools/client-runtime/kin/react/useKinChatFeedState";
import { useKinChatStops } from "@t3tools/client-runtime/kin/react/useKinChatStops";
import { useKinSlowRefresh } from "@t3tools/client-runtime/kin/react/useKinSlowRefresh";
import { KIN_FILES } from "@t3tools/client-runtime/kin/kinFiles";
import { KIN_UNDO_MS } from "@t3tools/client-runtime/kin/kinWorkChanges";
import { makeKinChatReactionHooks } from "@t3tools/client-runtime/kin/react/useKinChatReactions";
import {
  useKinChatWorkTrail,
  type KinWorkTrailStep,
} from "@t3tools/client-runtime/kin/react/useKinChatWorkTrail";
import {
  kinReplyTarget,
  makeKinComposerHooks,
  type KinReplyTarget,
} from "@t3tools/client-runtime/kin/react/useKinComposerState";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import {
  SpeechTextField,
  TextFieldDictationCover,
  TextFieldSpeechControls,
  type TextFieldSpeech,
} from "../speech/useTextFieldSpeech";
import { primaryServerKeybindingsAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { kinPickPhotosAtom } from "@t3tools/client-runtime/kin/kinDraft";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { KIN_CHAT_PHOTO_MAX_EDGE } from "@t3tools/client-runtime/kin/kinPhotoFit";
import { Skeleton } from "../components/ui/skeleton";

const NO_RETIRED_AGENTS: ReadonlySet<string> = new Set();
const noPinsSupportedAtom = Atom.make(false);
const noPinsAtom = Atom.make<AsyncResult.AsyncResult<KinChatPinsResult, unknown>>(
  AsyncResult.initial(),
);
const decodeChatId = Schema.decodeUnknownOption(KinChatId);

const { useKinChatSession } = makeKinChatSessionHooks(kinHookApp);
const { useKinChatFeedState } = makeKinChatFeedStateHooks(kinHookApp, kinOutbox);
const { useKinChatReactions } = makeKinChatReactionHooks(kinHookApp);
const { useKinComposerState } = makeKinComposerHooks(kinHookApp, kinOutbox);

// Typing, read marks and a task chat's task change often: the feed reads the chat without them,
// and only the pin, the header's mark and the composer read the task.
const readWebChatFeed: KinChatSessionInput["useFeed"] = (feed, chat) => ({
  result: useAtomValue(kinChatWithoutTask(feed)),
  taskDropped: useAtomValue(kinChatTaskDropped(chat)),
});

function useWebChatSession(input: Omit<KinChatSessionInput, "useFeed">) {
  return useKinChatSession({ ...input, useFeed: readWebChatFeed });
}

const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinConnectServerButton = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServerButton })),
);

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
  const viewer = kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    props.orgId,
  );
  const nowMs = useNowMinuteMs();
  const resolve = useMessages();
  const locale = useLocale();
  const ownerLevel = useKinOwnerLevel(props.environmentId);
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
  const about: KinLeadAbout | null =
    lead !== null ? { kind: "own", lead } : contact !== null ? { kind: "contact", contact } : null;
  const [profileHeld, setProfileHeld] = useState(false);
  // A teammate's row on the Team page leads here with the lead's details already open.
  const profileRequested = useAtomValue(kinProfileRequestAtom) === chatId && chatId !== null;
  const profileOpen = profileHeld || profileRequested;
  const setProfileOpen = (open: boolean) => {
    setProfileHeld(open);
    if (!open && profileRequested) appAtomRegistry.set(kinProfileRequestAtom, null);
  };
  const away =
    session.pairProfile === undefined ? null : kinAwayLine(session.pairProfile, { mine: false });
  const pinsOrgId = session.orgKey;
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
  const { tasks, taskHeld } = session;
  const recordRef = group?.chat.recordRef ?? summary?.recordRef;
  const taskZones = useKinPinZones(
    { environmentId: props.environmentId, orgId: pinsOrgId },
    viewer.personId,
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <KinChatHeader
        chats={{ environmentId: props.environmentId, orgId: props.orgId }}
        title={title}
        avatar={avatar}
        face={session.headerFace ?? undefined}
        taskFace={
          session.isTaskChat ? (
            <KinChatTaskFace taskAtom={kinChatTaskOf(chatAtom)} held={taskHeld} />
          ) : null
        }
        tasks={
          session.paused !== null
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
      {session.isTaskChat ? (
        <KinChatTaskPin
          environmentId={props.environmentId}
          orgId={props.orgId}
          taskAtom={kinChatTaskOf(chatAtom)}
          held={taskHeld}
          names={taskZones}
          now={new Date(nowMs)}
        />
      ) : recordRef !== undefined ? (
        <KinChatRecordPin
          environmentId={props.environmentId}
          orgId={props.orgId}
          recordRef={recordRef}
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
              session.leads?.teamAgentId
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
          session={session}
          ready={state}
          orgId={props.orgId}
          title={title ?? "Chat"}
          chatId={chatId ?? (props.chatId as KinChatId)}
          landOn={props.message ?? null}
          viewer={
            isGroup && session.memberNames !== null
              ? { ...viewer, resolve, memberNames: session.memberNames }
              : { ...viewer, resolve }
          }
          onlyWhenNamed={group?.chat.defaultAnswerer === false && screen.mentionable.length > 0}
        />
      ) : (
        <KinChatStateView
          state={state}
          onRetry={session.retry}
          draftKey={chatId === null ? null : kinDraftKey(props.environmentId, props.orgId, chatId)}
        />
      )}
    </div>
  );
}

/** Who the chat is with, and their open tasks. What the lead is doing right now reads under the feed. */
function KinChatHeader(props: {
  /** Whose list Back opens on a narrow window. */
  readonly chats: { readonly environmentId: EnvironmentId; readonly orgId: string };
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
  const { isMobile } = useSidebar();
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
      {!isMobile ? null : (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={backLabel}
          title={backLabel}
          className="[-webkit-app-region:no-drag]"
          render={<Link to="/kin/$environmentId/$orgId/chats" params={props.chats} />}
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

type ReadyChat = Extract<KinChatScreenState, { readonly _tag: "ready" }>;
type MessageRow = Extract<KinFeedRow, { readonly type: "message" }>;

function KinChatFeed(props: {
  /** The open chat's reads and what it offers (`useKinChatSession`). */
  readonly session: KinChatSession;
  readonly ready: ReadyChat;
  readonly orgId: string;
  readonly title: string;
  readonly chatId: KinChatId;
  readonly landOn: string | null;
  readonly viewer: KinFeedViewer;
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
  const composerHandle = useRef<KinComposerHandle | null>(null);
  const openingLine = useRef(false);
  const nowMs = useNowMinuteMs();
  const draftKey = kinDraftKey(environmentId, props.orgId, props.chatId);
  const previewKey = kinPreviewKey(draftKey);
  const gt = useGT();
  const lineWords = useMessages();
  // This person's last send here, from the box, an intro prompt or Retry: the composer's Stop waits on it.
  const [sentAt, setSentAt] = useState<number | null>(null);
  const members = session.group?.members ?? session.summary?.members ?? [];
  const groupMembers = screen.isGroup ? (session.group?.members ?? null) : null;
  const { readOnly, retired, paused, presence } = session;
  // Under the main view the chat is mounted but unseen, so nothing in it is read.
  const covered = useKinChatCovered();
  const visible = useKinPageVisible();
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
    landed: landedRef,
    landMarked: marked,
    outbox,
  } = useKinChatFeedState({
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
    nowMs,
    formatTime: formatKinMessageTime,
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
  const replyRetry = useKinReplyRetry(
    kinClient.retryReply,
    appAtomRegistry,
    environmentId,
    lineWords,
  );
  const reactions = useKinChatReactions({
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
  const waiting = useKinWaiting(kinWaiting, kinWaitingWatcher, {
    key: waitingKey,
    chat: session.waitingChat,
    live: connected && chat.live,
    presence,
    messages: live.messages,
  });
  const stops = useKinChatStops({
    stopLead: session.stopLead,
    stopAll: session.stopAll,
    direct: session.direct !== false,
    holdWaiting: waiting.stopped,
  });
  const seenMembers = kinSeenByMembers(groupMembers, session.handles);
  const ownLatest =
    groupMembers === null ? null : kinLatestOwnMessage(live.messages, props.viewer.personId);

  // What works for this chat besides the lines under the feed: hand-offs and task workers too.
  const workingAtom = kinClient.chatWorking({ environmentId, input: { chatId: props.chatId } });
  const workingRead = useAtomValue(workingAtom);
  const workingChats = useAtomValue(kinInboxWorkingChats(session.inboxAtom));
  const rereadKey = kinWorkingRereadKey({ presence, workingChats });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's hand-offs again when a turn here or another chat's work starts or ends; the host pushes those, never a timer
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the atom is keyed by this chat; the key is what moves.
    appAtomRegistry.refresh(workingAtom);
  }, [rereadKey]);
  const trailNow = useKinPresenceNow(presence.some(kinPresenceNeedsClock));
  const working = {
    presence,
    widgets: live.widgets,
    messages: live.messages,
    handoffs: Option.getOrNull(AsyncResult.value(workingRead))?.handoffs ?? [],
    workingChats,
    agentNames: props.viewer.agentNames,
    now: trailNow,
  };
  const trail = useKinChatWorkTrail({ ...working, mayStop: session.mayStop, stops: stops.stops });
  const opens = new Map(kinChatWorkingItems(working).map((item) => [item.key, item.open]));

  const rail = useKinChatRail(rows, listRef, () =>
    transition({ type: "navigated", seq: reading.current.latestSeq }),
  );

  const openKind = openRow?.kind ?? null;
  const openKey = openRow?.key ?? null;
  const openIndex = openRow?.index ?? -1;
  const openViewPosition = openRow?.viewPosition ?? 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list, outside React, to the requested message or the "New" line on open
  useEffect(() => {
    if (openKind === null || openKey === null || openIndex < 0) return;
    if (openKind === "new-line" ? landedRef.current !== null : landedRef.current === openKey)
      return;
    // Leave the scroll position alone when the reader already moved away before the backlog arrived.
    if (openKind === "new-line" && !followsEnd && !openingLine.current) {
      landedRef.current = openKey;
      return;
    }
    // Let go of the end first, so the list's pin to its end can't take the reader back down.
    if (followsEnd) {
      if (openKind === "new-line") openingLine.current = true;
      return transition({ type: "land", seq: reading.current.latestSeq });
    }
    openingLine.current = false;
    landedRef.current = openKey;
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
  }, [openKind, openKey, openIndex, openViewPosition, followsEnd, listRef, landedRef]);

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
    transition({ type: "seen", seq: feed.latestSeq });
    void listRef.current?.scrollToEnd({ animated: !prefersReducedMotion });
  };
  // Every message a row draws, for a reply's quote and a jump to the message it answers.
  const messageRows = new Map<string, MessageRow>();
  for (const row of rows) {
    if (row.type === "message") messageRows.set(row.message.messageId, row);
    else if (row.type === "cards")
      for (const one of [row.first, ...row.tasks]) messageRows.set(one.message.messageId, one);
  }
  const jumpToMessage = (messageId: string, viewPosition: number) => {
    const index = rows.findIndex(
      (row) =>
        (row.type === "message" && row.message.messageId === messageId) ||
        (row.type === "cards" &&
          [row.first, ...row.tasks].some((one) => one.message.messageId === messageId)),
    );
    if (index < 0) return;
    transition({ type: "navigated", seq: reading.current.latestSeq });
    void listRef.current?.scrollToIndex({ index, animated: !prefersReducedMotion, viewPosition });
  };
  const authorOf = (row: MessageRow) => (row.own ? gt`You` : row.authorLabel);
  const quoteOf = (messageId: KinMessageId | null | undefined): KinQuoted | null => {
    if (messageId == null) return null;
    const row = messageRows.get(messageId);
    if (row === undefined)
      return { author: null, line: gt`Replying to an earlier message`, onOpen: null };
    const target = kinReplyTarget(row.message, authorOf(row));
    return {
      author: target.author,
      line: target.line,
      onOpen: () => jumpToMessage(messageId, 0.3),
    };
  };
  const openStep = (step: KinWorkTrailStep) => {
    const open = opens.get(step.key) ?? null;
    if (open === null || open.kind === "end") return null;
    if (open.kind === "message") return () => jumpToMessage(open.messageId, 0.3);
    return () =>
      void router.navigate({
        to: "/kin/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId: props.orgId, chatId: open.chatId },
      });
  };

  const sendMessage = async (message: KinComposerMessage) => {
    const { attachments = [], images = [], refs = [], replyTo = null } = message;
    const queued = await kinOutbox.enqueue({
      environmentId,
      chatId: props.chatId,
      body: message.body,
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(refs.length > 0 ? { refs } : {}),
      ...(replyTo === null ? {} : { replyTo }),
    });
    if (queued._tag !== "queued") return false;
    setSentAt(kinNowMs());
    kinLocalPreviews.remember(
      queued.entry.clientMessageId,
      images.map((image) => URL.createObjectURL(image)),
    );
    jumpToEnd();
    void deliverKinOutbox();
    return true;
  };

  const canReply = feed.composer === "open";
  const renderMessage = (
    item: Extract<KinFeedRow, { readonly type: "message" }>,
    group?: Extract<KinChatRow, { readonly type: "cards" }>,
  ) => {
    const { message } = item;
    const shown = display.get(item.key);
    const widget = message.widgetId === null ? undefined : widgets.get(message.widgetId);
    const reacting = reactions.forMessage(message, widget);
    return (
      <KinMessageRow
        row={item}
        head={shown?.head ?? null}
        direct={session.direct}
        widget={widget}
        environmentId={environmentId}
        viewerPersonId={props.viewer.personId}
        firstName={props.viewer.firstName ?? null}
        heldFor={kinHeldCardAgent(message.author, props.viewer, retired?.name ?? null)}
        readOnly={readOnly !== null}
        orgId={props.orgId}
        reactions={reacting.chips}
        onReact={reacting.onReact}
        replyQuote={quoteOf(message.replyTo)}
        onReply={
          canReply && message.status === "posted" && message.author._tag !== "system"
            ? () => composerHandle.current?.reply(kinReplyTarget(message, authorOf(item)))
            : null
        }
        onJumpToStart={() => jumpToMessage(message.messageId, 0)}
        previewKey={previewKey}
        connected={connected}
        mentionNames={session.mentionNames}
        seenBy={
          ownLatest?.messageId === message.messageId && connected ? (
            <KinSeenByLine
              peers={session.quiet.peers}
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
            environmentId={environmentId}
            orgId={props.orgId}
            connected={connected}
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
                  <KinAskInPlaceCard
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
          <KinRelayRow
            row={item}
            environmentId={environmentId}
            orgId={props.orgId}
            previewKey={previewKey}
            direct={session.direct}
          />
        );
      case "pending":
        return (
          <KinPendingRow
            entry={item.entry}
            connected={connected}
            environmentId={environmentId}
            orgId={props.orgId}
            previewKey={previewKey}
            continues={item.continues}
            replyQuote={quoteOf(item.entry.replyTo)}
            onEdit={() =>
              void kinOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) return;
                kinLocalPreviews.forget(item.entry.clientMessageId);
                restoreDraft(draftKey, body);
                composerRef.current?.focus();
              })
            }
            onDiscard={(canUndo) =>
              void kinOutbox.discard(item.entry.clientMessageId).then((body) => {
                if (body === null) return;
                kinLocalPreviews.forget(item.entry.clientMessageId);
                if (!canUndo) return;
                const toast = toastManager.add({
                  title: lineWords(msg("Message deleted")),
                  timeout: KIN_UNDO_MS,
                  actionProps: {
                    children: lineWords(KIN_FILES.undo),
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
        return <KinDayRow label={item.label} />;
      case "draft":
        return (
          <KinDraftRow
            row={item}
            environmentId={environmentId}
            orgId={props.orgId}
            direct={session.direct}
            draftTextAtom={session.quiet.draftText(item.draft.draftId)}
          />
        );
    }
  };

  const slow = useKinSlowRefresh(connected && !chat.live);
  const notice =
    kinStaleNotice(
      { connected, offline: ready.offline, live: chat.live, savedAt: chat.savedAt, slow },
      "idle",
      (date) => offlineTime.format(date),
    )?.message ?? null;

  const intro =
    showIntro && screen.agentName !== null ? (
      <KinIntro
        environmentId={environmentId}
        orgId={props.orgId}
        agentName={screen.agentName}
        charter={screen.charter}
        setsUp={screen.setsUp}
        onSend={(text) => void sendMessage({ body: text })}
        onStart={(text) => {
          appAtomRegistry.set(kinDraftAtom(draftKey), text);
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

  const retiredEmpty = retired === null ? null : kinRetiredEmptyChat(retired.name);
  const empty = feed.empty
    ? (intro ?? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              {retiredEmpty !== null
                ? retiredEmpty.title
                : screen.agentName === null
                  ? KIN_CHAT_COPY.none
                  : KIN_CHAT_COPY.sayHello(screen.agentName)}
            </EmptyTitle>
            <EmptyDescription>
              {retiredEmpty !== null
                ? retiredEmpty.detail
                : screen.agentName === null
                  ? KIN_CHAT_COPY.empty
                  : (screen.about ?? KIN_CHAT_COPY.emptyDirect)}
            </EmptyDescription>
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
              {groupMembers === null || !connected ? null : (
                <KinTypingLine
                  peers={session.quiet.peers}
                  members={seenMembers}
                  viewerMemberId={viewerMemberId}
                />
              )}
              <KinPresenceLines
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
            {lineWords(KIN_CHAT_COPY.landMissing)}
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
              {kinRetiredChatLine(retired.name, retired.restorable !== null)}
            </p>
            {retired.restorable === null ? null : <KinRestoreAgent agent={retired.restorable} />}
          </div>
        ) : feed.composer === "read-only" ? (
          <p role="status" className="py-3 text-center text-sm text-muted-foreground">
            {readOnly}
          </p>
        ) : (
          <>
            {paused === null ? null : <KinPausedLine environmentId={environmentId} {...paused} />}
            {connected && chat.live && trail.saysMore ? (
              <ComposerSurface.Shell className="mb-2">
                <KinWorkTrail
                  environmentId={environmentId}
                  trail={trail}
                  presence={presence}
                  onStop={onStop}
                  openStep={openStep}
                />
              </ComposerSurface.Shell>
            ) : null}
            <KinComposer
              handle={composerHandle}
              waiting={waiting}
              onMove={
                waitingKey === null
                  ? null
                  : (id, to) => void kinWaitingWatcher.move(waitingKey, id, to)
              }
              draftKey={draftKey}
              environmentId={environmentId}
              pendingRefKey={kinPendingRefKey(environmentId, props.chatId)}
              recipient={props.title}
              textareaRef={composerRef}
              startsTyping={!covered && props.landOn === null}
              onSend={sendMessage}
              mentionable={session.mentionable}
              onlyWhenNamed={props.onlyWhenNamed}
              typing={{
                environmentId,
                chatId: props.chatId,
                enabled:
                  connected &&
                  (groupMembers ?? []).some(
                    (member) =>
                      member.leftAt === null &&
                      member.principal._tag === "person" &&
                      member.principal.personId !== props.viewer.personId,
                  ),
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

const noop = () => {};

/** What a send carries from the box, the intro or Retry to the outbox. */
interface KinComposerMessage {
  readonly body: string;
  readonly attachments?: ReadonlyArray<KinAttachment>;
  readonly images?: ReadonlyArray<Blob>;
  readonly refs?: ReadonlyArray<KinMessageRef>;
  readonly replyTo?: KinMessageId | null;
}

/** A mouse or trackpad is in use, and nobody is typing elsewhere or in a dialog. A phone's keyboard stays down. */
const cursorIsFree = () => {
  const held = document.activeElement;
  return (
    window.matchMedia("(pointer: fine)").matches &&
    !(held instanceof HTMLElement && held.matches("input, textarea, select, [contenteditable]")) &&
    document.querySelector('[role="dialog"], [role="alertdialog"]') === null
  );
};

/** How the feed writes into the composer. */
interface KinComposerHandle {
  /** Puts a message in the reply line over the box, and the caret in the box. */
  readonly reply: (target: KinReplyTarget) => void;
}

/**
 * The chat's text box. A send goes to the outbox, which shows it at once and delivers it when the
 * host is reachable. Enter sends; Shift+Enter adds a line. While an agent works, Stop sits beside
 * Send whatever is typed; the reply, a doc section and the queue sit in one bar over the box.
 */
function KinComposer(props: {
  readonly handle: RefObject<KinComposerHandle | null>;
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly recipient: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** The chat was opened to write in, not on one of its messages: the box takes the cursor. */
  readonly startsTyping: boolean;
  /** False when the outbox didn't keep it, and the words go back in the box. */
  readonly onSend: (message: KinComposerMessage) => Promise<boolean>;
  /** Where a doc section pointed at for this chat waits until it is sent. */
  readonly pendingRefKey: string;
  /** Who the message can name, offered on `@`; a named agent answers it. */
  readonly mentionable: ReadonlyArray<KinMentionTarget>;
  /** The group's agents answer only when named, which the empty box says. */
  readonly onlyWhenNamed: boolean;
  readonly typing: Parameters<typeof useKinTypingSender>[0];
  /** When this person last sent in this chat, from any send path; null before any. */
  readonly sentAt: number | null;
  /** What Stop can end; null where this person can stop nothing here. */
  readonly stop: KinComposerStopProps | null;
  /** This chat's waiting messages: a message can queue behind the agent's reply. */
  readonly waiting: KinWaitingControls;
  /** Moves a queued message; null where the order can't change here. */
  readonly onMove: ((id: string, to: number) => void) | null;
}) {
  const { draftKey, environmentId, recipient, textareaRef } = props;
  const typing = useKinTypingSender(props.typing);
  const m = useMessages();
  const gt = useGT();
  const canOperateSpeech = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const waitShortcut = { context: { composerFocus: true, turnRunning: true } };
  const atom = kinDraftAtom(draftKey);
  const text = useAtomValue(atom);
  const files = useKinComposerAttachments({
    environmentId,
    draftKey,
    photoMaxEdge: KIN_CHAT_PHOTO_MAX_EDGE,
  });
  const composer = useKinComposerState({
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
      if (kept) files.clear();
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
  const pickPhotos = useAtomValue(kinPickPhotosAtom(draftKey));
  const pickedOnArrival = () => appAtomRegistry.set(kinPickPhotosAtom(draftKey), false);
  const [dragOver, setDragOver] = useState(false);
  const { hasContent, canSend, sending, stop } = composer;
  // A group's Stop dialog: the runs it opened on, and whether it has stopped any yet.
  const [asking, setAsking] = useState<{
    readonly wakeupIds: ReadonlyArray<string>;
    readonly sent: boolean;
  } | null>(null);
  const now = useKinSendHoldNow(props.sentAt);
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

  const send = async (choice?: KinSendChoice) => {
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
  const mentionListId = useId();
  const pickMention = (target: KinMentionTarget) => {
    const cursor = composer.mention.pick(target);
    if (cursor === null) return;
    // The caret moves once React has written the new text into the box.
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(cursor, cursor);
    });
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
        void send(KIN_WAITING_DEFAULT === "now" ? "wait" : "now");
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
      <KinComposerNotice notice={composer.notice} />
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
      <KinComposerContextStrip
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
              {...(hasContent || sending ? { [KIN_UNSENT_ATTRIBUTE]: "" } : {})}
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
              <KinComposerAttachmentStrip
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
                          ? m(KIN_CHAT_COPY.nameAgent)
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
                <div className="flex items-center gap-1">
                  {/* Speech dictation inserts into the draft only, and is hidden without operate scope. */}
                  {speech ? <TextFieldSpeechControls speech={speech} disabled={sending} /> : null}
                  {/* Beside Send, never in its place: typing never hides it, and Send never moves. */}
                  {stop === null || props.stop === null ? null : (
                    <KinComposerStop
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
                    <KinSendChoiceMenu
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
                              void send(KIN_WAITING_DEFAULT === "now" ? "wait" : "now");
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
      ownerKey={`kin:${draftKey}`}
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
 * The composer's Stop, beside Send at its size: one agent stops at once, several open a menu of
 * each still running (and Stop all), so a second click never stops another agent unasked. While
 * every run is stopping it reads "Stopping…" and does nothing.
 */
function KinComposerStop(props: {
  readonly targets: NonNullable<ReturnType<typeof kinComposerStopTargets>>;
  readonly stop: KinComposerStopProps;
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
