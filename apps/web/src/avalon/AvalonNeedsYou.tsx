import {
  avalonAttention,
  avalonNeedsYouBeside,
  avalonTasksAttention,
  avalonTasksBlock,
  type AvalonAttentionOpen,
  type AvalonAttentionRow,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  avalonReadFirst,
  type AvalonReadState,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonChatListGroups,
  avalonChatListRows,
  type AvalonChatListRow,
} from "@t3tools/client-runtime/avalon/avalonChatListRows";
import {
  AVALON_THREAD_GROUP_COPY,
  AVALON_WAITS_FOR_STALLED_MS,
  selectAvalonInboxView,
  type AvalonWaitsForGroup,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { AVALON_PAUSED_CHAT } from "@t3tools/client-runtime/avalon/avalonPausedChat";
import type { AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonOpenNeeds } from "@t3tools/client-runtime/avalon/avalonOpenList";
import { avalonDirectory, avalonMeIn } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AVALON_READ_COPY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_DISMISS_ALL,
  AVALON_WORK_HOME,
  avalonDismissAllDone,
  avalonDismissAllProblem,
  avalonNeedsPane,
  avalonNeedsYou,
  type AvalonNeedsYouRow,
} from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type { AvalonAskId, AvalonRecordKey } from "@t3tools/contracts";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  BanknoteIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  type LucideIcon,
} from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { useAtomCommand } from "../state/use-atom-command";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { cn } from "../lib/utils";
import {
  AvalonAttentionHandled,
  AvalonAttentionItem,
  avalonAttentionNames,
  AvalonAttentionNotListed,
} from "./AvalonAttention";
import { avalonLazy, AvalonLazy } from "./AvalonLazy";
import { AvalonLoadingLine } from "./AvalonPageLine";
import { AvalonWaitsForFolds } from "./AvalonWaitsFor";
import { AvalonReadProblem } from "./AvalonReadProblem";
import { SPACE_RAISED, SPACE_ROW_STATES, SpaceHeading } from "./space/surfaces";
import {
  useAvalonAttentionHandle,
  useAvalonAttentionRead,
  useAvalonInboxShown,
  useAvalonOpenRead,
} from "./useAvalonAttention";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonHostAt, useAvalonInbox } from "./useAvalonHost";
import { pressAvalonTask, useAvalonOpenTaskRow } from "./avalonNextCode";
import { avalonListsOf, useAvalonLists, useAvalonMoneySummary } from "./useAvalonMoney";
import type { useAvalonMyDueTasks } from "./useAvalonPlaces";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";

/** Your open tasks due today as `useAvalonMyDueTasks` reads them. */
type AvalonDueRead = ReturnType<typeof useAvalonMyDueTasks>;
/** Work's own read, which the rest waits on. */
interface AvalonNeedsWork {
  readonly state: AvalonReadState;
  readonly retry: () => void;
}
const WORK_READY: AvalonNeedsWork = { state: { _tag: "ready" }, retry: () => {} };

const AvalonAskDialog = avalonLazy(() =>
  import("./AvalonWaitingAsk").then((module) => ({ default: module.AvalonAskDialog })),
);

const ICON: Record<AvalonNeedsYouRow["kind"], LucideIcon> = {
  task: CircleCheckIcon,
  money: BanknoteIcon,
  waiting: CircleAlertIcon,
  space: ClockIcon,
};

/** Where a Needs-you row goes: the task over the list, a list, Money, or a chat. */
export interface AvalonNeedsYouGo {
  readonly onOpenTask: (key: AvalonRecordKey) => void;
  readonly onOpenList: (open: AvalonListOpen) => void;
  /** `look` for the row that counts what Money wants looked at; a goal or what's owed opens Money. */
  readonly onOpenMoney: (look: boolean) => void;
}

/**
 * What needs attention and what needs you: the host's open list where it streams one, else the
 * attention rows, your late tasks, what clients owe, what an agent waits on you for, your tasks
 * today. `rows` is null until your tasks, the open list and attention are read; `problem` says
 * where those reads stand, with a Try again for the ones that didn't come back.
 */
