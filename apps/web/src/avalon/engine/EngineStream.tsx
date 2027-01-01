import { avalonAskAgents } from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonEngineMoment } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_ENGINE_HISTORY_STARTED_WITH,
  avalonEngineHistoryChanges,
  avalonEngineHistoryLine,
} from "@t3tools/client-runtime/avalon/engine/history";
import { AVALON_ENGINE_NOTES_COPY } from "@t3tools/client-runtime/avalon/engine/notes";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import {
  makeAvalonRecordStreamHooks,
  type AvalonRecordStream,
} from "@t3tools/client-runtime/avalon/engine/stream";
import { useAtomValue } from "@effect/atom-react";
import type { AvalonEngineCard, AvalonEngineRow } from "@t3tools/contracts/avalonEngine";
import type {
  AvalonEngineHistoryEntry,
  AvalonEngineHistoryFieldChange,
} from "@t3tools/contracts/avalonEngineHistory";
import type { AvalonEngineRecordNote } from "@t3tools/contracts/avalonEngineNotes";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useLocale, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react";
import { useRef, useState } from "react";

import { ExpandedImageDialogHost } from "../../components/chat/ExpandedImageDialog";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { avalonClient } from "../avalonClient";
import { AvalonConfirm } from "../AvalonConfirm";
import { avalonHookApp } from "../avalonHookApp";
import { toastAvalonDone } from "../avalonUndoToast";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { avalonPreviewKey } from "../AvalonComposerAttachments";
import { EngineNoteBox, EngineNoteRow, EngineTalkDialog } from "./EngineNotes";
import type { EngineHost } from "./engineHost";

const { useAvalonRecordStream } = makeAvalonRecordStreamHooks(avalonHookApp);

/** What was said and done on a record, and what its menu offers of it. */
export function useEngineStream(host: EngineHost, record: string | null, seq: number) {
  const stream = useAvalonRecordStream(host.target, { record, seq, now: host.now });
  const leads = useAtomValue(
    avalonClient.leads({
      environmentId: host.target.environmentId,
      input: { orgId: host.target.orgId },
    }),
  );
  const agents = avalonAskAgents(Option.getOrNull(AsyncResult.value(leads)));
  const [talking, setTalking] = useState(false);
  const canTalk = record !== null && stream.notes.canTalk && agents.length > 0 && host.online;
  return {
    ...stream,
    talk: canTalk ? () => setTalking(true) : undefined,
    changes: record === null ? undefined : { all: stream.all, show: stream.setAll },
    dialog: (space: AvalonEngineCard, row: AvalonEngineRow | undefined) =>
      talking && row !== undefined ? (
        <EngineTalkDialog
          open
          onClose={() => setTalking(false)}
          host={host}
          record={row}
          space={space}
          agents={agents}
          talking={stream.notes.talking}
          problem={stream.notes.problem}
          onTalk={stream.notes.talk}
        />
      ) : null,
  };
}

