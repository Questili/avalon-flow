import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  kinEngineHistoryFold,
  kinEngineHistoryLine,
  kinEngineUndoActive,
  makeKinEngineHistoryHooks,
  type KinEngineUndoOutcome,
} from "@t3tools/client-runtime/kin/engine/history";
import {
  type KinEngineHistoryEntry,
  type KinEngineHistoryFieldChange,
  type KinEngineUndoOffer,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useState } from "react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { kinHookApp } from "../kinHookApp";
import { toastKinDone } from "../kinUndoToast";
import { SpaceHeading, SpaceNote } from "../space/surfaces";
import type { EngineHost } from "./engineHost";

const { useKinEngineHistory } = makeKinEngineHistoryHooks(kinHookApp);

function HistoryOpIcon(props: { readonly entry: KinEngineHistoryEntry }) {
  const className = "size-3.5 text-muted-foreground";
  if (props.entry.via?.kind === "undo") return <Undo2Icon aria-hidden className={className} />;
  switch (props.entry.op) {
    case "add":
      return <PlusIcon aria-hidden className={className} />;
    case "move":
      return <ArrowRightIcon aria-hidden className={className} />;
    case "reverse":
      return <RotateCcwIcon aria-hidden className={className} />;
    default:
      return <PencilIcon aria-hidden className={className} />;
  }
}

/** Live "What happened" section for one record and what sits under it, with server-side Undo. */
export function EngineHistory(props: {
  readonly recordId: string;
  readonly rev: number;
  readonly host: EngineHost;
}) {
  const { recordId, rev, host } = props;
  const history = useKinEngineHistory(host.target, {
    record: recordId,
    rev,
    saves: host.saves,
    under: true,
    enabled: host.made !== true,
  });

  if (host.made === true) return null;

  return (
    <EngineHistoryView
      entries={history.entries}
      older={history.older}
      loading={history.loading}
      failed={history.failed}
      loadingMore={history.loadingMore}
      moreProblem={history.moreProblem}
      undoOffer={history.undoOffer}
      undoBusy={history.undoBusy}
      undoProblem={history.undoProblem}
      mayUndo={history.mayUndo && host.may}
      online={host.online}
      now={host.now}
      zone={host.zone}
      onLoadEarlier={() => void history.loadEarlier()}
      onRetry={history.refresh}
      onOpen={(row) => host.open(row)}
      onUndo={async (seq) => {
        const outcome = await history.undo(seq);
        if (outcome._tag === "undone") {
          toastKinDone(outcome.say, null);
          // Taking back an add leaves no record here to look at.
          if (history.entries.find((one) => one.seq === seq)?.op === "add") host.open(null);
        }
        return outcome;
      }}
    />
  );
}

/** More first values than this wait behind a button. */
const STARTED_WITH = 3;

export interface EngineHistoryViewProps {
  readonly entries: ReadonlyArray<KinEngineHistoryEntry>;
  readonly older: number;
  readonly loading: boolean;
  readonly failed: { readonly problem: string; readonly retry: boolean } | null;
  readonly loadingMore: boolean;
  readonly moreProblem: string | null;
  readonly undoOffer: KinEngineUndoOffer | undefined;
  readonly undoBusy: boolean;
  readonly undoProblem: string | null;
  readonly mayUndo: boolean;
  readonly online: boolean;
  readonly now: number;
  readonly zone: string | undefined;
  readonly onLoadEarlier: () => void;
  readonly onRetry: () => void;
  readonly onOpen: (row: { readonly id: string; readonly kind: string }) => void;
  readonly onUndo: (seq: number) => Promise<KinEngineUndoOutcome>;
}

