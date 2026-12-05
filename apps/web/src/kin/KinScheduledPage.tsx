import { useAtomValue } from "@effect/atom-react";
import { kinFailure } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_WEEKDAYS } from "@t3tools/client-runtime/kin/kinCheckIns";
import { kinHostLacksCall } from "@t3tools/client-runtime/kin/kinHost";
import {
  KIN_SCHEDULED,
  kinScheduledAllowance,
  kinScheduledDraft,
  kinScheduledDraftProblem,
  kinScheduledEditInput,
  kinScheduledLine,
  kinScheduledPauseNote,
  kinScheduledPauseNoteShown,
  kinScheduledRepeat,
  kinScheduledSorted,
  kinScheduledStatus,
  kinScheduledWhen,
  kinScheduledZoneNote,
  type KinScheduledDraft,
  type KinScheduledScope,
  type KinScheduledStatus,
} from "@t3tools/client-runtime/kin/kinScheduled";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import { scheduledBehavior, scheduledOutcome } from "@t3tools/client-runtime/kin/scheduledText";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  formatKinWhen,
  type KinScheduledDetail,
  type KinScheduledId,
  type KinScheduledList,
  type KinScheduledRow,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { useMessages } from "gt-react";
import { CalendarClockIcon } from "lucide-react";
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
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useAtomCommand } from "../state/use-atom-command";
import { KinConfirm } from "./KinConfirm";
import { hasDesktopWindowChrome } from "./kinDesktopWindow";
import { KinLoadFailed, KinWorkNotice, KinWorkRowSkeletons } from "./KinWorkParts";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { useNowMinuteMs } from "./useKinClock";
import { kinScheduled } from "./useKinScheduled";
import type { KinWorkTarget } from "./useKinWork";

const ROW =
  "flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

const STATUS_BADGE = { paused: "warning", waits: "info", failed: "error" } as const;

function StatusBadge(props: { readonly status: KinScheduledStatus }) {
  if (props.status === null) return null;
  return (
    <Badge size="sm" variant={STATUS_BADGE[props.status.tone]}>
      {props.status.text}
    </Badge>
  );
}

/**
 * Scheduled on the web: the reminders and repeating agent runs people set in chat, theirs and,
 * for owner level, everyone's, each opening in a sheet with what the host lets this person do.
 */
