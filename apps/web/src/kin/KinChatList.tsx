import { KIN_HOST_OFFLINE, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_CHAT_COPY } from "@t3tools/client-runtime/kin/kinChatFeed";
import { KIN_CREATE_CHIEF_LABEL } from "@t3tools/client-runtime/kin/kinNavCopy";
import { useKinWaitingCount } from "@t3tools/client-runtime/kin/react/kinWaitingHooks";
import {
  kinChatListAgents,
  kinChatListFold,
  kinChatListGroups,
  kinChatListRowLabel,
  kinChatListRows,
  kinChatListSections,
  kinChatsKeptUp,
  kinChatsSettleAfterHours,
  KIN_CHATS_SECTIONS,
  KIN_CHATS_SETTLED,
  KIN_CHATS_DRAFT,
  kinChatsSettledLine,
  KIN_CHATS_AGENTS_TITLE,
  KIN_TEAMMATE_WELCOME,
  type KinChatListRow,
  kinRoomLine,
  KIN_CHATS_EMPTY,
  KIN_CHATS_PIN,
  KIN_CHATS_UNREAD,
  kinChatListRowMarksUnread,
  kinChatListRowPinnable,
} from "@t3tools/client-runtime/kin/kinChatListRows";
import {
  KIN_THREAD_GROUP_COPY,
  kinChatWaitingMessage,
  selectKinInboxView,
  type KinInboxView,
  type KinThreadStatus,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import { kinDirectory } from "@t3tools/client-runtime/kin/kinScreenState";
import {
  KIN_RETIRED_LABEL,
  kinRetiredDirectAgentId,
  kinRetiredWhen,
} from "@t3tools/client-runtime/kin/kinAgentRetire";
import { useAtomValue } from "@effect/atom-react";
import { KIN_CHIEF_OF_STAFF } from "@t3tools/client-runtime/kin/kinLeadPresentation";
import type {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinChatSummary,
  KinLeadsListResult,
  KinMessageId,
  KinOrgId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { Link, useParams } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  BellIcon,
  BellOffIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  BotIcon,
  EllipsisIcon,
  MailOpenIcon,
  PinIcon,
  PinOffIcon,
} from "lucide-react";
import { msg, useMessages } from "gt-react";
import { type MouseEvent as ReactMouseEvent, useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { useSidebar } from "../components/ui/sidebar";
import { Skeleton } from "../components/ui/skeleton";
import { toastManager } from "../components/ui/toast";
import { contextMenuSourceOf } from "../contextMenuSource";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { readLocalApi } from "../localApi";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { useClientSettings } from "../hooks/useSettings";
import { formatChatTimestampTooltip } from "../timestampFormat";
import { useAtomCommand } from "../state/use-atom-command";
import { cn } from "../lib/utils";
import { kinChatRowWords } from "./kinChatRowTime";
import { useKinPageVisible } from "./KinSinceLookedLine";
import { KinRestoreButton, useKinRestore } from "./KinAgentRetire";
import { KinAvatar } from "./KinAvatar";
import { kinClient } from "./kinClient";
import { kinDraftKey, useKinChatDraftLine } from "./kinDraft";
import { useKinProfiles } from "./kinPictures";
import { kinNewLeadTarget, openKinLeadForm } from "./KinNewLeadButton";
import type { KinLeadFormTarget } from "./kinLeadForm";
import { useNowMinuteMs } from "./useKinClock";
import { kinWaiting } from "./kinWaiting";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";
import { KinStandInLine } from "./KinStandInLine";
import { useKinSignedOutHost } from "./kinSignedOutHostState";
import { kinDeadEndCopy } from "./kinTeammateMark";
import { useKinInboxShown } from "./useKinSidebarAttention";
import { useKinPausedAgents } from "./useKinStop";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import { kinHostKeptTarget, useKinInbox } from "./useKinHost";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import { KinTaskChatFace } from "./KinWorkStateIcon";
import { kinAgentAvatar } from "@t3tools/client-runtime/kin/kinScreenState";

const OFFLINE_COPY = {
  title: KIN_HOST_OFFLINE,
  detail: "Your chats come back when the connection does.",
};

const KinConnectServer = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinConnectServer })),
);
const KinSignedOutHost = kinLazy(() =>
  import("./KinConnectServer").then((module) => ({ default: module.KinSignedOutHost })),
);