export function EngineHistoryView(props: EngineHistoryViewProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [expiredSeq, setExpiredSeq] = useState<number | null>(null);

  const fold = kinEngineHistoryFold(props.entries, { open, older: props.older });
  const rawUndo = props.failed === null ? kinEngineUndoActive(props.undoOffer, props.now) : null;
  const activeUndo = rawUndo !== null && rawUndo.seq !== expiredSeq ? rawUndo : null;
  const canUndo = activeUndo !== null && activeUndo.allowed;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the Undo button when its short server window runs out between minute clock ticks
  useEffect(() => {
    if (rawUndo === null) return;
    const leftMs = rawUndo.until - props.now;
    if (leftMs <= 0) return;
    const timer = setTimeout(() => setExpiredSeq(rawUndo.seq), leftMs);
    return () => clearTimeout(timer);
  }, [rawUndo, props.now]);

  const showEarlier = () => {
    if (fold.earlier?.loads === true) props.onLoadEarlier();
    setOpen(true);
  };

  return (
    <section
      aria-label={gt`What happened`}
      data-engine-history
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <SpaceHeading title={gt`What happened`} />
        {canUndo ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!props.online || !props.mayUndo || props.undoBusy}
            aria-busy={props.undoBusy}
            onClick={() => void props.onUndo(activeUndo.seq)}
          >
            <Undo2Icon />
            {gt`Undo`}
          </Button>
        ) : null}
      </div>

      {props.undoProblem === null ? null : (
        <Alert variant="warning">
          <AlertDescription>{props.undoProblem}</AlertDescription>
        </Alert>
      )}

      {activeUndo !== null && !activeUndo.allowed && activeUndo.why !== undefined ? (
        <p className="text-xs text-muted-foreground wrap-anywhere" data-engine-undo-reason>
          {activeUndo.why}
        </p>
      ) : null}

      {props.loading ? (
        <div role="status" aria-label={gt`What happened`} className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : props.failed !== null ? (
        <Alert variant="warning">
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{props.failed.problem}</span>
              {props.failed.retry ? (
                <Button type="button" size="xs" variant="outline" onClick={props.onRetry}>
                  {m(KIN_RETRY)}
                </Button>
              ) : null}
            </div>
          </AlertDescription>
        </Alert>
      ) : fold.entries.length === 0 ? (
        <SpaceNote>{gt`No changes recorded yet.`}</SpaceNote>
      ) : (
        <>
          <ol className="flex min-w-0 flex-col gap-3">
            {fold.entries.map((entry) => (
              <HistoryRow
                key={`${entry.seq}:${entry.record.id}`}
                entry={entry}
                now={props.now}
                zone={props.zone}
                locale={locale}
                onOpen={props.onOpen}
              />
            ))}
          </ol>

          {props.moreProblem === null ? null : (
            <p role="alert" className="text-xs text-destructive-foreground">
              {props.moreProblem}
            </p>
          )}

          {fold.earlier === null && !fold.hide ? null : (
            <div className="flex flex-wrap items-center gap-1">
              {fold.earlier === null ? null : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={props.loadingMore || (fold.earlier.loads && !props.online)}
                  aria-busy={props.loadingMore}
                  aria-expanded={open}
                  onClick={showEarlier}
                >
                  <ChevronDownIcon />
                  {gt`Earlier changes (${fold.earlier.count})`}
                </Button>
              )}
              {fold.hide ? (
                <Button type="button" size="xs" variant="ghost" onClick={() => setOpen(false)}>
                  <ChevronUpIcon />
                  {gt`Hide earlier`}
                </Button>
              ) : null}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function HistoryRow(props: {
  readonly entry: KinEngineHistoryEntry;
  readonly now: number;
  readonly zone: string | undefined;
  readonly locale: string | undefined;
  readonly onOpen: (row: { readonly id: string; readonly kind: string }) => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const line = kinEngineHistoryLine(entry, props.now, { zone: props.zone, locale: props.locale });

  // Skip the stage diff row when a move summary already states the stage transition.
  const shownChanges =
    entry.op === "move" ? entry.changes.filter((one) => one.field !== "stage") : entry.changes;

  // A new record's first values are mostly still on it, just above.
  const folds = entry.op === "add" && shownChanges.length > STARTED_WITH;
  const [unfolded, setUnfolded] = useState(false);

  const provenance = [
    line.forWhom === null ? null : gt`for ${line.forWhom}`,
    line.through === null ? null : gt`through ${line.through}`,
  ].filter((part): part is string => part !== null);

  return (
    <li className="flex min-w-0 gap-2.5 text-sm" data-engine-history-seq={entry.seq}>
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <HistoryOpIcon entry={entry} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-foreground wrap-anywhere">{entry.summary}</p>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {[line.who, ...provenance, line.when].filter((part) => part !== null).join(", ")}
          </p>
        </div>

        {!entry.record.own ? (
          <div className="flex items-center">
            <Button
              type="button"
              size="xs"
              variant="link"
              onClick={() => props.onOpen({ id: entry.record.id, kind: entry.record.kind })}
            >
              {gt`Open ${entry.record.title || entry.record.one}`}
            </Button>
          </div>
        ) : null}

        {folds && !unfolded ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="-ms-2 self-start"
            aria-expanded={false}
            onClick={() => setUnfolded(true)}
          >
            <ChevronDownIcon />
            {gt`What it started with (${shownChanges.length})`}
          </Button>
        ) : shownChanges.length > 0 ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            {shownChanges.map((change) => (
              <FieldDiff key={change.field} change={change} isAdd={entry.op === "add"} />
            ))}
          </div>
        ) : null}
      </div>
    </li>
  );
}

function FieldDiff(props: {
  readonly change: KinEngineHistoryFieldChange;
  readonly isAdd: boolean;
}) {
  const { change, isAdd } = props;
  const gt = useGT();

  if (change.long === true) {
    return (
      <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted/60 px-2.5 py-2 text-xs">
        <span className="font-medium text-muted-foreground">{change.label}</span>
        {change.from === null ? null : (
          <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground line-through wrap-anywhere">
            <span className="sr-only">{gt`Before:`} </span>
            {change.from}
          </p>
        )}
        {change.to === null ? null : (
          <p className="line-clamp-3 whitespace-pre-wrap text-foreground wrap-anywhere">
            <span className="sr-only">{gt`After:`} </span>
            {change.to}
          </p>
        )}
      </div>
    );
  }

  if (isAdd && change.to !== null) {
    return (
      <p className="text-xs text-muted-foreground wrap-anywhere">
        <span>{change.label}: </span>
        <span className="text-foreground">{change.to}</span>
      </p>
    );
  }

  if (change.from !== null && change.to !== null) {
    return (
      <p className="text-xs text-muted-foreground wrap-anywhere">
        <span>{change.label}: </span>
        <span className="line-through">{change.from}</span>
        <span> {gt`to`} </span>
        <span className="text-foreground">{change.to}</span>
      </p>
    );
  }

  if (change.to !== null) {
    return (
      <p className="text-xs text-muted-foreground wrap-anywhere">
        <span>{change.label}: </span>
        <span className="text-foreground">{change.to}</span>
      </p>
    );
  }

  if (change.from !== null) {
    return (
      <p className="text-xs text-muted-foreground wrap-anywhere">
        <span>
          {gt`Cleared`} {change.label}{" "}
        </span>
        <span className="line-through">({change.from})</span>
      </p>
    );
  }

  return null;
}
