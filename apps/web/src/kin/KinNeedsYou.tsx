import {
  kinAttention,
  kinNeedsYouBeside,
  kinTasksAttention,
  kinTasksBlock,
  type KinAttentionOpen,
  type KinAttentionRow,
} from "@t3tools/client-runtime/kin/kinAttention";
import { selectKinInboxView } from "@t3tools/client-runtime/kin/kinInboxModel";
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
  type KinNeedsYouOpen,
  type KinNeedsYouRow,
} from "@t3tools/client-runtime/kin/kinWorkHome";
import type { KinAskId, KinRecord, KinRecordKey } from "@t3tools/contracts";
import type { KinWorkNames } from "@t3tools/client-runtime/kin/kinWork";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { BanknoteIcon, CircleAlertIcon, CircleCheckIcon, type LucideIcon } from "lucide-react";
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
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { useAtomCommand } from "../state/use-atom-command";
import { kinClient } from "./kinClient";
import { cn } from "../lib/utils";
import {
  KinAttentionHandled,
  KinAttentionItem,
  kinAttentionNames,
  KinAttentionNotListed,
} from "./KinAttention";
import { KinAskDialog } from "./KinWaitingAsk";
import { KinWaitsForFolds } from "./KinWaitsFor";
import { KinWorkSection } from "./KinWorkParts";
import {
  useKinAttention,
  useKinAttentionHandle,
  useKinInboxShown,
  useKinOpen,
} from "./useKinAttention";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import { useNowMinuteMs } from "./useKinClock";
import { useKinHostAt, useKinInbox } from "./useKinHost";
import { kinListsOf, useKinLists, useKinMoneySummary } from "./useKinMoney";
import type { KinWorkDirectory, KinWorkTarget } from "./useKinWork";

const ICON: Record<KinNeedsYouRow["kind"], LucideIcon> = {
  task: CircleCheckIcon,
  money: BanknoteIcon,
  waiting: CircleAlertIcon,
};

/** Where a Needs-you row goes: the task over the list, a list, Money, or a chat. */
export interface KinNeedsYouGo {
  readonly onOpenTask: (key: KinRecordKey) => void;
  readonly onOpenList: (open: KinListOpen) => void;
  readonly onOpenMoney: () => void;
}

/**
 * What needs attention and what needs you, read for one screen: the host's open list where it
 * streams one, in its order. Else, as composed here: the attention rows, then your late tasks,
 * what clients owe past due, what an agent waits on you for, and your tasks today. Null while
 * `mine` is (still loading, or not asked for: then nothing is read), or the list is.
 */