/** Every Kin chat in one list. It is the sidebar in Kin, and the page itself on a narrow window. */
export function KinChatList() {
  const m = useMessages();
  const params = useParams({ strict: false });
  const openChatId = "chatId" in params ? (params.chatId ?? null) : null;
  const held = useKinInbox();
  const { host, retry } = held;
  const keptTarget = kinHostKeptTarget(host);
  const state = useKinInboxShown(held.state, keptTarget);
  const paused = useKinPausedAgents(keptTarget);
  const nowMs = useNowMinuteMs();
  const { isMobile, setOpenMobile } = useSidebar();
  const signedOut = useKinSignedOutHost(host);
  if (signedOut !== null) {
    return (
      <KinLazy fallback={<KinLoadingLine />}>
        <KinSignedOutHost host={signedOut} inList />
      </KinLazy>
    );
  }
  if (state._tag === "loading") {
    return (
      <div className="flex flex-col gap-1" role="status" aria-label="Loading chats">
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex items-center gap-2.5 px-2 py-2">
            <Skeleton className="size-9" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
        ))}
      </div>
    );
  }
  if (state._tag === "error") {
    return (
      <div className="flex flex-col items-start gap-3 p-2">
        <Alert variant="error">
          <AlertDescription>{state.message}</AlertDescription>
        </Alert>
        <Button size="sm" variant="outline" onClick={retry}>
          {m(KIN_RETRY)}
        </Button>
      </div>
    );
  }
  // On a wide window the page beside this list carries the rest and the button.
  if (state._tag === "noHost") {
    return (
      <KinLazy fallback={<KinLoadingLine />}>
        <KinConnectServer inList />
      </KinLazy>
    );
  }
  if (state._tag !== "ready") {
    const copy =
      state._tag === "offline"
        ? { ...OFFLINE_COPY, title: m(OFFLINE_COPY.title) }
        : kinDeadEndCopy(state._tag, m);
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>{copy.title}</EmptyTitle>
          <EmptyDescription>{copy.detail}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const directory = kinDirectory(host);
  const inbox = state.inbox.value;
  const view = selectKinInboxView(inbox);
  const rows = kinChatListRows(view, directory, paused);
  const liveRows = rows.filter((row) => !row.retired);
  const retiredRows = rows.filter((row) => row.retired);
  const stale = state.offline;
  const now = new Date(nowMs);
  const mine = kinNewLeadTarget(host);
  const closeSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <div className="flex flex-col gap-1">
      {stale ? (
        <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
          Offline. Showing the last update.
        </p>
      ) : (
        <KinStandInLine className="px-2 py-1 text-xs text-muted-foreground" />
      )}
      {rows.length === 0 ? (
        mine === null ? (
          <Empty size="compact">
            <EmptyHeader>
              <EmptyTitle>{KIN_CHATS_EMPTY.title}</EmptyTitle>
              <EmptyDescription>{KIN_CHATS_EMPTY.none}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <KinFirstAgent target={mine} />
        )
      ) : (
        <KinFoldedChats
          rows={liveRows}
          inbox={view}
          me={directory.me}
          environmentId={state.environmentId}
          orgId={keptTarget?.orgId ?? null}
          target={mine}
          openChatId={openChatId}
          now={now}
          onOpen={closeSidebar}
        />
      )}
      {mine === null ? null : (
        <KinAgentsToMessage
          environmentId={mine.environmentId}
          orgId={mine.orgId}
          chats={inbox.chats}
          hasChats={rows.length > 0}
          me={directory.me}
          onOpen={closeSidebar}
        />
      )}
      {retiredRows.length === 0 ? null : (
        <KinRetiredChats
          rows={retiredRows}
          retiredAgents={directory.retiredAgents}
          environmentId={state.environmentId}
          orgId={mine?.orgId ?? null}
          openChatId={openChatId}
          now={now}
          onOpen={closeSidebar}
        />
      )}
    </div>
  );
}