function useAvalonNeedsRows(
  props: AvalonWorkTarget & { readonly names: AvalonWorkNames },
  due: AvalonDueRead,
  work: AvalonNeedsWork,
) {
  const { environmentId, orgId, names } = props;
  const mine = due.records;
  const asked = mine !== null;
  const now = new Date(useNowMinuteMs());
  const money = useAvalonMoneySummary(props, { enabled: asked });
  const lists = useAvalonLists(props, { enabled: asked });
  const held = useAvalonInbox();
  const inbox = { ...held, state: useAvalonInboxShown(held.state, props) };
  const openRead = useAvalonOpenRead(asked ? props : null);
  const open = openRead.value;
  const [expanded, setExpanded] = useState(false);
  // The first page until See all; then everything, the page standing in until it arrives. With
  // the open list these give only what was handled or set aside, which isn't in it.
  const paged = useAvalonAttentionRead(props, asked, true);
  const full = useAvalonAttentionRead(props, asked && expanded);
  const attentionRead = expanded && full.value !== null ? full.value : paged.value;
  const handler = useAvalonAttentionHandle(props);
  const reads = [work, due, openRead, paged];
  const problem = {
    state: avalonReadFirst(reads.map((read) => read.state)),
    retry: () => {
      for (const read of reads) if (read.state._tag !== "ready") read.retry();
    },
  };
  // Reads some rows come from: until they are in, the list may be missing rows. Money kept from
  // this viewer on purpose is no gap.
  const sides = [
    { state: money.state._tag === "refused" ? READY : money.state, retry: money.refresh },
    { state: lists.state._tag === "refused" ? READY : lists.state, retry: lists.refresh },
    { state: avalonNeedsInboxState(inbox.state, environmentId), retry: held.retry },
  ];
  const part = {
    state: avalonReadFirst(sides.map((read) => read.state)),
    retry: () => {
      for (const read of sides) if (read.state._tag !== "ready") read.retry();
    },
  };
  // See all asked for the whole list; until it comes, the first page stands in and says so.
  const rest = expanded && full.value === null ? { state: full.state, retry: full.retry } : null;
  if (mine === null || open === null || attentionRead === null) return { problem, rows: null };
  const attentionNames = avalonAttentionNames(names);
  const attention = avalonAttention(attentionRead, {
    scope: { type: "all" },
    names: attentionNames,
    zone: names.zone,
    now,
  });
  const ready =
    inbox.state._tag === "ready" && inbox.state.environmentId === environmentId
      ? inbox.state
      : null;
  const inboxView = ready === null ? null : selectAvalonInboxView(ready.inbox.value);
  const before = avalonNeedsYou({
    mine,
    // Where the host keeps money from this viewer, nothing owed shows here either.
    money: money.state._tag === "ready" ? money.state.value : null,
    lists: avalonListsOf(lists),
    waiting: inboxView === null ? [] : inboxView.waiting.filter((item) => item.orgId === orgId),
    chats: ready?.inbox.value.chats ?? [],
    agentNames: avalonDirectory(inbox.host).agentNames,
    names,
    now,
  });
  const listed =
    open === undefined
      ? null
      : avalonOpenNeeds(open, {
          owed: before.find((row) => row.id === "money:overdue") ?? null,
          chats: ready?.inbox.value.chats ?? [],
          agentNames: avalonDirectory(inbox.host).agentNames,
          names,
          now,
        });
  const listedOpen =
    listed === null
      ? null
      : avalonAttention(listed.facts, { scope: { type: "all" }, names: attentionNames, now }).open;
  // Money's own rows live on Money; here they are one row that opens it.
  const split =
    listedOpen === null
      ? avalonTasksAttention(attention.open, attentionRead)
      : avalonTasksAttention(listedOpen);
  const needs: ReadonlyArray<AvalonNeedsYouRow> = [
    ...(split.moneyRow === null ? [] : [split.moneyRow]),
    ...(listed === null ? avalonNeedsYouBeside(before, attention, attentionRead) : listed.needs),
  ];
  const inboxDirectory = avalonDirectory(inbox.host);
  const orgWaitsFor = (inboxView?.waitsFor ?? []).flatMap((group) => {
    const items = group.items.filter((item) => item.orgId === orgId);
    return items.length === 0 ? [] : [{ ...group, items }];
  });
  const nowMs = now.getTime();
  const isWaitsForStalled = (group: AvalonWaitsForGroup) =>
    group.items.some((item) => {
      const createdAt = Date.parse(item.createdAt);
      return !Number.isNaN(createdAt) && nowMs - createdAt >= AVALON_WAITS_FOR_STALLED_MS;
    });
  const orderedWaitsFor = [...orgWaitsFor].sort(
    (a, b) => Number(isWaitsForStalled(b)) - Number(isWaitsForStalled(a)),
  );
  const orgInboxView =
    inboxView === null
      ? null
      : {
          ...inboxView,
          rows: inboxView.rows.filter((row) => row.chat.orgId === orgId),
          waiting: inboxView.waiting.filter((item) => item.orgId === orgId),
          waitsFor: orderedWaitsFor,
        };
  const chatGroups =
    orgInboxView === null
      ? null
      : avalonChatListGroups(avalonChatListRows(orgInboxView, inboxDirectory), orgInboxView, nowMs);
  const waitingOnOthers: ReadonlyArray<{
    readonly row: AvalonChatListRow;
    readonly status: "stalled" | "covered";
  }> =
    chatGroups === null
      ? []
      : chatGroups.waitingOnOthers.flatMap((row) => {
          const status = chatGroups.statuses.get(row);
          return status === "stalled" || status === "covered" ? [{ row, status }] : [];
        });
  return {
    problem,
    rows: {
      attention: split.rows,
      needs,
      // Active/delegated chats waiting on agents or teammates, with stalled elevated above covered.
      waitingOnOthers,
      // What waits on someone else the viewer may see, to look at only: a co-owner's view of the owner's.
      waitsFor: orderedWaitsFor,
      chats: ready?.inbox.value.chats ?? [],
      inboxDirectory,
      // Who answers an ask opened here: the viewer, not always the row's person.
      viewerPersonId: avalonMeIn(inbox.host, orgId),
      // The questions Dismiss all would take: the viewer's own, not what waits on someone else.
      questions: (inboxView?.waiting ?? []).filter(
        (item) =>
          item.orgId === orgId &&
          item.reason === "question" &&
          item.personId === avalonMeIn(inbox.host, orgId),
      ).length,
      hidden: listed === null ? split.hidden : listed.hidden,
      handled: attention.handled,
      asides: attention.asides,
      notListed: attention.more,
      handler,
      expanded,
      setExpanded,
      part,
      rest,
    },
  };
}

