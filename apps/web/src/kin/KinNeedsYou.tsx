import {
  kinAttention,
  kinNeedsYouBeside,
  kinTasksAttention,
  kinTasksBlock,
  type KinAttentionOpen,
  type KinAttentionRow,
} from "@t3tools/client-runtime/kin/kinAttention";
import { kinReadFirst, type KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinChatListGroups,
  kinChatListRows,
  type KinChatListRow,
} from "@t3tools/client-runtime/kin/kinChatListRows";
import {
  KIN_THREAD_GROUP_COPY,
  KIN_WAITS_FOR_STALLED_MS,
  selectKinInboxView,
  type KinWaitsForGroup,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import { KIN_PAUSED_CHAT } from "@t3tools/client-runtime/kin/kinPausedChat";
import type { KinListOpen } from "@t3tools/client-runtime/kin/kinMoney";
import { kinOpenNeeds } from "@t3tools/client-runtime/kin/kinOpenList";
import { kinDirectory, kinMeIn } from "@t3tools/client-runtime/kin/kinScreenState";
import { KIN_READ_COPY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  KIN_DISMISS_ALL,
  KIN_WORK_HOME,
  kinDismissAllDone,
  kinDismissAllProblem,
  kinNeedsPane,
  kinNeedsYou,
  type KinNeedsYouRow,
} from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinAskId, KinRecordKey } from "@t3tools/contracts";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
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
import { kinClient } from "./kinClient";
import { cn } from "../lib/utils";
import {
  KinAttentionHandled,
  KinAttentionItem,
  kinAttentionNames,
  KinAttentionNotListed,
} from "./KinAttention";
import { kinLazy, KinLazy } from "./KinLazy";
import { KinLoadingLine } from "./KinPageLine";
import { KinWaitsForFolds } from "./KinWaitsFor";
import { KinReadProblem } from "./KinReadProblem";
import { SPACE_RAISED, SPACE_ROW_STATES, SpaceHeading } from "./space/surfaces";
import {
  useKinAttentionHandle,
  useKinAttentionRead,
  useKinInboxShown,
  useKinOpenRead,
} from "./useKinAttention";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useNowMinuteMs } from "./useKinClock";
import { useKinHostAt, useKinInbox } from "./useKinHost";
import { pressKinTask, useKinOpenTaskRow } from "./kinNextCode";
import { kinListsOf, useKinLists, useKinMoneySummary } from "./useKinMoney";
import type { useKinMyDueTasks } from "./useKinPlaces";
import type { KinWorkDirectory, KinWorkTarget } from "./useKinWork";

/** Your open tasks due today as `useKinMyDueTasks` reads them. */
type KinDueRead = ReturnType<typeof useKinMyDueTasks>;
/** Work's own read, which the rest waits on. */
interface KinNeedsWork {
  readonly state: KinReadState;
  readonly retry: () => void;
}
const WORK_READY: KinNeedsWork = { state: { _tag: "ready" }, retry: () => {} };

const KinAskDialog = kinLazy(() =>
  import("./KinWaitingAsk").then((module) => ({ default: module.KinAskDialog })),
);

const ICON: Record<KinNeedsYouRow["kind"], LucideIcon> = {
  task: CircleCheckIcon,
  money: BanknoteIcon,
  waiting: CircleAlertIcon,
  space: ClockIcon,
};

/** Where a Needs-you row goes: the task over the list, a list, Money, or a chat. */
export interface KinNeedsYouGo {
  readonly onOpenTask: (key: KinRecordKey) => void;
  readonly onOpenList: (open: KinListOpen) => void;
  /** `look` for the row that counts what Money wants looked at; a goal or what's owed opens Money. */
  readonly onOpenMoney: (look: boolean) => void;
}

/**
 * What needs attention and what needs you: the host's open list where it streams one, else the
 * attention rows, your late tasks, what clients owe, what an agent waits on you for, your tasks
 * today. `rows` is null until your tasks, the open list and attention are read; `problem` says
 * where those reads stand, with a Try again for the ones that didn't come back.
 */