const SETTLED_OPEN_KEY = "kin:chats:settled-open";
const NOBODY_KEPT: ReadonlySet<KinChatId> = new Set();
type LeadsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown>;
const noLeadsAtom: Atom.Atom<LeadsResult> = Atom.make<LeadsResult>(AsyncResult.initial());

/**
 * The chats on top, then "Settled (N)" over the rest, opened or closed as this browser last left
 * it. Who is up is worked out when the page comes back into view; while it is in view a row only
 * ever joins the top, so nothing moves from under the pointer.
 */
function KinFoldedChats(props: {
  readonly rows: ReadonlyArray<KinChatListRow>;
  readonly inbox: Pick<KinInboxView, "rows" | "waiting" | "waitsFor">;
  readonly me: ReadonlySet<string>;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId | null;
  readonly target: KinLeadFormTarget | null;
  readonly openChatId: string | null;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { target } = props;
  const leads = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        target === null
          ? noLeadsAtom
          : kinClient.leads({
              environmentId: target.environmentId,
              input: { orgId: target.orgId },
            }),
      ),
    ),
  );
  const profilesResult = useKinProfiles(props.environmentId, props.orgId);
  const profiles =
    profilesResult === null ? null : Option.getOrNull(AsyncResult.value(profilesResult));
  const myProfile = profiles?.profiles.find((one) => props.me.has(one.personId)) ?? null;
  const settleAfterHours = kinChatsSettleAfterHours(myProfile);
  const inView = useKinPageVisible();
  const [kept, setKept] = useState({ inView: false, settleAfterHours, ids: NOBODY_KEPT });
  const entering = inView && !kept.inView;
  const refold = entering || kept.settleAfterHours !== settleAfterHours;
  const nowMs = props.now.getTime();
  const fold = kinChatListFold(props.rows, {
    mainAgentId: leads?.teamAgentId ?? null,
    keptUp: refold ? NOBODY_KEPT : kept.ids,
    now: nowMs,
    settleAfterHours,
  });
  const keptNext = kinChatsKeptUp(refold ? NOBODY_KEPT : kept.ids, fold.up);
  if (inView !== kept.inView || settleAfterHours !== kept.settleAfterHours || keptNext !== kept.ids)
    setKept({ inView, settleAfterHours, ids: keptNext });
  const groups = kinChatListGroups(props.rows, props.inbox, nowMs);
  const mainAgentId = leads?.teamAgentId ?? null;
  const sections = kinChatListSections(fold, mainAgentId);
  const [open, setOpen] = useLocalStorage(SETTLED_OPEN_KEY, false, Schema.Boolean);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const m = useMessages();
  const settledLineId = useId();
  // The open chat's row is in sight until the fold is closed by hand.
  const showSettled =
    toggled ?? (open || sections.settled.some((row) => row.chat.chatId === props.openChatId));
  const item = (row: KinChatListRow) => {
    const status = groups.statuses.get(row);
    const waitingMessageId =
      status === "needsYou" ? kinChatWaitingMessage(props.inbox.waiting, row.chat) : null;
    return (
      <KinChatListItem
        key={row.chat.chatId}
        row={row}
        me={props.me}
        environmentId={props.environmentId}
        active={row.chat.chatId === props.openChatId}
        pinned={!fold.fixed.has(row.chat.chatId) && row.pinnedAt !== null}
        pinnable={kinChatListRowPinnable(row, fold.fixed, props.me)}
        status={status}
        waitingMessageId={waitingMessageId}
        onOpen={props.onOpen}
      />
    );
  };
  return (
    <>
      {(["mainDesk", "activeBreakouts", "teamChats"] as const).map((name) =>
        sections[name].length === 0 ? null : (
          <section key={name} aria-label={m(KIN_CHATS_SECTIONS[name])}>
            <ul className="flex flex-col gap-0.5">{sections[name].map(item)}</ul>
          </section>
        ),
      )}
      {sections.settled.length === 0 ? null : (
        <div className="mt-1 flex flex-col">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showSettled}
            aria-describedby={settledLineId}
            className="justify-start"
            onClick={() => {
              setToggled(!showSettled);
              setOpen(!showSettled);
            }}
          >
            {showSettled ? <ChevronDownIcon /> : <ChevronRightIcon />}
            <span className="min-w-0 flex-1 text-start font-normal text-sidebar-muted-foreground">
              {KIN_CHATS_SETTLED}
            </span>
            <span className="text-xs font-normal text-sidebar-muted-foreground tabular-nums">
              {sections.settled.length}
            </span>
          </Button>
          <p id={settledLineId} className="sr-only">
            {m(kinChatsSettledLine(settleAfterHours))}
          </p>
          {showSettled ? (
            <ul className="flex flex-col gap-0.5">{sections.settled.map(item)}</ul>
          ) : null}
        </div>
      )}
    </>
  );
}