export function KinScheduledPage(
  props: KinWorkTarget & {
    readonly scope: KinScheduledScope;
    readonly itemId: KinScheduledId | null;
    readonly onScope: (scope: KinScheduledScope) => void;
    readonly onOpen: (id: KinScheduledId | null) => void;
  },
) {
  const { environmentId, orgId, scope } = props;
  const m = useMessages();
  const listAtom = kinScheduled.list({ environmentId, input: { orgId, scope } });
  const result = useAtomValue(listAtom);
  const listed = Option.getOrNull(AsyncResult.value(result));
  const now = useNowMinuteMs();
  const refresh = () => appAtomRegistry.refresh(listAtom);
  // Everyone's stays offered on its own page, so a refused person has the way back to Mine.
  const offerEveryone = listed?.canListEveryone === true || scope === "everyone";
  const { upcoming, finished } = kinScheduledSorted(listed?.items ?? []);

  const header = (
    <WorkspacePageHeader electron={hasDesktopWindowChrome}>
      <WorkspaceBreadcrumb ariaLabel={m(KIN_SCHEDULED.title)}>
        <WorkspaceBreadcrumbItem current>
          <h1 className="truncate">{m(KIN_SCHEDULED.title)}</h1>
        </WorkspaceBreadcrumbItem>
      </WorkspaceBreadcrumb>
    </WorkspacePageHeader>
  );

  let body: ReactNode;
  if (AsyncResult.isFailure(result) && listed === null) {
    body = kinHostLacksCall(result.cause) ? (
      <KinWorkNotice title={m(KIN_SCHEDULED.loadFailed)} detail={m(KIN_SCHEDULED.older)} />
    ) : (
      <KinLoadFailed what={m(KIN_SCHEDULED.loadFailed)} cause={result.cause} onRetry={refresh} />
    );
  } else if (listed === null) {
    body = (
      <div role="status" aria-label={m(KIN_SCHEDULED.title)}>
        <KinWorkRowSkeletons />
      </div>
    );
  } else if (listed.items.length === 0) {
    body = (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CalendarClockIcon />
          </EmptyMedia>
          <EmptyTitle>
            {m(scope === "mine" ? KIN_SCHEDULED.emptyTitle : KIN_SCHEDULED.emptyEveryoneTitle)}
          </EmptyTitle>
          <EmptyDescription>
            {m(scope === "mine" ? KIN_SCHEDULED.emptyDetail : KIN_SCHEDULED.emptyEveryoneDetail)}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  } else {
    const rows = (items: ReadonlyArray<KinScheduledRow>) => (
      <ul className="flex flex-col">
        {items.map((row) => (
          <li key={row.id}>
            <ScheduledRow
              row={row}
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
        {rows(upcoming)}
        {finished.length === 0 ? null : (
          <section aria-labelledby="kin-scheduled-finished" className="mt-6">
            <h2
              id="kin-scheduled-finished"
              className="px-2 pb-1 text-xs font-medium text-muted-foreground"
            >
              {m(KIN_SCHEDULED.finished)}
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
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 p-4">
          {offerEveryone || listed !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-2">
              {offerEveryone ? (
                <ToggleGroup
                  aria-label={m(KIN_SCHEDULED.title)}
                  value={[scope]}
                  onValueChange={(value) => {
                    const picked = value[0];
                    if ((picked === "mine" || picked === "everyone") && picked !== scope)
                      props.onScope(picked);
                  }}
                >
                  <Toggle value="mine">{m(KIN_SCHEDULED.mine)}</Toggle>
                  <Toggle value="everyone">{m(KIN_SCHEDULED.everyone)}</Toggle>
                </ToggleGroup>
              ) : null}
              {listed === null ? null : <Allowance allowance={listed.allowance} now={now} />}
            </div>
          ) : null}
          {body}
        </div>
      </div>
      {props.itemId === null ? null : (
        <ScheduledItemSheet
          environmentId={environmentId}
          orgId={orgId}
          id={props.itemId}
          now={now}
          onChanged={refresh}
          onClose={() => props.onOpen(null)}
        />
      )}
    </>
  );
}

/** Today's agent runs, the caller's own even on Everyone's: quiet, beside the scope. */
function Allowance(props: {
  readonly allowance: KinScheduledList["allowance"];
  readonly now: number;
}) {
  const m = useMessages();
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      {kinScheduledAllowance(props.allowance, props.now, m)}
    </p>
  );
}

function ScheduledRow(props: {
  readonly row: KinScheduledRow;
  readonly now: number;
  readonly withOwner: boolean;
  readonly onOpen: () => void;
}) {
  const m = useMessages();
  const { row } = props;
  const status = kinScheduledStatus(row);
  const when = kinScheduledWhen(row, props.now, m);
  const inner = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="max-w-full truncate text-sm font-medium text-foreground">
            {row.title}
          </span>
          <StatusBadge status={status} />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {kinScheduledLine(row, props.withOwner)}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
        <span className={status?.tone === "paused" ? "text-muted-foreground" : "text-foreground"}>
          {when.text}
        </span>
        <span className="text-muted-foreground">{kinScheduledRepeat(row.schedule, m)}</span>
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

type Asking = "pause" | "delete" | "edit" | null;

/** One item: its saved words, last runs and the actions its `can` allows. */
function ScheduledItemSheet(
  props: KinWorkTarget & {
    readonly id: KinScheduledId;
    readonly now: number;
    readonly onChanged: () => void;
    readonly onClose: () => void;
  },
) {
  const { environmentId, orgId, id } = props;
  const m = useMessages();
  const itemAtom = kinScheduled.get({ environmentId, input: { orgId, id } });
  const result = useAtomValue(itemAtom);
  const detail = Option.getOrNull(AsyncResult.value(result));
  const run = {
    pause: useAtomCommand(kinScheduled.pause, { reportFailure: false }),
    resume: useAtomCommand(kinScheduled.resume, { reportFailure: false }),
    runNow: useAtomCommand(kinScheduled.runNow, { reportFailure: false }),
    delete: useAtomCommand(kinScheduled.delete, { reportFailure: false }),
    edit: useAtomCommand(kinScheduled.edit, { reportFailure: false }),
  };
  const [asking, setAsking] = useState<Asking>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A line stands while the item still shows what was done: a newer run, or a pause or resume
  // from elsewhere, is newer news.
  const [said, setSaid] = useState<{
    readonly text: string;
    readonly before: string | null;
    readonly paused: boolean | null;
  } | null>(null);

  /** One change: fresh reads and a line saying so, or the host's refusal in its own words. */
  const settle = async (
    answer: Awaited<ReturnType<typeof run.pause>>,
    done: string,
    gone = false,
    paused: boolean | null = null,
  ) => {
    setBusy(false);
    props.onChanged();
    if (!AsyncResult.isSuccess(answer)) {
      appAtomRegistry.refresh(itemAtom);
      const failure = kinFailure(squashAtomCommandFailure(answer), m(KIN_SCHEDULED.changeFailed));
      setProblem(failure.text);
      return false;
    }
    setProblem(null);
    if (gone) {
      toastManager.add({ type: "success", title: done });
      props.onClose();
    } else {
      setSaid({ text: done, before: detail?.item.lastRun?.at ?? null, paused });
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
    setBusy(true);
    setProblem(null);
    setSaid(null);
    return settle(await command({ environmentId, input: { orgId, id } }), done, gone, paused);
  };

  let content: ReactNode;
  if (detail === null && AsyncResult.isFailure(result)) {
    content = (
      <KinLoadFailed
        what={m(KIN_SCHEDULED.itemFailed)}
        cause={result.cause}
        onRetry={() => appAtomRegistry.refresh(itemAtom)}
      />
    );
  } else if (detail === null) {
    content = (
      <div className="flex flex-col gap-2" role="status" aria-label={m(KIN_SCHEDULED.title)}>
        <Skeleton className="h-3.5 w-3/5" />
        <Skeleton className="h-3.5 w-2/5" />
        <Skeleton className="mt-4 h-16 w-full" />
      </div>
    );
  } else {
    content = (
      <ItemDetail
        detail={detail}
        now={props.now}
        busy={busy}
        problem={problem}
        said={
          said !== null &&
          (detail.item.lastRun?.at ?? null) === said.before &&
          (said.paused === null || said.paused === (detail.item.pause !== null))
            ? said.text
            : null
        }
        onPause={() => {
          setNote("");
          setAsking("pause");
        }}
        onResume={() => void act(run.resume, m(KIN_SCHEDULED.resumed), false, false)}
        onRunNow={() => void act(run.runNow, m(KIN_SCHEDULED.running))}
        onEdit={() => setAsking("edit")}
        onDelete={() => setAsking("delete")}
      />
    );
  }

  const item = detail?.item ?? null;
  const draft = detail === null ? null : kinScheduledDraft(detail.item, detail.words);
  return (
    <Sheet open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <SheetPopup side="right">
        <SheetHeader>
          <div className="flex min-w-0 flex-col gap-1 pe-8">
            <SheetTitle className="break-words">{item?.title ?? m(KIN_SCHEDULED.title)}</SheetTitle>
            {item === null ? null : (
              <SheetDescription>{scheduledBehavior(item.agentRuns)}</SheetDescription>
            )}
          </div>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-6 pb-6">
          {content}
        </div>
      </SheetPopup>
      <KinConfirm
        ask={
          asking === "pause"
            ? {
                title: m(KIN_SCHEDULED.pauseTitle),
                detail: m(KIN_SCHEDULED.pauseDetail),
                action: m(KIN_SCHEDULED.pause),
              }
            : asking === "delete"
              ? {
                  title: m(KIN_SCHEDULED.deleteTitle),
                  detail: m(KIN_SCHEDULED.deleteDetail),
                  action: m(KIN_SCHEDULED.delete),
                  destructive: true,
                }
              : null
        }
        onConfirm={() => {
          if (asking === "delete") void act(run.delete, m(KIN_SCHEDULED.deleted), true);
          else {
            setBusy(true);
            setProblem(null);
            setSaid(null);
            void run
              .pause({ environmentId, input: { orgId, id, ...kinScheduledPauseNote(note) } })
              .then((answer) => settle(answer, m(KIN_SCHEDULED.paused), false, true));
          }
        }}
        onClose={() => setAsking(null)}
      >
        {asking === "pause" ? (
          <KinSettingsField
            label={m(KIN_SCHEDULED.pauseNoteLabel)}
            help={m(KIN_SCHEDULED.pauseNoteHelp)}
          >
            {(ids) => (
              <Input
                id={ids.control}
                value={note}
                maxLength={240}
                autoComplete="off"
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </KinSettingsField>
        ) : null}
      </KinConfirm>
      {asking === "edit" && draft !== null && item !== null ? (
        <EditDialog
          draft={draft}
          zone={item.timeZone}
          onSave={async (next) => {
            setProblem(null);
            const answer = await run.edit({
              environmentId,
              input: kinScheduledEditInput({ orgId, id }, next),
            });
            if (!AsyncResult.isSuccess(answer))
              return kinFailure(squashAtomCommandFailure(answer), m(KIN_SCHEDULED.changeFailed))
                .text;
            await settle(answer, m(KIN_SCHEDULED.saved));
            return null;
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Sheet>
  );
}

function ItemDetail(props: {
  readonly detail: KinScheduledDetail;
  readonly now: number;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly said: string | null;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onRunNow: () => void;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}) {
  const m = useMessages();
  const { item, words, runs } = props.detail;
  const status = kinScheduledStatus(item);
  const when = kinScheduledWhen(item, props.now, m);
  const { can } = item;
  const canEdit = can.edit && kinScheduledDraft(item, words) !== null;
  const pauseNote = kinScheduledPauseNoteShown(item.pause);
  const facts: ReadonlyArray<readonly [string, ReactNode]> = [
    [m(KIN_SCHEDULED.when), kinScheduledRepeat(item.schedule, m)],
    [
      m(KIN_SCHEDULED.next),
      when.full === null ? (
        when.text
      ) : (
        <>
          {when.text}
          <span className="block text-xs text-muted-foreground">{when.full}</span>
        </>
      ),
    ],
    [m(KIN_SCHEDULED.setBy), item.owner.name],
    ...(item.agent === null ? [] : [[m(KIN_SCHEDULED.agent), item.agent.name] as const]),
    ...(item.destination === null ? [] : [[m(KIN_SCHEDULED.chat), item.destination.name] as const]),
  ];
  const anyAction = can.pause || can.resume || can.runNow || canEdit || can.delete;
  return (
    <>
      {status === null ? null : (
        <div className="flex flex-col items-start gap-1.5">
          <StatusBadge status={status} />
          {status.tone === "paused" && pauseNote !== null ? (
            <p className="text-sm text-muted-foreground">“{pauseNote}”</p>
          ) : null}
          {status.tone === "failed" && item.lastRun?.outcome === "could_not_run" ? (
            <p className="text-sm text-muted-foreground">{item.lastRun.reason}</p>
          ) : null}
        </div>
      )}
      {anyAction ? (
        <div className="flex flex-wrap gap-2">
          {can.resume ? (
            <Button size="sm" disabled={props.busy} onClick={props.onResume}>
              {m(KIN_SCHEDULED.resume)}
            </Button>
          ) : null}
          {can.runNow ? (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onRunNow}>
              {m(KIN_SCHEDULED.runNow)}
            </Button>
          ) : null}
          {canEdit ? (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onEdit}>
              {m(KIN_SCHEDULED.edit)}
            </Button>
          ) : null}
          {can.pause ? (
            <Button size="sm" variant="outline" disabled={props.busy} onClick={props.onPause}>
              {m(KIN_SCHEDULED.pause)}
            </Button>
          ) : null}
          {can.delete ? (
            <Button
              size="sm"
              variant="ghost-destructive"
              disabled={props.busy}
              onClick={props.onDelete}
            >
              {m(KIN_SCHEDULED.delete)}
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
        <h3 className="text-xs font-medium text-muted-foreground">{m(KIN_SCHEDULED.words)}</h3>
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">{words}</p>
      </section>
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{m(KIN_SCHEDULED.runs)}</h3>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">{m(KIN_SCHEDULED.noRuns)}</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {runs.map((one) => (
              <li key={one.at} className="flex gap-3 text-sm">
                <span className="w-32 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums">
                  {formatKinWhen(Date.parse(one.at), "dayTime", { zone: item.timeZone })}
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
  readonly draft: KinScheduledDraft;
  readonly zone: string;
  readonly onSave: (draft: KinScheduledDraft) => Promise<string | null>;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const [draft, setDraft] = useState(props.draft);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const edit = (patch: Partial<KinScheduledDraft>) => setDraft({ ...draft, ...patch });
  const submit = async () => {
    setBusy(true);
    const said = await props.onSave(draft);
    setBusy(false);
    if (said === null) props.onClose();
    else setProblem(said);
  };
  return (
    <KinSettingsFormDialog
      title={m(KIN_SCHEDULED.editTitle)}
      description={kinScheduledZoneNote(props.zone, m)}
      submitLabel={m(KIN_SCHEDULED.save)}
      busy={busy}
      notReady={kinScheduledDraftProblem(draft, m)}
      problem={problem}
      typed={kinFormTyped(props.draft, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <KinSettingsField label={m(KIN_SCHEDULED.editTitleField)}>
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.title}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => edit({ title: event.target.value })}
          />
        )}
      </KinSettingsField>
      <div className="flex flex-wrap items-start gap-4">
        <KinSettingsField label={m(KIN_SCHEDULED.editTime)}>
          {(ids) => (
            <Input
              type="time"
              id={ids.control}
              nativeInput
              className="w-32"
              value={draft.at}
              onChange={(event) => edit({ at: event.target.value })}
            />
          )}
        </KinSettingsField>
        <KinSettingsField label={m(KIN_SCHEDULED.editDays)}>
          {(ids) => (
            <ToggleGroup
              multiple
              variant="choice"
              size="sm"
              aria-labelledby={ids.label}
              value={draft.days.map(String)}
              onValueChange={(values) => edit({ days: values.map(Number) })}
            >
              {KIN_WEEKDAYS.map(({ day, short, long }) => (
                <Toggle key={day} value={String(day)} aria-label={long}>
                  {short}
                </Toggle>
              ))}
            </ToggleGroup>
          )}
        </KinSettingsField>
      </div>
      <KinSettingsField label={m(KIN_SCHEDULED.editWords)}>
        {(ids) => (
          <Textarea
            id={ids.control}
            value={draft.words}
            maxLength={8000}
            rows={6}
            onChange={(event) => edit({ words: event.target.value })}
          />
        )}
      </KinSettingsField>
    </KinSettingsFormDialog>
  );
}
