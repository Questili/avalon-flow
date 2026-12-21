import { KIN_HOST_OFFLINE, KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinReachableMainAgent } from "@t3tools/client-runtime/kin/kinAskRecord";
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
  KIN_WAITS_FOR_STALLED_MS,
  KIN_WAITING_TITLE,
  kinChatWaitingMessage,
  selectKinInboxView,
  type KinInboxView,
  type KinThreadStatus,
  type KinWaitsForGroup,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  kinDirectory,
  kinWaitingBannerView,
  kinWaitingRowView,
  type KinDirectory,
} from "@t3tools/client-runtime/kin/kinScreenState";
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
  KinPersonId,
  KinWaitingItem,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import {
  BellIcon,
  BellOffIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  BotIcon,
  EllipsisIcon,
  InboxIcon,
  MailOpenIcon,
  PinIcon,
  PinOffIcon,
} from "lucide-react";
import { msg, useMessages } from "gt-react";
import { type MouseEvent as ReactMouseEvent, useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";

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
import { KIN_COMPOSER_ATTRIBUTE, KinLoadingLine } from "./KinPageLine";
import { KinWaitsForFolds } from "./KinWaitsFor";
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

const KinAskDialog = kinLazy(() =>
  import("./KinWaitingAsk").then((module) => ({ default: module.KinAskDialog })),
);
// The row's card opens the ask dialog from the same file: ready by then, it draws at once.
const KinWaitingAsk = kinLazy(() =>
  import("./KinWaitingAsk").then((module) => {
    void KinAskDialog.load();
    return { default: module.KinWaitingAsk };
  }),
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
const WAITING_OPEN_KEY = "kin:chats:waiting-open";
/** With this few waiting on you, they show without a click until the fold is closed by hand. */
const WAITING_OPEN_UP_TO = 3;
/** Null until the fold is opened or closed by hand. */
const WaitingOpenKept = Schema.NullOr(Schema.Boolean);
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
  const navigate = useNavigate();
  const openAgentChat = useKinOpenAgentChat();
  const settledLineId = useId();
  // The open chat's row is in sight until the fold is closed by hand.
  const showSettled =
    toggled ?? (open || sections.settled.some((row) => row.chat.chatId === props.openChatId));
  const chiefRow = sections.mainDesk[0] ?? null;
  const reachableChief = kinReachableMainAgent(leads);
  const canQuickDrop = chiefRow !== null || (reachableChief !== null && target !== null);
  const handleQuickDrop = () => {
    props.onOpen();
    if (chiefRow !== null) {
      void navigate({
        to: "/kin/$environmentId/$orgId/$chatId",
        params: {
          environmentId: props.environmentId,
          orgId: chiefRow.chat.orgId,
          chatId: chiefRow.chat.chatId,
        },
      }).then(() => {
        window.requestAnimationFrame(() => {
          document.querySelector<HTMLTextAreaElement>(`[${KIN_COMPOSER_ATTRIBUTE}]`)?.focus();
        });
      });
      return;
    }
    if (reachableChief !== null && target !== null) {
      void openAgentChat(target.environmentId, target.orgId, reachableChief.agentId).then(
        (problem) => {
          if (problem !== null) toastManager.add({ type: "error", title: problem });
        },
      );
    }
  };
  const showSectionHeaders = sections.mainDesk.length > 0 || sections.activeBreakouts.length > 0;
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
  const quickDropButton = canQuickDrop ? (
    <Button
      size="xs"
      variant="ghost"
      aria-label={m(KIN_CHATS_SECTIONS.quickDropLabel)}
      onClick={handleQuickDrop}
    >
      <InboxIcon className="size-3" />
      {m(KIN_CHATS_SECTIONS.quickDrop)}
    </Button>
  ) : null;
  return (
    <>
      {sections.mainDesk.length > 0 ? (
        <section aria-label={m(KIN_CHATS_SECTIONS.mainDesk)} className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-1 px-2 pt-1 pb-0.5">
            <span className="text-xs font-medium text-sidebar-muted-foreground">
              {m(KIN_CHATS_SECTIONS.mainDesk)}
            </span>
            {quickDropButton}
          </div>
          <ul className="flex flex-col gap-0.5">{sections.mainDesk.map(item)}</ul>
        </section>
      ) : quickDropButton !== null ? (
        <div className="flex items-center justify-end px-1 pt-0.5">{quickDropButton}</div>
      ) : null}
      {sections.activeBreakouts.length === 0 ? null : (
        <section
          aria-label={m(KIN_CHATS_SECTIONS.activeBreakouts)}
          className="mt-1 flex flex-col gap-0.5"
        >
          <span className="px-2 pt-1 pb-0.5 text-xs font-medium text-sidebar-muted-foreground">
            {m(KIN_CHATS_SECTIONS.activeBreakouts)}
          </span>
          <ul className="flex flex-col gap-0.5">{sections.activeBreakouts.map(item)}</ul>
        </section>
      )}
      {sections.teamChats.length === 0 ? null : (
        <section
          aria-label={m(KIN_CHATS_SECTIONS.teamChats)}
          className={cn("flex flex-col gap-0.5", showSectionHeaders && "mt-1")}
        >
          {showSectionHeaders ? (
            <span className="px-2 pt-1 pb-0.5 text-xs font-medium text-sidebar-muted-foreground">
              {m(KIN_CHATS_SECTIONS.teamChats)}
            </span>
          ) : null}
          <ul className="flex flex-col gap-0.5">{sections.teamChats.map(item)}</ul>
        </section>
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
          <p
            id={settledLineId}
            className="truncate px-2 pb-1 text-xs text-sidebar-muted-foreground"
          >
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

/**
 * What waits on the viewer, oldest first, each opening its chat. Then, folded, what waits on
 * someone else that the viewer may see, to look at only.
 */
export function KinWaiting(props: {
  /** The viewer's person in a company: who answers, which for an owner-level ask isn't the row's. */
  readonly meIn: (orgId: string) => KinPersonId | null;
  readonly waiting: ReadonlyArray<KinWaitingItem>;
  readonly waitsFor: ReadonlyArray<KinWaitsForGroup>;
  readonly chats: ReadonlyArray<KinChatSummary>;
  readonly directory: KinDirectory;
  readonly environmentId: EnvironmentId;
  readonly onReread: () => void;
}) {
  // As this browser last left it; until then a few show without a click.
  const [kept, setKept] = useLocalStorage(WAITING_OPEN_KEY, null, WaitingOpenKept);
  const [askCodeHere, setAskCodeHere] = useState(false);
  const [inPlace, setInPlace] = useState<KinWaitingItem | null>(null);
  const nowMs = useNowMinuteMs();
  const banner = kinWaitingBannerView(props.waiting, props.waitsFor, props.chats);
  const count = banner?.count ?? 0;
  const wanted = banner !== null && (kept ?? (count > 0 && count <= WAITING_OPEN_UP_TO));
  // The rows wait for their asks' code, as a click on the fold does below.
  const open = wanted && askCodeHere;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a fold that starts open fetches its asks' code from the network before it draws them
  useEffect(() => {
    if (!wanted || askCodeHere) return;
    let live = true;
    void KinWaitingAsk.load().then(() => {
      if (live) flushSync(() => setAskCodeHere(true));
    });
    return () => {
      live = false;
    };
  }, [wanted, askCodeHere]);
  if (banner === null) return null;
  return (
    <div className="mb-1 flex flex-col">
      <Button
        variant="ghost"
        size="sm-multiline"
        aria-expanded={open}
        aria-label={banner.accessibilityLabel}
        className="justify-start"
        // Its asks' code first, then the rows in one synchronous update, as a click would: drawn
        // while the code arrives or on a deferred update, an ask is read from the host twice.
        onClick={() =>
          open
            ? setKept(false)
            : void KinWaitingAsk.load().then(() =>
                flushSync(() => {
                  setAskCodeHere(true);
                  setKept(true);
                }),
              )
        }
      >
        {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        <span className="flex min-w-0 flex-1 flex-col items-start text-start">
          <span className="font-medium">{KIN_WAITING_TITLE}</span>
          {banner.summary === "" ? null : (
            <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
              {banner.summary}
            </span>
          )}
        </span>
        {banner.count === 0 ? null : <Badge size="sm">{banner.count}</Badge>}
      </Button>
      {open ? (
        <ul className="flex flex-col p-1">
          {props.waiting.map((item) => {
            const row = kinWaitingRowView(item, props.chats, props.directory.agentNames);
            const hasWaitingAsk =
              row.asking === null && item.ask !== undefined && item.widgetId !== null;
            const body = (
              <>
                <span className="text-xs font-medium text-foreground">
                  {row.label} · {row.chatTitle}
                </span>
                {row.text === null && !row.opensChat ? null : (
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {row.text ?? KIN_CHAT_COPY.openChatWith(row.chatTitle)}
                  </span>
                )}
                {row.excerpt === null ? null : (
                  <span className="line-clamp-3 whitespace-pre-line text-xs text-foreground">
                    {row.excerpt}
                  </span>
                )}
                {row.asking === null ? null : (
                  <span className="text-xs text-muted-foreground">{row.asking}</span>
                )}
              </>
            );
            return (
              <li key={item.waitingId}>
                {row.opensChat ? (
                  <Link
                    to="/kin/$environmentId/$orgId/$chatId"
                    params={{
                      environmentId: props.environmentId,
                      orgId: item.orgId,
                      chatId: item.chatId,
                    }}
                    search={item.messageId === null ? {} : { message: item.messageId }}
                    className="flex flex-col gap-0.5 rounded-md px-2 py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {body}
                  </Link>
                ) : item.askId === undefined ? (
                  <div className="flex flex-col gap-0.5 px-2 py-1.5">{body}</div>
                ) : (
                  // A co-owner's owner-level ask lives in the owner's chat: its card opens here.
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    onClick={() => setInPlace(item)}
                    className="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    {body}
                  </button>
                )}
                {hasWaitingAsk ? (
                  <KinLazy fallback={<KinLoadingLine />}>
                    <KinWaitingAsk
                      nowMs={nowMs}
                      item={item}
                      viewerPersonId={props.meIn(item.orgId)}
                      environmentId={props.environmentId}
                      chats={props.chats}
                      onReread={props.onReread}
                    />
                  </KinLazy>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {open && props.waitsFor.length > 0 ? (
        <KinWaitingOthersFolds
          groups={props.waitsFor}
          chats={props.chats}
          directory={props.directory}
          nowMs={nowMs}
        />
      ) : null}
      {inPlace?.askId === undefined ? null : (
        <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setInPlace(null)}>
          <KinAskDialog
            askId={inPlace.askId}
            environmentId={props.environmentId}
            orgId={inPlace.orgId}
            viewerPersonId={props.meIn(inPlace.orgId)}
            chats={props.chats}
            label={
              inPlace.question ??
              kinWaitingRowView(inPlace, props.chats, props.directory.agentNames).label
            }
            open
            onOpenChange={(next) => {
              if (!next) setInPlace(null);
            }}
          />
        </KinLazy>
      )}
    </div>
  );
}

/** Teammate items inside the Waiting fold, with stalled groups elevated above covered ones. */
function KinWaitingOthersFolds(props: {
  readonly groups: ReadonlyArray<KinWaitsForGroup>;
  readonly chats: ReadonlyArray<KinChatSummary>;
  readonly directory: KinDirectory;
  readonly nowMs: number;
}) {
  const isGroupStalled = (group: KinWaitsForGroup) =>
    group.items.some((item) => {
      const createdAt = Date.parse(item.createdAt);
      return !Number.isNaN(createdAt) && props.nowMs - createdAt >= KIN_WAITS_FOR_STALLED_MS;
    });
  const ordered = [...props.groups].sort(
    (a, b) => Number(isGroupStalled(b)) - Number(isGroupStalled(a)),
  );
  const anyStalled = ordered.some(isGroupStalled);
  return (
    <div className="mt-1 flex flex-col">
      <div className="flex items-center gap-2 px-2 py-0.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-sidebar-muted-foreground">
          {KIN_THREAD_GROUP_COPY.waitingOnOthers}
        </span>
        {anyStalled ? (
          <Badge size="sm" variant="warning">
            {KIN_THREAD_GROUP_COPY.stalled}
          </Badge>
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-sidebar-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-sidebar-muted-foreground/60" />
            {KIN_THREAD_GROUP_COPY.covered}
          </span>
        )}
      </div>
      <KinWaitsForFolds groups={ordered} chats={props.chats} directory={props.directory} />
    </div>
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