/** Agents the host lets this person message that they have no chat with yet; collapsed once chats exist. */
function KinAgentsToMessage(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chats: ReadonlyArray<KinChatSummary>;
  readonly hasChats: boolean;
  readonly me: ReadonlySet<string>;
  readonly onOpen: () => void;
}) {
  const leads = Option.getOrNull(
    AsyncResult.value(
      useAtomValue(
        kinClient.leads({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
      ),
    ),
  );
  const openAgentChat = useKinOpenAgentChat();
  const [toggled, setToggled] = useState<boolean | null>(null);
  const agents = kinChatListAgents(props.chats, leads, props.me);
  if (agents.length === 0) return null;
  const open = toggled ?? !props.hasChats;
  return (
    <div className="mt-1 flex flex-col">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className="justify-start"
        onClick={() => setToggled(!open)}
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        <span className="min-w-0 flex-1 text-start font-normal text-sidebar-muted-foreground">
          {KIN_CHATS_AGENTS_TITLE}
        </span>
        <span className="text-xs font-normal text-sidebar-muted-foreground tabular-nums">
          {agents.length}
        </span>
      </Button>
      {open ? (
        <ul className="flex flex-col gap-0.5">
          {agents.map((agent) => (
            <li key={agent.agentId}>
              <button
                type="button"
                aria-label={`Message ${agent.name}`}
                onClick={() => {
                  props.onOpen();
                  void openAgentChat(props.environmentId, props.orgId, agent.agentId).then(
                    (problem) => {
                      if (problem !== null) toastManager.add({ type: "error", title: problem });
                    },
                  );
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset"
              >
                <KinAvatar avatar={kinAgentAvatar(agent.agentId)} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium text-sidebar-foreground">
                    {agent.name}
                  </span>
                  {agent.intro === null ? null : (
                    <span className="truncate text-xs text-sidebar-muted-foreground">
                      {agent.intro}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

type AgentsResult = AsyncResult.AsyncResult<KinLeadsListResult, unknown>;
// Stands in where this browser may not ask for retired agents, so it asks the host nothing.
const noAgentsAtom: Atom.Atom<AgentsResult> = Atom.make<AgentsResult>(AsyncResult.initial());

/**
 * Chats with agents that were retired, after everything else. The owner gets them as a quiet
 * group that starts closed, each with the day it was retired and Restore; anyone else just keeps
 * their own chat with it in the list.
 */
function KinRetiredChats(props: {
  readonly rows: ReadonlyArray<KinChatListRow>;
  readonly retiredAgents: ReadonlySet<string>;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId | null;
  readonly openChatId: string | null;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const { environmentId, orgId } = props;
  const canRestore = useAtomValue(kinClient.leadRestore.permissionAtom(environmentId));
  const agentsAtom: Atom.Atom<AgentsResult> =
    canRestore && orgId !== null ? kinClient.agents({ environmentId, orgId }) : noAgentsAtom;
  const agents = useAtomValue(agentsAtom);
  const holdsOpenChat = props.rows.some((row) => row.chat.chatId === props.openChatId);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? holdsOpenChat;
  if (!canRestore) {
    return (
      <ul className="flex flex-col gap-0.5">
        {props.rows.map((row) => (
          <KinChatListItem
            key={row.chat.chatId}
            row={row}
            environmentId={environmentId}
            active={row.chat.chatId === props.openChatId}
            onOpen={props.onOpen}
          />
        ))}
      </ul>
    );
  }
  const mine = Option.getOrNull(AsyncResult.value(agents))?.leads ?? [];
  return (
    <div className="mt-1 flex flex-col">
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className="justify-start"
        onClick={() => setToggled(!open)}
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        <span className="min-w-0 flex-1 text-start font-normal text-sidebar-muted-foreground">
          {KIN_RETIRED_LABEL}
        </span>
        <span className="text-xs font-normal text-sidebar-muted-foreground tabular-nums">
          {props.rows.length}
        </span>
      </Button>
      {open ? (
        <ul className="flex flex-col gap-0.5">
          {props.rows.map((row) => {
            const agentId = kinRetiredDirectAgentId(row.chat, props.retiredAgents);
            const profile = mine.find((held) => held.agentId === agentId);
            return (
              <KinRetiredChatItem
                key={row.chat.chatId}
                row={row}
                environmentId={environmentId}
                // Only the owner's own agent is theirs to restore.
                agentId={profile?.agentId ?? null}
                when={kinRetiredWhen(profile?.retired?.at, props.now.getTime())}
                active={row.chat.chatId === props.openChatId}
                onOpen={props.onOpen}
              />
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function KinRetiredChatItem(props: {
  readonly row: KinChatListRow;
  readonly environmentId: EnvironmentId;
  readonly agentId: KinAgentId | null;
  readonly when: string;
  readonly active: boolean;
  readonly onOpen: () => void;
}) {
  const { chat, view } = props.row;
  const target = {
    environmentId: props.environmentId,
    orgId: chat.orgId,
    // Never sent without an agent: the button below is hidden then.
    agentId: props.agentId ?? ("" as KinAgentId),
    name: view.title ?? "",
  };
  const restore = useKinRestore(target);
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-1">
        <Link
          to="/kin/$environmentId/$orgId/$chatId"
          params={{ environmentId: props.environmentId, orgId: chat.orgId, chatId: chat.chatId }}
          aria-label={`${view.title}. ${props.when}.`}
          aria-current={props.active ? "page" : undefined}
          data-active={props.active}
          data-kin-chat-row=""
          onClick={props.onOpen}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-2 outline-none ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset data-[active=true]:bg-sidebar-row-selected"
        >
          <KinAvatar avatar={view.avatar} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-sidebar-muted-foreground">
              {view.title}
            </span>
            <span className="truncate text-xs text-sidebar-muted-foreground">{props.when}</span>
          </span>
        </Link>
        {props.agentId === null ? null : (
          <KinRestoreButton agent={target} busy={restore.busy} onRestore={restore.run} quiet />
        )}
      </div>
      {restore.problem === null ? null : (
        <p role="alert" className="px-2 pb-1 text-xs text-destructive-foreground">
          {restore.problem}
        </p>
      )}
    </li>
  );
}

/** One chat: who, the last line, when, and whether it is unread, working or waiting on you. */
export function KinChatListItem(props: {
  readonly row: KinChatListRow;
  /** Who "You" is in the company chat's line of who is there. */
  readonly me?: ReadonlySet<string>;
  readonly environmentId: EnvironmentId;
  readonly active: boolean;
  /** Pinned to the top by this person; the rows always on top show no pin. */
  readonly pinned?: boolean;
  /** Offers Pin or Unpin on a right click, beside Mark unread. */
  readonly pinnable?: boolean;
  /** Thread waiting status from `kinChatListGroups`; unset outside the grouped inbox. */
  readonly status?: KinThreadStatus | undefined;
  /** Oldest waiting card in this chat, so a 1-tap open lands directly on it. */
  readonly waitingMessageId?: KinMessageId | null;
  readonly onOpen: () => void;
}) {
  const { row } = props;
  const { view, chat } = row;
  const unread = view.unread > 0;
  const messages = useMessages();
  const taskWord = messages(msg({ context: "a chat about a task" })`Task`);
  // Read at the exact instant, as the phone row is, and re-rendered only when the words change.
  const relative = useRelativeTimeState(view.sentAt);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const time =
    view.sentAt === null || relative.status !== "relative"
      ? null
      : {
          words: kinChatRowWords(relative, messages),
          date: formatChatTimestampTooltip(view.sentAt, timestampFormat, messages),
        };
  // Messages this device keeps to send after the agent's reply: "2 waiting" or "2 held".
  const waiting = useKinWaitingCount(kinWaiting, {
    environmentId: props.environmentId,
    chatId: chat.chatId,
  });
  const typed = useKinChatDraftLine(kinDraftKey(props.environmentId, chat.orgId, chat.chatId));
  // A retired agent's chat takes no messages, and messages kept waiting stand in for the line.
  const draft = row.retired || waiting !== null ? null : typed;
  const label = kinChatListRowLabel(
    row,
    () => (time === null ? "" : `${time.words}, ${time.date}`),
    draft === null ? null : `${messages(KIN_CHATS_DRAFT)}: ${draft}`,
  );
  const canPin = useAtomValue(kinClient.pin.permissionAtom(props.environmentId));
  const runPin = useAtomCommand(kinClient.pin, KIN_CHATS_PIN.failed);
  const canMute = useAtomValue(kinClient.mute.permissionAtom(props.environmentId));
  const runMute = useAtomCommand(kinClient.mute, messages(KIN_CHAT_COPY.muting));
  const canMarkUnread = useAtomValue(kinClient.markUnread.permissionAtom(props.environmentId));
  const runMarkUnread = useAtomCommand(kinClient.markUnread, KIN_CHATS_UNREAD.failed);
  const [menuOpen, setMenuOpen] = useState(false);
  const pinned = props.pinned === true;
  // The open chat reads itself straight back, so only another chat can be marked unread.
  const marksUnread = canMarkUnread && !props.active && kinChatListRowMarksUnread(row);
  const pins = canPin && props.pinnable === true;
  const mutes = canMute;
  const hasActions = pins || mutes || marksUnread;
  const togglePin = () =>
    void runPin({
      environmentId: props.environmentId,
      input: { chatId: chat.chatId, pinned: !pinned },
    });
  const toggleMute = () =>
    void runMute({
      environmentId: props.environmentId,
      input: { chatId: chat.chatId, muted: !view.muted },
    });
  const markUnread = () =>
    void runMarkUnread({
      environmentId: props.environmentId,
      input: { chatId: chat.chatId },
    });
  const api = readLocalApi();
  const showMenu = async (at: ReactMouseEvent) => {
    const clicked = await api?.contextMenu.show(
      [
        ...(!pins
          ? []
          : [
              pinned
                ? { id: "unpin" as const, label: messages(msg("Unpin")), icon: "pin-off" }
                : { id: "pin" as const, label: messages(msg("Pin")), icon: "pin" },
            ]),
        ...(!mutes
          ? []
          : [
              view.muted
                ? { id: "unmute" as const, label: messages(msg("Unmute")), icon: "bell" }
                : { id: "mute" as const, label: messages(msg("Mute")), icon: "bell-off" },
            ]),
        ...(!marksUnread
          ? []
          : [{ id: "unread" as const, label: messages(KIN_CHATS_UNREAD.mark), icon: "mail-open" }]),
      ],
      { x: at.clientX, y: at.clientY },
      contextMenuSourceOf(at),
    );
    if (clicked === undefined || clicked === null) return;
    if (clicked === "unread") {
      markUnread();
      return;
    }
    if (clicked === "mute" || clicked === "unmute") {
      toggleMute();
      return;
    }
    togglePin();
  };
  const openPinMenu = !hasActions
    ? undefined
    : (event: ReactMouseEvent) => {
        event.preventDefault();
        if (api !== undefined) void showMenu(event);
        else setMenuOpen(true);
      };
  const statusLabel =
    row.needsYou || props.status === undefined
      ? null
      : props.status === "stalled"
        ? `${KIN_THREAD_GROUP_COPY.stalled}.`
        : props.status === "covered"
          ? `${KIN_THREAD_GROUP_COPY.covered}.`
          : null;
  const fullLabel = [
    (chat.task === undefined ? "" : `${taskWord}: `) +
      (waiting === null ? label : `${label}, ${waiting}`),
    statusLabel,
  ]
    .filter((part) => part !== null)
    .join(" ");
  return (
    <li className="group/chat-row relative">
      <Link
        to="/kin/$environmentId/$orgId/$chatId"
        params={{ environmentId: props.environmentId, orgId: chat.orgId, chatId: chat.chatId }}
        {...(props.waitingMessageId ? { search: { message: props.waitingMessageId } } : {})}
        onContextMenu={openPinMenu}
        aria-label={fullLabel}
        aria-current={props.active ? "page" : undefined}
        data-active={props.active}
        // Previous and Next chat walk these rows in the order shown (`stepKinChat`).
        data-kin-chat-row=""
        onClick={props.onOpen}
        className="flex items-center gap-2.5 rounded-md px-2 py-2 outline-none ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset data-[active=true]:bg-sidebar-row-selected"
      >
        {chat.task === undefined ? (
          <KinAvatar avatar={view.avatar} />
        ) : (
          <KinTaskChatFace state={chat.task.state} />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-sm text-sidebar-foreground",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {view.title ?? <Skeleton className="h-3.5 w-1/2" aria-hidden />}
            </span>
            {props.pinned === true ? (
              <PinIcon aria-hidden className="size-3 shrink-0 text-sidebar-muted-foreground" />
            ) : null}
            {time === null ? null : (
              <SharedTooltipTrigger
                render={
                  <span className="shrink-0 text-xs text-sidebar-muted-foreground tabular-nums" />
                }
                label={time.date}
              >
                {time.words}
              </SharedTooltipTrigger>
            )}
          </span>
          <span className="flex items-center gap-1.5">
            {row.retired ? (
              <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
                {KIN_RETIRED_LABEL}
              </span>
            ) : waiting !== null ? (
              <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
                {waiting}
              </span>
            ) : draft !== null ? (
              <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
                <span className="font-medium text-destructive-foreground">
                  {`${messages(KIN_CHATS_DRAFT)}: `}
                </span>
                {draft}
              </span>
            ) : row.paused ? (
              <span className="min-w-0 flex-1 truncate text-xs text-sidebar-muted-foreground">
                {messages(KIN_PAUSED_CHAT.label)}
              </span>
            ) : row.working ? (
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-xs",
                  props.status === "stalled" ? "text-warning-foreground" : "text-info-foreground",
                )}
              >
                Working…
              </span>
            ) : (
              <span
                className={cn(
                  "min-w-0 flex-1 truncate text-xs",
                  unread ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
                )}
              >
                {row.author === null ? null : `${row.author}: `}
                {row.preview}
              </span>
            )}
            {view.muted ? (
              <BellOffIcon aria-hidden className="size-3 shrink-0 text-sidebar-muted-foreground" />
            ) : null}
            {props.status === "stalled" ? (
              <Badge size="sm" variant="warning">
                {KIN_THREAD_GROUP_COPY.stalled}
              </Badge>
            ) : null}
            {unread ? <Badge size="sm">{view.unread}</Badge> : null}
          </span>
          {row.company && props.me !== undefined ? (
            <KinRoomLine environmentId={props.environmentId} chat={chat} me={props.me} />
          ) : null}
        </span>
      </Link>
      {hasActions ? (
        <span
          className={cn(
            "absolute top-1.5 right-1.5 rounded-md bg-sidebar/90 opacity-0 transition-opacity group-hover/chat-row:opacity-100 group-focus-within/chat-row:opacity-100",
            menuOpen && "opacity-100",
          )}
        >
          <Menu open={menuOpen} onOpenChange={setMenuOpen}>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={messages(msg("Chat actions"))}
                />
              }
            >
              <EllipsisIcon className="size-3.5" />
            </MenuTrigger>
            <MenuPopup align="end">
              {pins ? (
                <MenuItem onClick={togglePin}>
                  {pinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
                  {pinned ? messages(msg("Unpin")) : messages(msg("Pin"))}
                </MenuItem>
              ) : null}
              {mutes ? (
                <MenuItem onClick={toggleMute}>
                  {view.muted ? (
                    <BellIcon className="size-3.5" />
                  ) : (
                    <BellOffIcon className="size-3.5" />
                  )}
                  {view.muted ? messages(msg("Unmute")) : messages(msg("Mute"))}
                </MenuItem>
              ) : null}
              {marksUnread ? (
                <MenuItem onClick={markUnread}>
                  <MailOpenIcon className="size-3.5" />
                  {messages(KIN_CHATS_UNREAD.mark)}
                </MenuItem>
              ) : null}
            </MenuPopup>
          </Menu>
        </span>
      ) : null}
    </li>
  );
}

/** Who is in the company chat, kept current by the members read its stream refreshes. */
function KinRoomLine(props: {
  readonly environmentId: EnvironmentId;
  readonly chat: KinChatSummary;
  readonly me: ReadonlySet<string>;
}) {
  const result = useAtomValue(
    kinClient.chatMembers({
      environmentId: props.environmentId,
      input: { chatId: props.chat.chatId },
    }),
  );
  const members = Option.getOrNull(AsyncResult.value(result))?.members;
  if (members === undefined) return null;
  return (
    <span className="truncate text-xs text-sidebar-muted-foreground">
      {kinRoomLine(members, props.me)}
    </span>
  );
}

/** An empty company starts with its first agent; the Chief of staff is offered filled in. */
function KinFirstAgent(props: { readonly target: KinLeadFormTarget }) {
  const canAddLead = useAtomValue(kinClient.leadCreate.permissionAtom(props.target.environmentId));
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>
          {canAddLead ? KIN_CHATS_EMPTY.firstAgent : KIN_TEAMMATE_WELCOME.title}
        </EmptyTitle>
        <EmptyDescription>
          {canAddLead ? KIN_CHATS_EMPTY.chiefPitch : KIN_TEAMMATE_WELCOME.detail}
        </EmptyDescription>
      </EmptyHeader>
      {canAddLead ? (
        <Button
          size="sm"
          onClick={() => openKinLeadForm({ ...props.target, suggested: KIN_CHIEF_OF_STAFF })}
        >
          <BotIcon />
          {KIN_CREATE_CHIEF_LABEL}
        </Button>
      ) : null}
    </Empty>
  );
}
