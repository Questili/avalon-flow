import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  avalonPendingRefAbout,
  avalonPendingRefRemove,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { AVALON_WAITING_COPY } from "@t3tools/client-runtime/avalon/avalonWaiting";
import type { AvalonComposerContext } from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import { useGT, useMessages } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BookmarkIcon,
  FileTextIcon,
  LayoutGridIcon,
  PencilIcon,
  ReplyIcon,
  SendHorizontalIcon,
  XIcon,
} from "lucide-react";

import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";

function PendingRefIcon(props: { readonly tag: AvalonMessageRef["_tag"] }) {
  if (props.tag === "space")
    return <LayoutGridIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  if (props.tag === "record")
    return <BookmarkIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
  return <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
}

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
  const m = useMessages();
  const { context, queue } = props;
  if (context.empty) return null;
  const ours = context.queued.filter((row) => row.canAct).length;
  const pendingLabel =
    context.pendingRef === null ? null : avalonDocRefLabel(context.pendingRef.ref);
  return (
    <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col divide-y divide-border rounded-xl border border-border bg-muted/40 text-xs">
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
      {context.pendingRef === null || pendingLabel === null ? null : (
        <div className="flex min-h-8 items-center gap-1.5 ps-2 pe-1">
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-xs text-foreground">
            <PendingRefIcon tag={context.pendingRef.ref._tag} />
            <span className="truncate">{m(avalonPendingRefAbout(pendingLabel))}</span>
          </span>
          <span className="flex-1" />
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={m(avalonPendingRefRemove(pendingLabel))}
            onClick={() => {
              props.onClearRef();
              props.onDone();
            }}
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