function useKinNeedsRows(
  props: KinWorkTarget & { readonly names: KinWorkNames },
  due: KinDueRead,
  work: KinNeedsWork,
) {
  const { environmentId, orgId, names } = props;
  const mine = due.records;
  const asked = mine !== null;
  const now = new Date(useNowMinuteMs());
  const money = useKinMoneySummary(props, { enabled: asked });
  const lists = useKinLists(props, { enabled: asked });
  const held = useKinInbox();
  const inbox = { ...held, state: useKinInboxShown(held.state, props) };
  const openRead = useKinOpenRead(asked ? props : null);
  const open = openRead.value;
  const [expanded, setExpanded] = useState(false);
  // The first page until See all; then everything, the page standing in until it arrives. With
  // the open list these give only what was handled or set aside, which isn't in it.
  const paged = useKinAttentionRead(props, asked, true);
  const full = useKinAttentionRead(props, asked && expanded);
  const attentionRead = expanded && full.value !== null ? full.value : paged.value;
  const handler = useKinAttentionHandle(props);
  const reads = [work, due, openRead, paged];
  const problem = {
    state: kinReadFirst(reads.map((read) => read.state)),
    retry: () => {
      for (const read of reads) if (read.state._tag !== "ready") read.retry();
    },
  };
  // Reads some rows come from: until they are in, the list may be missing rows. Money kept from
  // this viewer on purpose is no gap.
  const sides = [
    { state: money.state._tag === "refused" ? READY : money.state, retry: money.refresh },
    { state: lists.state._tag === "refused" ? READY : lists.state, retry: lists.refresh },
    { state: kinNeedsInboxState(inbox.state, environmentId), retry: held.retry },
  ];
  const part = {
    state: kinReadFirst(sides.map((read) => read.state)),
    retry: () => {
      for (const read of sides) if (read.state._tag !== "ready") read.retry();
    },
  };
  // See all asked for the whole list; until it comes, the first page stands in and says so.
  const rest = expanded && full.value === null ? { state: full.state, retry: full.retry } : null;
  if (mine === null || open === null || attentionRead === null) return { problem, rows: null };
  const attentionNames = kinAttentionNames(names);
  const attention = kinAttention(attentionRead, {
    scope: { type: "all" },
    names: attentionNames,
    zone: names.zone,
    now,
  });
  const ready =
    inbox.state._tag === "ready" && inbox.state.environmentId === environmentId
      ? inbox.state
      : null;
  const inboxView = ready === null ? null : selectKinInboxView(ready.inbox.value);
  const before = kinNeedsYou({
    mine,
    // Where the host keeps money from this viewer, nothing owed shows here either.
    money: money.state._tag === "ready" ? money.state.value : null,
    lists: kinListsOf(lists),
    waiting: inboxView === null ? [] : inboxView.waiting.filter((item) => item.orgId === orgId),
    chats: ready?.inbox.value.chats ?? [],
    agentNames: kinDirectory(inbox.host).agentNames,
    names,
    now,
  });
  const listed =
    open === undefined
      ? null
      : kinOpenNeeds(open, {
          owed: before.find((row) => row.id === "money:overdue") ?? null,
          chats: ready?.inbox.value.chats ?? [],
          agentNames: kinDirectory(inbox.host).agentNames,
          names,
          now,
        });
  const listedOpen =
    listed === null
      ? null
      : kinAttention(listed.facts, { scope: { type: "all" }, names: attentionNames, now }).open;
  // Money's own rows live on Money; here they are one row that opens it.
  const split =
    listedOpen === null
      ? kinTasksAttention(attention.open, attentionRead)
      : kinTasksAttention(listedOpen);
  const needs: ReadonlyArray<KinNeedsYouRow> = [
    ...(split.moneyRow === null ? [] : [split.moneyRow]),
    ...(listed === null ? kinNeedsYouBeside(before, attention, attentionRead) : listed.needs),
  ];
  const inboxDirectory = kinDirectory(inbox.host);
  const orgWaitsFor = (inboxView?.waitsFor ?? []).flatMap((group) => {
    const items = group.items.filter((item) => item.orgId === orgId);
    return items.length === 0 ? [] : [{ ...group, items }];
  });
  const nowMs = now.getTime();
  const isWaitsForStalled = (group: KinWaitsForGroup) =>
    group.items.some((item) => {
      const createdAt = Date.parse(item.createdAt);
      return !Number.isNaN(createdAt) && nowMs - createdAt >= KIN_WAITS_FOR_STALLED_MS;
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
      : kinChatListGroups(kinChatListRows(orgInboxView, inboxDirectory), orgInboxView, nowMs);
  const waitingOnOthers: ReadonlyArray<{
    readonly row: KinChatListRow;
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
      viewerPersonId: kinMeIn(inbox.host, orgId),
      // The questions Dismiss all would take: the viewer's own, not what waits on someone else.
      questions: (inboxView?.waiting ?? []).filter(
        (item) =>
          item.orgId === orgId &&
          item.reason === "question" &&
          item.personId === kinMeIn(inbox.host, orgId),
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

const READY: KinReadState = { _tag: "ready" };

/** The inbox as one more read rows come from: its failure is a gap, the host's own gates aren't. */
function kinNeedsInboxState(
  state: ReturnType<typeof useKinInbox>["state"],
  environmentId: KinWorkTarget["environmentId"],
): KinReadState {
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
export function KinNeedsYou(
  props: KinWorkTarget &
    KinNeedsYouGo & {
      readonly directory: KinWorkDirectory;
      /** Your open tasks due by the end of today. */
      readonly mine: KinDueRead;
      /** Work's read where the screen waits on it too; ready when not given. */
      readonly work?: KinNeedsWork;
    },
) {
  const { problem, rows: read } = useKinNeedsRows(
    { ...props, names: props.directory.names },
    props.mine,
    props.work ?? WORK_READY,
  );
  const pane = kinNeedsPane(useKinOwnerLevel(props.environmentId), useMessages());
  const cut =
    read === null
      ? null
      : kinTasksBlock({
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
        {read.expanded ? KIN_WORK_HOME.seeFewer : KIN_WORK_HOME.seeAll(cut?.total ?? 0)}
      </Button>
    );
  const section = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLParagraphElement>(null);
  const questions = read?.questions ?? 0;
  const dismissAll = useKinDismissAll(props, doneRef, section);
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
            {dismissAll.m(KIN_DISMISS_ALL.action)}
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
      <KinReadProblem
        environmentId={props.environmentId}
        state={read === null ? problem.state : { _tag: "ready" }}
        words={{ what: pane.what, loading: pane.loading }}
        onRetry={problem.retry}
      >
        {read === null ? null : (
          <KinNeedsBlock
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
                  <KinReadProblem
                    environmentId={props.environmentId}
                    state={read.rest.state}
                    words={pane.rest}
                    onRetry={read.rest.retry}
                  />
                )}
                <KinReadProblem
                  environmentId={props.environmentId}
                  state={read.part.state}
                  words={pane.part}
                  onRetry={read.part.retry}
                />
              </>
            }
          />
        )}
      </KinReadProblem>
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
      <KinDismissAllDialog {...dismissAll} questions={questions} />
    </section>
  );
}

function KinNeedsBlock(
  props: KinWorkTarget &
    KinNeedsYouGo &
    NonNullable<ReturnType<typeof useKinNeedsRows>["rows"]> & {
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
  const [ask, setAsk] = useState<KinAskId | null>(null);
  const rows: ReadonlyArray<KinNeedsYouRow> = props.needs;
  const attentionRows: ReadonlyArray<KinAttentionRow> = props.attention;
  const openAttention = (to: KinAttentionOpen) => {
    if (to.type === "record") props.onOpenTask(to.key);
    else if (to.type === "money") props.onOpenMoney(false);
  };
  const openRow = useKinOpenTaskRow();
  const open = (row: KinNeedsYouRow) => {
    const to = row.open;
    if (to.type === "task") openRow(to.key, row.title, () => props.onOpenTask(to.key));
    else if (to.type === "list") props.onOpenList(to.open);
    else if (to.type === "money") props.onOpenMoney(row.id === "attention:money");
    else if (to.type === "ask") setAsk(to.askId);
    else if (to.type === "space")
      void navigate({
        to: "/kin/$environmentId/$orgId/engine/$space",
        params: { environmentId, orgId, space: to.space },
        search: { record: to.recordId },
      });
    else
      void navigate({
        to: "/kin/$environmentId/$orgId/$chatId",
        params: { environmentId, orgId, chatId: to.chatId },
        search: to.messageId === null ? {} : { message: to.messageId },
      });
  };
  // The rows come already cut to what shows (`kinTasksBlock`); the money row leads.
  const lead = rows[0]?.id === "attention:money" ? 1 : 0;
  const shownAttention = attentionRows;
  const shown = rows;
  const needRow = (row: (typeof rows)[number]) => {
    const Icon = ICON[row.kind];
    return (
      <li key={row.id}>
        <button
          type="button"
          onPointerDown={row.open.type === "task" ? pressKinTask : undefined}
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
            <KinAttentionItem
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
        <KinAttentionNotListed lines={props.notListed} onOpen={openAttention} />
      )}
      {props.waitingOnOthers.length === 0 && props.waitsFor.length === 0 ? null : (
        <div className="flex flex-col gap-2 pt-2">
          <SpaceHeading
            className="px-1"
            title={KIN_THREAD_GROUP_COPY.waitingOnOthers}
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
                  ? m(KIN_PAUSED_CHAT.label)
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
                          to: "/kin/$environmentId/$orgId/$chatId",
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
                          {KIN_THREAD_GROUP_COPY.stalled}
                        </Badge>
                      ) : (
                        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <span
                            aria-hidden
                            className="size-1.5 rounded-full bg-muted-foreground/60"
                          />
                          {KIN_THREAD_GROUP_COPY.covered}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {props.waitsFor.length === 0 ? null : (
            <KinWaitsForFolds
              groups={props.waitsFor}
              chats={props.chats}
              directory={props.inboxDirectory}
            />
          )}
        </div>
      )}
      {ask === null ? null : (
        <KinLazy line fallback={<KinLoadingLine />} onDismiss={() => setAsk(null)}>
          <KinAskDialog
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
        </KinLazy>
      )}
      <KinAttentionHandled rows={props.handled} asides={props.asides} handler={handler} />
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
function useKinDismissAll(
  target: KinWorkTarget,
  /** Where focus goes once it worked: its rows, and the button, may be gone. */
  doneRef: React.RefObject<HTMLParagraphElement | null>,
  /** Where Cancel returns when the button that opened it has gone. */
  sectionRef: React.RefObject<HTMLDivElement | null>,
) {
  const m = useMessages();
  const dismiss = useAtomCommand(kinClient.asksDismissAll, { reportFailure: false });
  const permission = kinClient.asksDismissAll.permissionAtom(target.environmentId);
  // Live: what this device may do can change while the dialog is open.
  const allowed = useAtomValue(permission);
  const offline = kinHostLink(useKinHostAt(target.environmentId)) === "offline";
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
        setDone(kinDismissAllDone(result.value, m));
        setAsking(false);
      } else setProblem(kinDismissAllProblem(squashAtomCommandFailure(result), m));
    },
  };
}

function KinDismissAllDialog(
  props: Pick<
    ReturnType<typeof useKinDismissAll>,
    "m" | "allowed" | "asking" | "busy" | "offline" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  // Why Dismiss can't go now: access taken away while it was open, offline, or the host's answer.
  const why = !props.allowed
    ? { text: m(KIN_DISMISS_ALL.refused), retry: false }
    : props.offline
      ? { text: m(KIN_DISMISS_ALL.offline), retry: true }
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
          <AlertDialogTitle>{m(KIN_DISMISS_ALL.title)}</AlertDialogTitle>
          <AlertDialogDescription>
            {m(KIN_DISMISS_ALL.open(props.questions))} {m(KIN_DISMISS_ALL.detail)}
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
            {m(KIN_DISMISS_ALL.cancel)}
          </AlertDialogClose>
          {canPress ? (
            <Button
              variant="destructive"
              disabled={props.busy || props.offline}
              aria-busy={props.busy}
              onClick={() => void props.confirm()}
            >
              {props.busy ? <Spinner aria-hidden role="presentation" /> : null}
              {m(props.problem === null ? KIN_DISMISS_ALL.dismiss : KIN_READ_COPY.retry)}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