const READY: AvalonReadState = { _tag: "ready" };

/** The inbox as one more read rows come from: its failure is a gap, the host's own gates aren't. */
function avalonNeedsInboxState(
  state: ReturnType<typeof useAvalonInbox>["state"],
  environmentId: AvalonWorkTarget["environmentId"],
): AvalonReadState {
  if (state._tag === "ready")
    return state.environmentId === environmentId ? READY : { _tag: "loading" };
  if (state._tag === "loading" || state._tag === "offline") return state;
  if (state._tag === "error") return { _tag: "failed" };
  return READY;
}

/**
 * The wide window's top with no chat open: what needs you today, your own tasks included. For a
 * teammate that is what is on them.
 */
export function AvalonNeedsYou(
  props: AvalonWorkTarget &
    AvalonNeedsYouGo & {
      readonly directory: AvalonWorkDirectory;
      /** Your open tasks due by the end of today. */
      readonly mine: AvalonDueRead;
      /** Work's read where the screen waits on it too; ready when not given. */
      readonly work?: AvalonNeedsWork;
    },
) {
  const { problem, rows: read } = useAvalonNeedsRows(
    { ...props, names: props.directory.names },
    props.mine,
    props.work ?? WORK_READY,
  );
  const pane = avalonNeedsPane(useAvalonOwnerLevel(props.environmentId), useMessages());
  const cut =
    read === null
      ? null
      : avalonTasksBlock({
          ownerLevel: true,
          onMe: new Set(),
          attention: read.attention,
          needs: read.needs,
          hidden: read.hidden,
          handled: read.handled.length + read.asides.length,
          expanded: read.expanded,
        });
  const seeAll =
    read === null || !(cut?.more ?? false) ? undefined : (
      <Button
        size="xs-multiline"
        variant="ghost"
        className="max-w-full"
        onClick={() => read.setExpanded(!read.expanded)}
      >
        {read.expanded ? AVALON_WORK_HOME.seeFewer : AVALON_WORK_HOME.seeAll(cut?.total ?? 0)}
      </Button>
    );
  const section = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const questions = read?.questions ?? 0;
  const dismissAll = useAvalonDismissAll(props, doneRef, section);
  // One question has its own Dismiss on its card; two or more can go at once.
  const offerDismiss = dismissAll.allowed && questions >= 2;
  const action =
    !offerDismiss && seeAll === undefined ? undefined : (
      <div className="flex flex-wrap items-center justify-end gap-1">
        {offerDismiss ? (
          <Button
            size="xs-multiline"
            variant="ghost"
            className="max-w-full"
            onClick={dismissAll.ask}
          >
            {dismissAll.m(AVALON_DISMISS_ALL.action)}
          </Button>
        ) : null}
        {seeAll}
      </div>
    );
  // One frame from failure to rows, so focus Try again leaves there lands on the rows.
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading
        className="flex-wrap px-1"
        title={pane.title}
        {...(cut !== null && cut.total > 0 ? { count: cut.total } : {})}
        aside={action}
      />
      <AvalonReadProblem
        environmentId={props.environmentId}
        state={read === null ? problem.state : { _tag: "ready" }}
        words={{ what: pane.what, loading: pane.loading }}
        onRetry={problem.retry}
      >
        {read === null ? null : (
          <AvalonNeedsBlock
            {...props}
            {...read}
            attention={cut?.attention ?? []}
            needs={cut?.needs ?? []}
            total={cut?.total ?? 0}
            // Nothing here is only true once every read rows come from is in.
            empty={read.part.state._tag === "ready" ? pane.empty : null}
            gaps={
              <>
                {read.rest === null ? null : (
                  <AvalonReadProblem
                    environmentId={props.environmentId}
                    state={read.rest.state}
                    words={pane.rest}
                    onRetry={read.rest.retry}
                  />
                )}
                <AvalonReadProblem
                  environmentId={props.environmentId}
                  state={read.part.state}
                  words={pane.part}
                  onRetry={read.part.retry}
                />
              </>
            }
          />
        )}
      </AvalonReadProblem>
      {/* Kept mounted: it announces the result and takes focus once the dialog closes on it. */}
      <p
        ref={doneRef}
        role="status"
        tabIndex={-1}
        className="px-2 text-xs text-muted-foreground outline-none empty:hidden"
      >
        {dismissAll.done}
      </p>
      {/* Where Cancel returns when the button that opened the dialog has gone. */}
      <div ref={section} tabIndex={-1} aria-label={pane.title} className="sr-only" />
      <AvalonDismissAllDialog {...dismissAll} questions={questions} />
    </section>
  );
}