function useKinNeedsRows(
  props: KinWorkTarget & { readonly names: KinWorkNames },
  mine: ReadonlyArray<KinRecord> | null,
) {
  const { environmentId, orgId, names } = props;
  const asked = mine !== null;
  const now = new Date(useNowMinuteMs());
  const money = useKinMoneySummary(props, { enabled: asked });
  const lists = useKinLists(props, { enabled: asked });
  const held = useKinInbox();
  const inbox = { ...held, state: useKinInboxShown(held.state, props) };
  const open = useKinOpen(asked ? props : null);
  const [expanded, setExpanded] = useState(false);
  // The first page until See all; then everything, the page standing in until it arrives. With
  // the open list these give only what was handled or set aside, which isn't in it.
  const pagedRead = useKinAttention(props, asked, true);
  const fullRead = useKinAttention(props, asked && expanded);
  const attentionRead = expanded && fullRead !== null ? fullRead : pagedRead;
  const handler = useKinAttentionHandle(props);
  if (mine === null || open === null) return null;
  const attentionNames = kinAttentionNames(names);
  const attention = kinAttention(attentionRead, {
    scope: { type: "all" },
    names: attentionNames,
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
  return {
    attention: split.rows,
    needs,
    // What waits on someone else the viewer may see, to look at only: a co-owner's view of the owner's.
    waitsFor: (inboxView?.waitsFor ?? []).flatMap((group) => {
      const items = group.items.filter((item) => item.orgId === orgId);
      return items.length === 0 ? [] : [{ ...group, items }];
    }),
    chats: ready?.inbox.value.chats ?? [],
    inboxDirectory: kinDirectory(inbox.host),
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
  };
}

/**
 * The wide window's top with no chat open: what needs you today, your own tasks included. For a
 * teammate that is what is on them.
 */
export function KinNeedsYou(
  props: KinWorkTarget &
    KinNeedsYouGo & {
      readonly directory: KinWorkDirectory;
      /** Your open tasks due by the end of today; null until read. */
      readonly mine: ReadonlyArray<KinRecord> | null;
    },
) {
  const read = useKinNeedsRows({ ...props, names: props.directory.names }, props.mine);
  const pane = kinNeedsPane(useKinOwnerLevel(props.environmentId));
  if (read === null) return null;
  const cut = kinTasksBlock({
    ownerLevel: true,
    onMe: new Set(),
    attention: read.attention,
    needs: read.needs,
    hidden: read.hidden,
    handled: read.handled.length + read.asides.length,
    expanded: read.expanded,
  });
  return (
    <KinNeedsBlock
      {...props}
      {...read}
      attention={cut?.attention ?? []}
      needs={cut?.needs ?? []}
      title={pane.title}
      total={cut?.total ?? 0}
      more={cut?.more ?? false}
      empty={pane.empty}
    />
  );
}

function KinNeedsBlock(
  props: KinWorkTarget &
    KinNeedsYouGo &
    NonNullable<ReturnType<typeof useKinNeedsRows>> & {
      readonly title: string;
      readonly total: number;
      readonly more: boolean;
      /** What an empty block says; null where it never shows empty. */
      readonly empty: string | null;
    },
) {
  const { environmentId, orgId, handler, expanded, setExpanded, total } = props;
  const navigate = useNavigate();
  const [ask, setAsk] = useState<KinAskId | null>(null);
  const rows: ReadonlyArray<KinNeedsYouRow> = props.needs;
  const attentionRows: ReadonlyArray<KinAttentionRow> = props.attention;
  const openAttention = (to: KinAttentionOpen) => {
    if (to.type === "record") props.onOpenTask(to.key);
    else if (to.type === "money") props.onOpenMoney();
  };
  const open = (to: KinNeedsYouOpen) => {
    if (to.type === "task") props.onOpenTask(to.key);
    else if (to.type === "list") props.onOpenList(to.open);
    else if (to.type === "money") props.onOpenMoney();
    else if (to.type === "ask") setAsk(to.askId);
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
          onClick={() => open(row.open)}
          className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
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
  const seeAll = !props.more ? null : (
    <Button size="xs" variant="ghost" onClick={() => setExpanded(!expanded)}>
      {expanded ? KIN_WORK_HOME.seeFewer : KIN_WORK_HOME.seeAll(total)}
    </Button>
  );
  const doneRef = useRef<HTMLParagraphElement>(null);
  const dismissAll = useKinDismissAll(props, doneRef);
  // One question has its own Dismiss on its card; two or more can go at once.
  const offerDismiss = dismissAll.allowed && props.questions >= 2;
  const action =
    !offerDismiss && seeAll === null ? undefined : (
      <div className="flex items-center gap-1">
        {offerDismiss ? (
          <Button size="xs" variant="ghost" disabled={dismissAll.offline} onClick={dismissAll.ask}>
            {dismissAll.m(KIN_DISMISS_ALL.action)}
          </Button>
        ) : null}
        {seeAll}
      </div>
    );
  return (
    <KinWorkSection title={props.title} action={action}>
      {shown.length === 0 && shownAttention.length === 0 && total === 0 ? (
        props.empty === null ? null : (
          <p className="px-2 text-sm text-muted-foreground">{props.empty}</p>
        )
      ) : (
        <ul className="flex flex-col">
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
      {total === 0 ? null : (
        <KinAttentionNotListed lines={props.notListed} onOpen={openAttention} />
      )}
      <KinWaitsForFolds
        groups={props.waitsFor}
        chats={props.chats}
        directory={props.inboxDirectory}
      />
      {ask === null ? null : (
        <KinAskDialog
          askId={ask}
          environmentId={environmentId}
          orgId={orgId}
          viewerPersonId={props.viewerPersonId}
          label={
            rows.find((row) => row.open.type === "ask" && row.open.askId === ask)?.detail ?? ""
          }
          open
          onOpenChange={(open) => {
            if (!open) setAsk(null);
          }}
        />
      )}
      <KinAttentionHandled rows={props.handled} asides={props.asides} handler={handler} />
      {/* Kept mounted: it announces the result and takes focus once the dialog closes on it. */}
      <p
        ref={doneRef}
        role="status"
        tabIndex={-1}
        className="px-2 text-xs text-muted-foreground outline-none empty:hidden"
      >
        {dismissAll.done}
      </p>
      <KinDismissAllDialog
        m={dismissAll.m}
        asking={dismissAll.asking}
        busy={dismissAll.busy}
        offline={dismissAll.offline}
        problem={dismissAll.problem}
        finalFocus={dismissAll.finalFocus}
        close={dismissAll.close}
        confirm={dismissAll.confirm}
        questions={props.questions}
      />
      {handler.problem === null ? null : (
        <p role="alert" className="px-2 text-xs text-destructive-foreground">
          {handler.problem}
        </p>
      )}
    </KinWorkSection>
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
) {
  const m = useMessages();
  const dismiss = useAtomCommand(kinClient.asksDismissAll, { reportFailure: false });
  const allowed = useAtomValue(kinClient.asksDismissAll.permissionAtom(target.environmentId));
  const offline = kinHostLink(useKinHostAt(target.environmentId)) === "offline";
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const succeeded = useRef(false);
  return {
    m,
    allowed,
    offline,
    asking,
    busy,
    problem,
    done,
    finalFocus: () => (succeeded.current ? doneRef.current : true),
    ask: () => {
      succeeded.current = false;
      setProblem(null);
      setDone(null);
      setAsking(true);
    },
    close: () => {
      if (!busy) setAsking(false);
    },
    confirm: async () => {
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
    "m" | "asking" | "busy" | "offline" | "problem" | "finalFocus" | "close" | "confirm"
  > & { readonly questions: number },
) {
  const { m } = props;
  // A refusal can't change by pressing again; only Cancel is left then.
  const canPress = props.problem === null || props.problem.retry;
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
        {props.problem === null ? null : (
          <p role="alert" className="px-6 text-sm text-destructive-foreground">
            {props.problem.text}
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
