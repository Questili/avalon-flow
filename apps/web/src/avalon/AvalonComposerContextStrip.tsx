import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import { AVALON_WAITING_COPY } from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonComposerContext } from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PencilIcon,
  ReplyIcon,
  SendHorizontalIcon,
  XIcon,
} from "lucide-react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { AvalonDocRefMark } from "./AvalonMessageRows";

/** What the queue offers on each row; edit puts the message back in the box. */
export interface AvalonComposerQueueActions {
  readonly sendNow: (id: string) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly edit: (id: string) => Promise<boolean>;
  readonly sendAll: () => Promise<void>;
  /** Moves a message to `to` (0 goes next); null where the order can't change here. */
  readonly move: ((id: string, to: number) => void) | null;
}

/**
 * Everything attached over the box in one bar: the message being answered, the doc section pointed
 * at, and the messages queued to go after the reply, first to go first. Each has its own way out.
 */
export function AvalonComposerContextStrip(props: {
  readonly context: AvalonComposerContext;
  readonly onClearReply: () => void;
  readonly onClearRef: () => void;
  readonly queue: AvalonComposerQueueActions;
  /** Puts the caret back in the box after an action that leaves the bar. */
  readonly onDone: () => void;
}) {
  const gt = useGT();
  const { context, queue } = props;
  if (context.empty) return null;
  const ours = context.queued.filter((row) => row.canAct).length;
  return (
    <div className="flex flex-col divide-y divide-border rounded-xl border border-border bg-muted/40 text-xs">
      {context.replyTo === null ? null : (
        <div className="flex min-h-8 items-center gap-1.5 ps-3 pe-1">
          <ReplyIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <p className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="shrink-0 text-muted-foreground">
              {gt`Replying to ${{ author: context.replyTo.author }}`}
            </span>
            <span className="min-w-0 truncate text-foreground">{context.replyTo.line}</span>
          </p>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Cancel reply`}
            onClick={() => {
              props.onClearReply();
              props.onDone();
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {context.pendingRef === null ? null : (
        <div className="flex min-h-8 items-center gap-1 ps-2 pe-1">
          <AvalonDocRefMark label={avalonDocRefLabel(context.pendingRef.ref)} />
          <span className="flex-1" />
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Remove ${{ label: avalonDocRefLabel(context.pendingRef.ref) }}`}
            onClick={props.onClearRef}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {context.queued.length === 0 ? null : (
        <section aria-label={AVALON_WAITING_COPY.listLabel} className="flex flex-col gap-0.5 py-1">
          <div className="flex min-h-6 items-center justify-between gap-2 ps-3 pe-1">
            <span className="text-muted-foreground">{context.queuedCount}</span>
            {ours < 2 ? null : (
              <Button size="xs" variant="ghost-muted" onClick={() => void queue.sendAll()}>
                {AVALON_WAITING_COPY.sendAll}
              </Button>
            )}
          </div>
          <ol className="flex flex-col gap-0.5">
            {context.queued.map((row, index) => (
              <li
                key={row.id}
                aria-label={AVALON_WAITING_COPY.position(row.position, context.queued.length)}
                className="flex min-w-0 items-center gap-1.5 ps-3 pe-1"
              >
                <span aria-hidden className="w-3 shrink-0 text-muted-foreground tabular-nums">
                  {row.position}
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-foreground">{row.line}</span>
                  {row.error === null ? null : (
                    <span role="alert" className="text-destructive-foreground">
                      {row.error}
                    </span>
                  )}
                </div>
                <span
                  className={cn(
                    "shrink-0",
                    row.waiting ? "text-muted-foreground" : "text-warning-foreground",
                  )}
                >
                  {row.status}
                </span>
                {/* Another open window sends it; this one only shows it. */}
                {!row.canAct ? null : (
                  <>
                    {queue.move === null ? null : (
                      <>
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`${AVALON_WAITING_COPY.moveUp}: ${row.line}`}
                          disabled={!row.canMoveUp}
                          onClick={() => queue.move?.(row.id, index - 1)}
                        >
                          <ArrowUpIcon />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          aria-label={`${AVALON_WAITING_COPY.moveDown}: ${row.line}`}
                          disabled={!row.canMoveDown}
                          onClick={() => queue.move?.(row.id, index + 1)}
                        >
                          <ArrowDownIcon />
                        </Button>
                      </>
                    )}
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={`${AVALON_WAITING_COPY.sendNow}: ${row.line}`}
                      onClick={() => void queue.sendNow(row.id)}
                    >
                      <SendHorizontalIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={`${AVALON_WAITING_COPY.edit}: ${row.line}`}
                      onClick={() =>
                        void queue.edit(row.id).then((taken) => {
                          if (taken) props.onDone();
                        })
                      }
                    >
                      <PencilIcon />
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={`${AVALON_WAITING_COPY.remove}: ${row.line}`}
                      onClick={() => void queue.remove(row.id)}
                    >
                      <XIcon />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
