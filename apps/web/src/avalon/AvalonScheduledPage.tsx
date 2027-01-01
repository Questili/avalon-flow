import { useAtomValue } from "@effect/atom-react";
import { AvalonWait } from "./AvalonWait";
import {
  AVALON_CHECK_INS,
  AVALON_WEEKDAYS,
  avalonCheckInTime,
} from "@t3tools/client-runtime/avalon/avalonCheckIns";
import { avalonHostLacksCall } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  AVALON_SCHEDULED,
  avalonScheduledAllowance,
  avalonScheduledCheckInId,
  avalonScheduledDeleteAsk,
  avalonScheduledDraft,
  avalonScheduledDraftProblem,
  avalonScheduledEditInput,
  avalonScheduledEmpty,
  avalonScheduledLine,
  avalonScheduledName,
  avalonScheduledListZone,
  avalonScheduledOffersEveryone,
  avalonScheduledPauseNoteShown,
  avalonScheduledRefusal,
  avalonScheduledRepeat,
  avalonScheduledResume,
  avalonScheduledSaid,
  avalonScheduledSaidShown,
  avalonScheduledSorted,
  avalonScheduledStatus,
  avalonScheduledWhen,
  avalonScheduledWithCheckIn,
  avalonScheduledZoneNote,
  type AvalonScheduledDraft,
  type AvalonScheduledSaid,
  type AvalonScheduledScope,
  type AvalonScheduledStatus,
} from "@t3tools/client-runtime/avalon/avalonScheduled";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { scheduledBehavior, scheduledOutcome } from "@t3tools/client-runtime/avalon/scheduledText";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonScheduledDetail,
  AvalonScheduledId,
  AvalonScheduledList,
  AvalonScheduledRow,
} from "@t3tools/contracts/avalonScheduled";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react";
import { ArrowLeftIcon, CalendarClockIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../components/ui/empty";
import { Input } from "../components/ui/input";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../components/ui/sheet";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonCheckInEditor, useAvalonCheckIns } from "./AvalonCheckIns";
import { avalonClient, refreshAvalonBriefs } from "./avalonClient";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonLoadFailed, AvalonWorkNotice, AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { SPACE_CANVAS } from "./space/surfaces";
import { AvalonBackToChat } from "./AvalonBackToChat";
import { AvalonPhoneBell } from "./AvalonPhoneBell";
import { useAvalonChatOpensIn } from "./useAvalonChatOpensIn";
import { useNowMinuteMs } from "./useAvalonClock";
import { avalonScheduled } from "./useAvalonScheduled";
import type { AvalonWorkTarget } from "./useAvalonWork";
import { useAvalonPageTitle } from "./avalonPageTitle";

const ROW =
  "flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

const STATUS_BADGE = {
  decides: "warning",
  paused: "warning",
  waits: "info",
  failed: "error",
} as const;

function StatusBadge(props: { readonly status: AvalonScheduledStatus }) {
  if (props.status === null) return null;
  return (
    <Badge size="sm" variant={STATUS_BADGE[props.status.tone]}>
      {props.status.text}
    </Badge>
  );
}

/**
 * Scheduled on the web: the reminders and repeating agent runs people set in chat, theirs and,
 * for owner level, everyone's, each with what the host lets this person do.
 */
export function AvalonScheduledPage(
  props: AvalonWorkTarget & {
    readonly scope: AvalonScheduledScope;
    readonly itemId: AvalonScheduledId | null;
    readonly onScope: (scope: AvalonScheduledScope) => void;
    readonly onOpen: (id: AvalonScheduledId | null) => void;
  },
) {
  const { environmentId, orgId, scope } = props;
  const m = useMessages();
  const gt = useGT();
  const wide = useMediaQuery("lg");
  const beside = useAvalonChatOpensIn(props) === "side" && wide;
  const fullPage = props.itemId !== null && !beside;
  const close = () => props.onOpen(null);
  const listAtom = avalonScheduled.list({ environmentId, input: { orgId, scope } });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  const now = useNowMinuteMs();
  const refresh = () => appAtomRegistry.refresh(listAtom);
  const offerEveryone = avalonScheduledOffersEveryone(listed, scope);
  const { upcoming, finished } = avalonScheduledSorted(listed?.items ?? []);
  const checkIns = useAvalonCheckIns(props);
  const [adding, setAdding] = useState(false);
  useAvalonPageTitle(m(AVALON_SCHEDULED.title));

  const header = (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      <AvalonBackToChat>
        {fullPage ? (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Back to ${{ place: m(AVALON_SCHEDULED.title) }}`}
            onClick={close}
          >
            <ArrowLeftIcon />
          </Button>
        ) : null}
      </AvalonBackToChat>
      <WorkspaceBreadcrumb ariaLabel={m(AVALON_SCHEDULED.title)}>
        <WorkspaceBreadcrumbItem current>
          <h1 className="truncate">{m(AVALON_SCHEDULED.title)}</h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
      <div className="ms-auto flex shrink-0 items-center">
        <AvalonPhoneBell />
      </div>
    </WorkspacePageHeader>
  );

  let body: ReactNode;
  if (AsyncResult.isFailure(result) && listed === null) {
    body = avalonHostLacksCall(result.cause) ? (
      <AvalonWorkNotice title={m(AVALON_SCHEDULED.loadFailed)} detail={m(AVALON_SCHEDULED.older)} />
    ) : (
      <AvalonLoadFailed
        what={m(AVALON_SCHEDULED.loadFailed)}
        cause={result.cause}
        onRetry={refresh}
      />
    );
  } else if (listed === null) {
    body = (
      <div role="status" aria-label={m(AVALON_SCHEDULED.title)}>
        <AvalonWorkRowSkeletons />
      </div>
    );
  } else if (listed.items.length === 0) {
    const empty = avalonScheduledEmpty(scope);
    body = (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CalendarClockIcon />
          </EmptyMedia>
          <EmptyTitle>{m(empty.title)}</EmptyTitle>
          <EmptyDescription>{m(empty.detail)}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else {
    const { zone, note } = avalonScheduledListZone(listed.items, m);
    const rows = (items: ReadonlyArray<AvalonScheduledRow>) => (
      <ul className="flex flex-col">
        {items.map((row) => (
          <li key={row.id}>
            <ScheduledRow
              row={row}
              listZone={zone}
              now={now}
              withOwner={scope === "everyone"}
              onOpen={() => props.onOpen(row.id)}
            />
          </li>
        ))}
      </ul>
    );
    body = (
      <>
        <p className="px-2 text-xs text-muted-foreground">{note}</p>
        {rows(upcoming)}
        {finished.length === 0 ? null : (
          <section aria-labelledby="avalon-scheduled-finished" className="mt-6">
            <h2
              id="avalon-scheduled-finished"
              className="px-2 pb-1 text-xs font-medium text-muted-foreground"
            >
              {m(AVALON_SCHEDULED.finished)}
            </h2>
            {rows(finished)}
          </section>
        )}
      </>
    );
  }

  return (
    <>
      {header}
      <div
        hidden={fullPage}
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both",
          SPACE_CANVAS,
        )}
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">
          {offerEveryone || listed !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2">
              {offerEveryone ? (
                <ToggleGroup
                  aria-label={m(AVALON_SCHEDULED.title)}
                  value={[scope]}
                  onValueChange={(value) => {
                    const picked = value[0];
                    if ((picked === "mine" || picked === "everyone") && picked !== scope)
                      props.onScope(picked);
                  }}
                >
                  <Toggle value="mine">{m(AVALON_SCHEDULED.mine)}</Toggle>
                  <Toggle value="everyone">{m(AVALON_SCHEDULED.everyone)}</Toggle>
                </ToggleGroup>
              ) : null}
              {listed === null ? null : <Allowance allowance={listed.allowance} now={now} />}
              {checkIns === null || checkIns.agents.length === 0 ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  className="ms-auto"
                  onClick={() => setAdding(true)}
                >
                  <PlusIcon />
                  {AVALON_CHECK_INS.add}
                </Button>
              )}
            </div>
          ) : null}
          {body}
        </div>
      </div>
      {adding && checkIns !== null ? (
        <AvalonCheckInEditor
          environmentId={environmentId}
          orgId={orgId}
          checkIn={null}
          result={checkIns}
          onChanged={refresh}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {props.itemId === null ? null : (
        <ScheduledItem
          key={props.itemId}
          fullPage={fullPage}
          environmentId={environmentId}
          orgId={orgId}
          id={props.itemId}
          now={now}
          onChanged={refresh}
          onClose={close}
        />
      )}
    </>
  );
}

/** Today's agent runs, the caller's own even on Everyone's: quiet, beside the scope. */
function Allowance(props: {
  readonly allowance: AvalonScheduledList["allowance"];
  readonly now: number;
}) {
  const m = useMessages();
  const line = avalonScheduledAllowance(props.allowance, props.now, m);
  return line === null ? null : (
    <p className="text-xs text-muted-foreground tabular-nums">{line}</p>
  );
}

function ScheduledRow(props: {
  readonly row: AvalonScheduledRow;
  readonly now: number;
  readonly listZone: string;
  readonly withOwner: boolean;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const { row } = props;
  const status = avalonScheduledStatus(row, m);
  const when = avalonScheduledWhen(row, props.now, m);
  const inner = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="max-w-full truncate text-sm font-medium text-foreground">
            {avalonScheduledName(row)}
          </span>
          <StatusBadge status={status} />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {avalonScheduledLine(row, props.withOwner)}
        </span>
      </span>
      <span className="flex max-w-[48%] flex-col items-end gap-0.5 text-end text-xs">
        {status?.tone === "paused" ? (
          <span className="text-muted-foreground">
            {avalonScheduledRepeat(row, props.listZone, m)}
          </span>
        ) : (
          <span className="text-foreground">{when.text}</span>
        )}
      </span>
    </>
  );
  const button = <button type="button" className={ROW} onClick={props.onOpen} />;
  if (when.full === null)
    return (
      <button type="button" className={ROW} onClick={props.onOpen}>
        {inner}
      </button>
    );
  return (
    <Tooltip>
      <TooltipTrigger render={button}>{inner}</TooltipTrigger>
      <TooltipPopup>{when.full}</TooltipPopup>
    </Tooltip>
  );
}

type Asking = "delete" | "edit" | null;

const focusOnMount = (node: HTMLElement | null) => node?.focus({ preventScroll: true });

/** One item: its saved words, last runs and the actions its `can` allows. */
function ScheduledItem(
  props: AvalonWorkTarget & {
    readonly id: AvalonScheduledId;
    readonly fullPage: boolean;
    readonly now: number;
    readonly onChanged: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, id } = props;
  const m = useMessages();
  const itemAtom = avalonScheduled.get({ environmentId, input: { orgId, id } });
  const result = useAtomValue(itemAtom);
  const read = Option.getOrNull(AsyncResult.value(result));
  // A check-in's switch is its own, as in Settings; whoever may use it gets Pause or Resume here.
  const checkInId = avalonScheduledCheckInId(id);
  const canSwitchCheckIn = useAtomValue(avalonClient.checkInAct.permissionAtom(environmentId));
  const checkIns = useAvalonCheckIns(props);
  const checkIn =
    (canSwitchCheckIn && checkIns?.checkIns.find((one) => one.scheduleId === checkInId)) || null;
  const detail = read === null ? null : avalonScheduledWithCheckIn(read, checkIn);
  const switchCheckIn = useAtomCommand(avalonClient.checkInAct, { reportFailure: false });
  const run = {
    pause: useAtomCommand(avalonScheduled.pause, { reportFailure: false }),
    resume: useAtomCommand(avalonScheduled.resume, { reportFailure: false }),
    runNow: useAtomCommand(avalonScheduled.runNow, { reportFailure: false }),
    delete: useAtomCommand(avalonScheduled.delete, { reportFailure: false }),
    edit: useAtomCommand(avalonScheduled.edit, { reportFailure: false }),
  };
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState<"change" | "run" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<AvalonScheduledSaid | null>(null);

  /** One change: fresh reads and a line saying so, or the host's refusal in its own words. */
  const settle = async (
    answer: AtomCommandResult<unknown, unknown>,
    done: string,
    gone = false,
    paused: boolean | null = null,
  ) => {
    setBusy(null);
    props.onChanged();
    if (!AsyncResult.isSuccess(answer)) {
      appAtomRegistry.refresh(itemAtom);
      setProblem(avalonScheduledRefusal(squashAtomCommandFailure(answer), m));
      return false;
    }
    setProblem(null);
    if (gone) {
      toastManager.add({ type: "success", title: done });
      props.onClose();
    } else {
      setSaid(avalonScheduledSaid(done, detail?.item ?? null, paused));
      appAtomRegistry.refresh(itemAtom);
    }
    return true;
  };
  const act = async (
    command: (typeof run)["resume"],
    done: string,
    gone = false,
    paused: boolean | null = null,
  ): Promise<boolean> => {
    setBusy(command === run.runNow ? "run" : "change");
    setProblem(null);
    setSaid(null);
    return settle(await command({ environmentId, input: { orgId, id } }), done, gone, paused);
  };
  const actOnCheckIn = async (action: "turn_on" | "turn_off" | "run_now", done: string) => {
    if (checkIn === null) return;
    setBusy(action === "run_now" ? "run" : "change");
    setProblem(null);
    setSaid(null);
    const answer = await switchCheckIn({
      environmentId,
      input: { orgId, scheduleId: checkIn.scheduleId, action },
    });
    // The host tells Scheduled nothing of these: the check-ins read again too.
    refreshAvalonBriefs(environmentId, orgId);
    await settle(answer, done, false, action === "run_now" ? null : action === "turn_off");
  };

  let content: ReactNode;
  if (detail === null && AsyncResult.isFailure(result)) {
    content = (
      <AvalonLoadFailed
        what={m(AVALON_SCHEDULED.itemFailed)}
        cause={result.cause}
        onRetry={() => appAtomRegistry.refresh(itemAtom)}
      />
    );
  } else if (detail === null) {
    content = (
      <AvalonWait
        className="flex flex-col gap-2"
        role="status"
        aria-label={m(AVALON_SCHEDULED.title)}
      >
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="mt-4 h-16 w-full" />
      </AvalonWait>
    );
  } else {
    const resume = avalonScheduledResume(detail.item.pause?.note);
    content = (
      <ItemDetail
        environmentId={environmentId}
        orgId={orgId}
        detail={detail}
        now={props.now}
        busy={busy !== null}
        starting={busy === "run" || checkIn?.runNowPending === true}
        editable={checkIn !== null}
        problem={problem}
        said={
          detail.item.runState === undefined ? avalonScheduledSaidShown(said, detail.item) : null
        }
        onPause={() =>
          void (checkIn === null
            ? act(run.pause, m(AVALON_SCHEDULED.paused), false, true)
            : actOnCheckIn("turn_off", m(AVALON_SCHEDULED.paused)))
        }
        onResume={() =>
          void (checkIn === null
            ? act(run.resume, m(resume.done), false, false)
            : actOnCheckIn("turn_on", m(resume.done)))
        }
        onRunNow={() =>
          void (checkIn === null
            ? act(run.runNow, m(AVALON_SCHEDULED.running))
            : actOnCheckIn("run_now", m(AVALON_SCHEDULED.running)))
        }
        onEdit={() => setAsking("edit")}
        onDelete={() => setAsking("delete")}
      />
    );
  }

  const item = detail?.item ?? null;
  const draft = detail === null ? null : avalonScheduledDraft(detail.item, detail.words);
  const title = item === null ? m(AVALON_SCHEDULED.title) : avalonScheduledName(item);
  const description = item === null ? null : scheduledBehavior(item.agentRuns);
  return (
    <Sheet open={!props.fullPage} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      {props.fullPage ? (
        <section
          aria-label={title}
          tabIndex={-1}
          ref={focusOnMount}
          className={cn(
            "mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-6 overflow-y-auto p-6 outline-none",
            SPACE_CANVAS,
          )}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented || asking !== null) return;
            if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target))
              return;
            event.preventDefault();
            props.onClose();
          }}
        >
          <div className="flex flex-col gap-1">
            <h2 className="text-xl leading-snug font-semibold break-words">{title}</h2>
            {description === null ? null : (
              <p className="text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          {content}
        </section>
      ) : (
        <SheetPopup side="right">
          <SheetHeader>
            <div className="flex min-w-0 flex-col gap-1 pe-8">
              <SheetTitle className="break-words">{title}</SheetTitle>
              {description === null ? null : <SheetDescription>{description}</SheetDescription>}
            </div>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6">
            {content}
          </div>
        </SheetPopup>
      )}
      <AvalonConfirm
        ask={
          asking === "delete"
            ? { ...avalonScheduledDeleteAsk(m, detail?.item), destructive: true }
            : null
        }
        onConfirm={() => void act(run.delete, m(AVALON_SCHEDULED.deleted), true)}
        onClose={() => setAsking(null)}
      />
      {asking === "edit" && checkIn !== null && checkIns !== null ? (
        <AvalonCheckInEditor
          environmentId={environmentId}
          orgId={orgId}
          checkIn={checkIn}
          result={checkIns}
          onChanged={() => {
            props.onChanged();
            appAtomRegistry.refresh(itemAtom);
          }}
          onRemoved={props.onClose}
          onClose={() => setAsking(null)}
        />
      ) : asking === "edit" && draft !== null && item !== null ? (
        <EditDialog
          draft={draft}
          zone={item.timeZone}
          around={item.around === true}
          onSave={async (next) => {
            setProblem(null);
            const answer = await run.edit({
              environmentId,
              input: avalonScheduledEditInput({ orgId, id }, next),
            });
            if (!AsyncResult.isSuccess(answer))
              return avalonScheduledRefusal(squashAtomCommandFailure(answer), m);
            await settle(answer, m(AVALON_SCHEDULED.saved));
            return null;
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Sheet>
  );
}

function ItemDetail(
  props: AvalonWorkTarget & {
    readonly detail: AvalonScheduledDetail;
    readonly now: number;
    readonly busy: boolean;
    readonly starting: boolean;
    /** An owner's check-in, edited in its own form. */
    readonly editable: boolean;
    readonly problem: string | null;
    readonly said: string | null;
    readonly onPause: () => void;
    readonly onResume: () => void;
    readonly onRunNow: () => void;
    readonly onEdit: () => void;
    readonly onDelete: () => void;
  },
) {
  const m = useMessages();
  const { item, words, runs } = props.detail;
  const card = item.decision?.card ?? null;
  const status = avalonScheduledStatus(
    props.starting && item.runState === undefined ? { ...item, runState: "starting" } : item,
    m,
  );
  const when = avalonScheduledWhen(item, props.now, m);
  const { can } = item;
  const canEdit = props.editable || (can.edit && avalonScheduledDraft(item, words) !== null);
  const pauseNote = avalonScheduledPauseNoteShown(item.pause);
  const facts: ReadonlyArray<readonly [string, ReactNode]> = [
    [m(AVALON_SCHEDULED.when), avalonScheduledRepeat(item, null, m)],
    ...(item.onMail !== undefined
      ? []
      : [
          [
            m(AVALON_SCHEDULED.next),
            when.full === null ? (
              when.text
            ) : (
              <>
                {when.text}
                <span className="block text-xs text-muted-foreground">{when.full}</span>
              </>
            ),
          ] as const,
        ]),
    [m(AVALON_SCHEDULED.setBy), item.owner.name],
    ...(item.agent === null ? [] : [[m(AVALON_SCHEDULED.agent), item.agent.name] as const]),
    ...(item.destination === null
      ? []
      : [[m(AVALON_SCHEDULED.chat), item.destination.name] as const]),
  ];
  const anyAction = card !== null || can.pause || can.resume || can.runNow || canEdit || can.delete;
  return (
    <>
      {status === null ? null : (
        <div className="flex flex-col items-start gap-1.5">
          <StatusBadge status={status} />
          {status.tone === "paused" && pauseNote !== null ? (
            <p className="text-sm text-muted-foreground">“{pauseNote}”</p>
          ) : null}
        </div>
      )}
      {anyAction ? (
        <div className="flex flex-wrap gap-2">
          {card === null ? null : (
            <Button
              size="sm"
              render={
                <Link
                  to="/avalon/$environmentId/$orgId/$chatId"
                  params={{
                    environmentId: props.environmentId,
                    orgId: props.orgId,
                    chatId: card.chatId,
                  }}
                  search={{ message: card.messageId }}
                />
              }
            >
              {m(AVALON_SCHEDULED.openCard)}
            </Button>
          )}
          {can.resume ? (
            <Button size="sm" disabled={props.busy} onClick={props.onResume}>
              {m(avalonScheduledResume(item.pause?.note).action)}
            </Button>
          ) : null}
          {can.runNow ? (
            <Button
              size="sm"
              variant="outline"
              disabled={props.busy || props.starting || item.runState !== undefined}
              onClick={props.onRunNow}
            >
              {m(AVALON_SCHEDULED.runNow)}
            </Button>
          ) : null}
          {canEdit ? (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onEdit}>
              {m(AVALON_SCHEDULED.edit)}
            </Button>
          ) : null}
          {can.pause ? (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onPause}>
              {m(AVALON_SCHEDULED.pause)}
            </Button>
          ) : null}
          {can.delete ? (
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={props.busy}
              onClick={props.onDelete}
            >
              {m(AVALON_SCHEDULED.delete)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {props.said === null ? null : (
        <p role="status" className="text-sm text-muted-foreground">
          {props.said}
        </p>
      )}
      {props.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription role="alert">{props.problem}</AlertDescription>
        </Alert>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{m(AVALON_SCHEDULED.words)}</h3>
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{words}</p>
      </section>
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{m(AVALON_SCHEDULED.runs)}</h3>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m(AVALON_SCHEDULED.noRuns)}</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {runs.map((one) => (
              <li key={one.at} className="flex gap-3 text-sm">
                <span className="w-32 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                  {formatAvalonWhen(Date.parse(one.at), "dayTime", { zone: item.timeZone })}
                </span>
                <span
                  className={
                    one.outcome === "could_not_run"
                      ? "min-w-0 flex-1 text-destructive-foreground"
                      : "min-w-0 flex-1 text-foreground"
                  }
                >
                  {scheduledOutcome(one)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

/** Title, words, time and days; the agent, the chat and any pause stay as they are. */
function EditDialog(props: {
  readonly draft: AvalonScheduledDraft;
  readonly zone: string;
  readonly around: boolean;
  readonly onSave: (draft: AvalonScheduledDraft) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const [draft, setDraft] = useState(props.draft);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { at } = draft;
  const edit = (patch: Partial<AvalonScheduledDraft>) => setDraft({ ...draft, ...patch });
  const submit = async () => {
    setBusy(true);
    const said = await props.onSave(draft);
    setBusy(false);
    if (said === null) props.onClose();
    else setProblem(said);
  };
  return (
    <AvalonSettingsFormDialog
      title={m(AVALON_SCHEDULED.editTitle)}
      description={at === null ? undefined : avalonScheduledZoneNote(props.zone, m)}
      submitLabel={m(AVALON_SCHEDULED.save)}
      busy={busy}
      notReady={avalonScheduledDraftProblem(draft, m)}
      problem={problem}
      typed={avalonFormTyped(props.draft, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <AvalonSettingsField label={m(AVALON_SCHEDULED.editTitleField)}>
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.title}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => edit({ title: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      {at === null ? null : (
        <div className="flex flex-wrap items-start gap-4">
          <AvalonSettingsField
            label={m(AVALON_SCHEDULED.editTime)}
            help={props.around ? avalonCheckInTime(at, true, m) : undefined}
          >
            {(ids) => (
              <Input
                type="time"
                id={ids.control}
                nativeInput
                className="w-32"
                value={at}
                onChange={(event) => edit({ at: event.target.value })}
              />
            )}
          </AvalonSettingsField>
          <AvalonSettingsField label={m(AVALON_SCHEDULED.editDays)}>
            {(ids) => (
              <ToggleGroup
                multiple
                variant="choice"
                size="sm"
                aria-labelledby={ids.label}
                value={draft.days.map(String)}
                onValueChange={(values) => edit({ days: values.map(Number) })}
              >
                {AVALON_WEEKDAYS.map(({ day, short, long }) => (
                  <Toggle key={day} value={String(day)} aria-label={long}>
                    {short}
                  </Toggle>
                ))}
              </ToggleGroup>
            )}
          </AvalonSettingsField>
        </div>
      )}
      <AvalonSettingsField
        label={m(AVALON_SCHEDULED.editWords)}
        help={at === null ? m(AVALON_SCHEDULED.editWhenInChat) : undefined}
      >
        {(ids) => (
          <Textarea
            id={ids.control}
            value={draft.words}
            maxLength={8000}
            rows={6}
            onChange={(event) => edit({ words: event.target.value })}
          />
        )}
      </AvalonSettingsField>
    </AvalonSettingsFormDialog>
  );
}