function AvalonNeedsBlock(
  props: AvalonWorkTarget &
    AvalonNeedsYouGo &
    NonNullable<ReturnType<typeof useAvalonNeedsRows>["rows"]> & {
      readonly total: number;
      /** What an empty block says; null where it never shows empty. */
      readonly empty: string | null;
      /** Where the list stands when some of it didn't come: under the rows. */
      readonly gaps: React.ReactNode;
    },
) {
  const { environmentId, orgId, handler, total } = props;
  const m = useMessages();
  const navigate = useNavigate();
  const [ask, setAsk] = useState<AvalonAskId | null>(null);
  const rows: ReadonlyArray<AvalonNeedsYouRow> = props.needs;
  const attentionRows: ReadonlyArray<AvalonAttentionRow> = props.attention;
  const openAttention = (to: AvalonAttentionOpen) => {
    if (to.type === "record") props.onOpenTask(to.key);
    else if (to.type === "money") props.onOpenMoney(false);
  };
  const openRow = useAvalonOpenTaskRow();
  const open = (row: AvalonNeedsYouRow) => {
    const to = row.open;
    if (to.type === "task") openRow(to.key, row.title, () => props.onOpenTask(to.key));
    else if (to.type === "list") props.onOpenList(to.open);
    else if (to.type === "money") props.onOpenMoney(row.id === "attention:money");
    else if (to.type === "ask") setAsk(to.askId);
    else if (to.type === "space")
      void navigate({
        to: "/avalon/$environmentId/$orgId/engine/$space",
        params: { environmentId, orgId, space: to.space },
        search: { record: to.recordId },
      });
    else
      void navigate({
        to: "/avalon/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId, chatId: to.chatId },
        search: to.messageId === null ? {} : { message: to.messageId },
      });
  };
  // The rows come already cut to what shows (`avalonTasksBlock`); the money row leads.
  const lead = rows[0]?.id === "attention:money" ? 1 : 0;
  const shownAttention = attentionRows;
  const shown = rows;
  const needRow = (row: (typeof rows)[number]) => {
    const Icon = ICON[row.kind];
    return (
      <li key={row.id}>
        <button
          type="button"
          onPointerDown={row.open.type === "task" ? pressAvalonTask : undefined}
          onClick={() => open(row)}
          className={cn(
            "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start",
            SPACE_ROW_STATES,
          )}
        >
          <Icon
            aria-hidden
            className={cn(
              "mt-0.5 size-4 shrink-0",
              row.late ? "text-destructive-foreground" : "text-muted-foreground",
            )}
          />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm text-foreground">{row.title}</span>
            <span
              className={cn(
                "truncate text-xs",
                row.late ? "text-destructive-foreground" : "text-muted-foreground",
              )}
            >
              {row.detail}
            </span>
            {row.asking == null ? null : (
              <span className="text-xs text-muted-foreground">{row.asking}</span>
            )}
          </span>
        </button>
      </li>
    );
  };
  return (
    <>
      {shown.length === 0 && shownAttention.length === 0 && total === 0 ? (
        props.empty === null ? null : (
          <p className={cn("rounded-xl px-4 py-3 text-sm text-muted-foreground", SPACE_RAISED)}>
            {props.empty}
          </p>
        )
      ) : (
        <ul className={cn("flex flex-col gap-0.5 rounded-xl p-1", SPACE_RAISED)}>
          {shown.slice(0, lead).map(needRow)}
          {shownAttention.map((row) => (
            <AvalonAttentionItem
              key={row.id}
              environmentId={environmentId}
              orgId={orgId}
              row={row}
              handler={handler}
              onOpen={openAttention}
            />
          ))}
          {shown.slice(lead).map(needRow)}
        </ul>
      )}
      {props.gaps}
      {total === 0 ? null : (
        <AvalonAttentionNotListed lines={props.notListed} onOpen={openAttention} />
      )}
      {props.waitingOnOthers.length === 0 && props.waitsFor.length === 0 ? null : (
        <div className="flex flex-col gap-2 pt-2">
          <SpaceHeading
            className="px-1"
            title={AVALON_THREAD_GROUP_COPY.waitingOnOthers}
            count={
              props.waitingOnOthers.length +
              props.waitsFor.reduce((sum, g) => sum + g.items.length, 0)
            }
          />
          {props.waitingOnOthers.length === 0 ? null : (
            <ul className={cn("flex flex-col gap-0.5 rounded-xl p-1", SPACE_RAISED)}>
              {props.waitingOnOthers.map(({ row, status }) => {
                const stalled = status === "stalled";
                const subtitle = row.paused
                  ? m(AVALON_PAUSED_CHAT.label)
                  : row.working
                    ? "Working…"
                    : row.author === null
                      ? row.preview
                      : `${row.author}: ${row.preview}`;
                return (
                  <li key={row.chat.chatId}>
                    <button
                      type="button"
                      onClick={() =>
                        void navigate({
                          to: "/avalon/$environmentId/$orgId/$chatId",
                          params: { environmentId, orgId, chatId: row.chat.chatId },
                        })
                      }
                      className={cn(
                        "flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start",
                        SPACE_ROW_STATES,
                      )}
                    >
                      {stalled ? (
                        <CircleAlertIcon
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 text-warning-foreground"
                        />
                      ) : (
                        <ClockIcon
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        />
                      )}
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm text-foreground">
                          {row.view.title ?? row.chat.title}
                        </span>
                        <span
                          className={cn(
                            "truncate text-xs",
                            stalled && row.working
                              ? "text-warning-foreground"
                              : "text-muted-foreground",
                          )}
                        >
                          {subtitle}
                        </span>
                      </span>
                      {stalled ? (
                        <Badge size="sm" variant="warning">
                          {AVALON_THREAD_GROUP_COPY.stalled}
                        </Badge>
                      ) : (
                        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <span
                            aria-hidden
                            className="size-1.5 rounded-full bg-muted-foreground/60"
                          />
                          {AVALON_THREAD_GROUP_COPY.covered}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {props.waitsFor.length === 0 ? null : (
            <AvalonWaitsForFolds
              groups={props.waitsFor}
              chats={props.chats}
              directory={props.inboxDirectory}
            />
          )}
        </div>
      )}
      {ask === null ? null : (
        <AvalonLazy line fallback={<AvalonLoadingLine />} onDismiss={() => setAsk(null)}>
          <AvalonAskDialog
            askId={ask}
            environmentId={environmentId}
            orgId={orgId}
            viewerPersonId={props.viewerPersonId}
            chats={props.chats}
            label={
              rows.find((row) => row.open.type === "ask" && row.open.askId === ask)?.title ?? ""
            }
            open
            onOpenChange={(open) => {
              if (!open) setAsk(null);
            }}
          />
        </AvalonLazy>
      )}
      <AvalonAttentionHandled rows={props.handled} asides={props.asides} handler={handler} />
      {handler.problem === null ? null : (
        <p role="alert" className="px-2 text-xs text-destructive-foreground">
          {handler.problem}
        </p>
      )}
    </>
  );
}

/**
 * Dismiss all questions: asked first, then the host's own counts. The host takes what waits on
 * this person at the press, so the count shown is only what is open now.
 */
function useAvalonDismissAll(
  target: AvalonWorkTarget,
  /** Where focus goes once it worked: its rows, and the button, may be gone. */
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  /** Where Cancel returns when the button that opened it has gone. */
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const m = useMessages();
  const dismiss = useAtomCommand(avalonClient.asksDismissAll, { reportFailure: false });
  const permission = avalonClient.asksDismissAll.permissionAtom(target.environmentId);
  // Live: what this device may do can change while the dialog is open.
  const allowed = useAtomValue(permission);
  const offline = avalonHostLink(useAvalonHostAt(target.environmentId)) === "offline";
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const succeeded = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  return {
    m,
    allowed,
    offline,
    asking,
    busy,
    problem,
    done,
    finalFocus: () => {
      if (succeeded.current) return doneRef.current;
      const back = opener.current;
      return back !== null && back.isConnected ? back : sectionRef.current;
    },
    ask: (event: React.MouseEvent<HTMLElement>) => {
      opener.current = event.currentTarget;
      succeeded.current = false;
      setProblem(null);
      setDone(null);
      setAsking(true);
    },
    close: () => {
      if (!busy) setAsking(false);
    },
    confirm: async () => {
      // Checked again at the press: the button may have been offered before access changed.
      if (!appAtomRegistry.get(permission)) return;
      setBusy(true);
      setProblem(null);
      const result = await dismiss({
        environmentId: target.environmentId,
        input: { orgId: target.orgId },
      });
      setBusy(false);
      if (result._tag === "Success") {
        succeeded.current = true;
        setDone(avalonDismissAllDone(result.value, m));
        setAsking(false);
      } else setProblem(avalonDismissAllProblem(squashAtomCommandFailure(result), m));
    },
  };
}

function AvalonDismissAllDialog(
  props: Pick<
    ReturnType<typeof useAvalonDismissAll>,
    "m" | "allowed" | "asking" | "busy" | "offline" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  // Why Dismiss can't go now: access taken away while it was open, offline, or the host's answer.
  const why = !props.allowed
    ? { text: m(AVALON_DISMISS_ALL.refused), retry: false }
    : props.offline
      ? { text: m(AVALON_DISMISS_ALL.offline), retry: true }
      : props.problem;
  // A refusal can't change by pressing again; only Cancel is left then.
  const canPress = props.allowed && (props.problem === null || props.problem.retry);
  return (
    <AlertDialog
      open={props.asking}
      onOpenChange={(open) => {
        if (!open) props.close();
      }}
    >
      <AlertDialogPopup finalFocus={props.finalFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{m(AVALON_DISMISS_ALL.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {m(AVALON_DISMISS_ALL.open(props.questions))} {m(AVALON_DISMISS_ALL.detail)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {why === null ? null : (
          <p
            role="alert"
            className="px-6 text-center text-sm text-destructive-foreground sm:text-start"
          >
            {why.text}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={props.busy} />}>
            {m(AVALON_DISMISS_ALL.cancel)}
          </AlertDialogClose>
          {canPress ? (
            <Button
              variant="destructive"
              disabled={props.busy || props.offline}
              aria-busy={props.busy}
              onClick={() => void props.confirm()}
            >
              {props.busy ? <Spinner aria-hidden role="presentation" /> : null}
              {m(props.problem === null ? AVALON_DISMISS_ALL.dismiss : AVALON_READ_COPY.retry)}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
