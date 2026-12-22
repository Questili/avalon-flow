import {
  avalonStopDialogCopy,
  type AvalonStopDialogCopy,
  type AvalonStopDialogRow,
  type AvalonStopDialogView,
} from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { useMessages } from "gt-react";
import { useRef, type RefObject } from "react";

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
import { AvalonAvatar } from "./AvalonAvatar";

/**
 * A group chat's Stop: first what it does (agents only, never people), then which agents. One
 * dialog, since a stop is urgent; the two parts are apart so either can become its own step.
 * Cancel takes first focus, so a stray Enter stops nothing.
 */
export function AvalonStopDialog(props: {
  readonly open: boolean;
  readonly view: AvalonStopDialogView;
  readonly agentNames: ReadonlyMap<string, string>;
  /** A stop was asked from this dialog: Cancel reads Close, and an emptied list closes it. */
  readonly sent: boolean;
  /** The host's refusal: said in place of the choices, with only Close. */
  readonly refused: string | null;
  readonly onStop: (wakeupId: string) => void;
  readonly onStopAll: (wakeupIds: ReadonlyArray<string>) => void;
  readonly onClose: () => void;
  readonly returnFocus: RefObject<HTMLElement | null>;
}) {
  const copy = avalonStopDialogCopy(useMessages());
  const name = (agentId: string) => props.agentNames.get(agentId) ?? agentId;
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <AlertDialogPopup initialFocus={cancel} finalFocus={props.returnFocus}>
        <AvalonStopDialogIntro
          copy={copy}
          title={props.view.kind === "one" ? copy.titleOne(name(props.view.row.agentId)) : null}
        />
        <AvalonStopDialogChoices
          copy={copy}
          view={props.view}
          name={name}
          sent={props.sent}
          refused={props.refused}
          cancelRef={cancel}
          onStop={props.onStop}
          onStopAll={props.onStopAll}
        />
      </AlertDialogPopup>
    </AlertDialog>
  );
}

/** Part one: what this Stop is for. */
function AvalonStopDialogIntro(props: {
  readonly copy: AvalonStopDialogCopy;
  /** The one agent's own title; null for the chat's agents. */
  readonly title: string | null;
}) {
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{props.title ?? props.copy.title}</AlertDialogTitle>
      <AlertDialogDescription>{props.copy.line}</AlertDialogDescription>
    </AlertDialogHeader>
  );
}

/** Part two: which agents, live, with Stop each, Stop all, and Cancel. */
function AvalonStopDialogChoices(props: {
  readonly copy: AvalonStopDialogCopy;
  readonly view: AvalonStopDialogView;
  readonly name: (agentId: string) => string;
  readonly sent: boolean;
  readonly refused: string | null;
  readonly cancelRef: RefObject<HTMLButtonElement | null>;
  readonly onStop: (wakeupId: string) => void;
  readonly onStopAll: (wakeupIds: ReadonlyArray<string>) => void;
}) {
  const { copy, name, sent, refused, cancelRef, onStop, onStopAll } = props;
  const view: AvalonStopDialogView = refused === null ? props.view : { kind: "none" };
  const rows = view.kind === "none" ? [] : view.kind === "one" ? [view.row] : view.rows;
  const failed = rows.filter((row) => row.stop === "failed");
  const [firstFailed] = failed;
  const problem =
    firstFailed === undefined
      ? null
      : failed.length === 1
        ? copy.failedOne(name(firstFailed.agentId))
        : copy.failedSome;
  return (
    <>
      <div className="flex flex-col gap-3 px-6 pb-4">
        {refused !== null ? (
          <p role="alert" className="text-sm text-foreground">
            {refused}
          </p>
        ) : view.kind === "none" ? (
          <p role="status" className="text-sm text-muted-foreground">
            {copy.noneLeft}
          </p>
        ) : (
          <ul aria-label={copy.listLabel} className="flex flex-col gap-2">
            {rows.map((row) => (
              <AvalonStopDialogAgent
                key={row.wakeupId}
                copy={copy}
                row={row}
                name={name(row.agentId)}
                // One agent's Stop is the footer's; several each carry their own.
                onStop={view.kind === "several" ? () => onStop(row.wakeupId) : null}
              />
            ))}
          </ul>
        )}
        {problem === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {problem}
          </p>
        )}
      </div>
      <AlertDialogFooter>
        <AlertDialogClose ref={cancelRef} render={<Button variant="outline" />}>
          {sent || refused !== null || view.kind === "none" ? copy.close : copy.cancel}
        </AlertDialogClose>
        {view.kind === "one" ? (
          <AvalonStopDialogOne copy={copy} row={view.row} name={name} onStop={onStop} />
        ) : view.kind === "several" && view.stopAll !== null ? (
          <Button variant="destructive" onClick={() => onStopAll(view.stopAll ?? [])}>
            {copy.stopAll}
          </Button>
        ) : null}
      </AlertDialogFooter>
    </>
  );
}

function AvalonStopDialogOne(props: {
  readonly copy: AvalonStopDialogCopy;
  readonly row: AvalonStopDialogRow;
  readonly name: (agentId: string) => string;
  readonly onStop: (wakeupId: string) => void;
}) {
  const stopping = props.row.stop === "stopping";
  return (
    <Button
      variant="destructive"
      // Stays focusable while stopping, so a keyboard user's place is kept.
      aria-disabled={stopping || undefined}
      onClick={() => {
        if (!stopping) props.onStop(props.row.wakeupId);
      }}
    >
      {stopping ? props.copy.stopping : props.copy.stopAgent(props.name(props.row.agentId))}
    </Button>
  );
}

function AvalonStopDialogAgent(props: {
  readonly copy: AvalonStopDialogCopy;
  readonly row: AvalonStopDialogRow;
  readonly name: string;
  readonly onStop: (() => void) | null;
}) {
  const { copy, row } = props;
  return (
    <li className="flex min-h-10 items-center gap-3">
      <AvalonAvatar avatar={avalonAgentAvatar(row.agentId)} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium wrap-anywhere text-foreground">{props.name}</p>
        {row.doing === null ? null : (
          <p className="truncate text-xs text-muted-foreground">{row.doing}</p>
        )}
      </div>
      {row.stop === "stopping" && props.onStop !== null ? (
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          {copy.stopping}
        </span>
      ) : row.stop === "finished" ? (
        <span role="status" className="shrink-0 text-xs text-muted-foreground">
          {copy.nothingWasRunning}
        </span>
      ) : props.onStop === null ? null : (
        <Button
          size="sm"
          variant="destructive-outline"
          className="shrink-0"
          aria-label={copy.stopAgent(props.name)}
          onClick={props.onStop}
        >
          {copy.stop}
        </Button>
      )}
    </li>
  );
}