function ChangeIcon(props: { readonly entry: AvalonEngineHistoryEntry }) {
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

/** Comments and changes in one stream, newest first, then the box to add to it. */
export function EngineStream(props: {
  readonly host: EngineHost;
  readonly record: AvalonEngineRow;
  readonly space: AvalonEngineCard;
  readonly stream: AvalonRecordStream;
}) {
  const { host, record, space, stream } = props;
  const { notes, undo } = stream;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const [removing, setRemoving] = useState<AvalonEngineRecordNote | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const context = { now: host.now, zone: host.zone, locale, m };
  const previewKey = avalonPreviewKey(notes.draftKey ?? record.id);
  const shut = notes.state._tag === "gone" || notes.state._tag === "refused";
  const undoOf = (seq: number) => {
    const { offer } = undo;
    return offer?.seq !== seq || !offer.allowed ? null : (
      <span className="shrink-0">
        <Button
          size="xs"
          variant="outline"
          disabled={!host.online || !undo.may || !host.may || undo.busy}
          aria-busy={undo.busy}
          onClick={() =>
            void undo.run(m, seq).then(({ gone, outcome }) => {
              if (outcome._tag === "undone") toastAvalonDone(outcome.say, null);
              if (gone) host.open(null);
            })
          }
        >
          <Undo2Icon />
          {gt`Undo`}
        </Button>
      </span>
    );
  };
  return (
    <section
      aria-label={gt`What happened`}
      data-engine-stream
      className="flex min-w-0 flex-col gap-4 border-t border-border/70 pt-5"
    >
      {undo.problem === null ? null : (
        <Alert variant="warning">
          <AlertDescription>{undo.problem}</AlertDescription>
        </Alert>
      )}
      {undo.offer === null || undo.offer.allowed || undo.offer.why === undefined ? null : (
        <p className="text-xs text-muted-foreground wrap-anywhere" data-engine-undo-reason>
          {undo.offer.why}
        </p>
      )}
      {notes.state._tag !== "failed" ? null : (
        <AvalonLoadFailed
          what={m(AVALON_ENGINE_NOTES_COPY.loadFailed)}
          cause={notes.state.cause}
          onRetry={notes.refresh}
        />
      )}
      {stream.failed === null ? null : (
        <Alert variant="warning">
          <AlertDescription>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{stream.failed.problem}</span>
              {stream.failed.retry ? (
                <Button size="xs" variant="outline" onClick={stream.retry}>
                  {m(AVALON_RETRY)}
                </Button>
              ) : null}
            </div>
          </AlertDescription>
        </Alert>
      )}
      {stream.loading ? (
        <div role="status" aria-label={gt`What happened`} className="flex flex-col gap-2.5">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : stream.items.length === 0 ? null : (
        <ol ref={list} tabIndex={-1} className="flex min-w-0 flex-col gap-3.5 outline-none">
          {stream.items.map((item) => (
            <li key={item.id} className="min-w-0">
              {item._tag === "note" ? (
                <EngineNoteRow
                  note={item.note}
                  when={avalonEngineMoment(item.at, context)}
                  environmentId={host.target.environmentId}
                  orgId={host.target.orgId}
                  previewKey={previewKey}
                  canRemove={
                    item.note.canRemove &&
                    notes.canRemove &&
                    host.online &&
                    !space.paused &&
                    notes.removingId === null
                  }
                  onRemove={() => setRemoving(item.note)}
                />
              ) : (
                <ChangeRow
                  entry={item.entry}
                  now={host.now}
                  zone={host.zone}
                  locale={locale}
                  all={stream.all}
                  undo={undoOf(item.entry.seq)}
                  onOpen={(row) => host.open(row)}
                />
              )}
            </li>
          ))}
        </ol>
      )}
      {stream.earlierProblem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {stream.earlierProblem}
        </p>
      )}
      {stream.earlier === null || stream.loading ? null : (
        <Button
          size="xs"
          variant="ghost-muted"
          className="-ms-2 self-start"
          disabled={stream.loadingEarlier || !host.online}
          aria-busy={stream.loadingEarlier}
          onClick={stream.earlier}
        >
          <ChevronDownIcon />
          {m(AVALON_SPACE_COPY.showMore)}
        </Button>
      )}
      {shut || notes.draftKey === null ? null : (
        <EngineNoteBox
          key={notes.draftKey}
          host={host}
          draftKey={notes.draftKey}
          space={space}
          notes={notes}
        />
      )}

      <ExpandedImageDialogHost threadKey={previewKey} />
      <AvalonConfirm
        ask={
          removing === null
            ? null
            : {
                title: m(AVALON_ENGINE_NOTES_COPY.removeTitle),
                detail: m(AVALON_ENGINE_NOTES_COPY.removeDetail),
                action: m(AVALON_ENGINE_NOTES_COPY.remove),
                destructive: true,
              }
        }
        notReady={notes.removingId !== null}
        after={list}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing !== null) void notes.remove(removing.noteId);
        }}
      />
    </section>
  );
}

/** One change on a line: what, then who and when. All it changed only when every change is asked for. */
function ChangeRow(props: {
  readonly entry: AvalonEngineHistoryEntry;
  readonly now: number;
  readonly zone: string | undefined;
  readonly locale: string | undefined;
  /** With what it started with, and what belongs to the record. */
  readonly all: boolean;
  readonly undo: React.ReactNode;
  readonly onOpen: (row: { readonly id: string; readonly kind: string }) => void;
}) {
  const { entry } = props;
  const gt = useGT();
  const m = useMessages();
  const line = avalonEngineHistoryLine(entry, {
    now: props.now,
    zone: props.zone,
    locale: props.locale,
    m,
  });

  // The record itself says what it started with.
  const shownChanges = entry.op === "add" && !props.all ? [] : avalonEngineHistoryChanges(entry);
  const folds = entry.op === "add" && shownChanges.length > AVALON_ENGINE_HISTORY_STARTED_WITH;
  const [unfolded, setUnfolded] = useState(false);

  const provenance = [
    line.forWhom === null ? null : gt`for ${line.forWhom}`,
    line.through === null ? null : gt`through ${line.through}`,
  ].filter((part): part is string => part !== null);

  return (
    <div className="flex min-w-0 gap-2.5 text-sm" data-engine-history-seq={entry.seq}>
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <ChangeIcon entry={entry} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="text-foreground wrap-anywhere">
          {entry.summary}{" "}
          <span className="text-xs text-muted-foreground">
            {[line.who, ...provenance, line.when].filter((part) => part !== null).join(", ")}
          </span>
        </p>

        {!entry.record.own && entry.record.gone !== true ? (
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
            {m(AVALON_ENGINE_PAGE_COPY.startedWith(shownChanges.length))}
          </Button>
        ) : shownChanges.length > 0 ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            {shownChanges.map((change) => (
              <FieldDiff key={change.field} change={change} isAdd={entry.op === "add"} />
            ))}
          </div>
        ) : null}
      </div>
      {props.undo}
    </div>
  );
}

function FieldDiff(props: {
  readonly change: AvalonEngineHistoryFieldChange;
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
