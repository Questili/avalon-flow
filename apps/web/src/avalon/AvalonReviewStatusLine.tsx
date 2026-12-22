import {
  avalonReviewStatusLine,
  type AvalonChoiceCardView,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import type { AvalonPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";

export interface AvalonReviewStatusLineProps {
  readonly choice: AvalonChoiceCardView;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly now: Date;
  readonly question: string;
  readonly outcome: string | null;
  readonly lesson: string | null;
  readonly undo: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}

export function AvalonReviewStatusLine(props: AvalonReviewStatusLineProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const line = avalonReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const mark =
    warning !== null
      ? "!"
      : line.tone === "done"
        ? "✓"
        : line.tone === "declined"
          ? "✕"
          : line.tone === "failed"
            ? "!"
            : "–";
  const to = props.choice.send?.edit?.to;
  const summary = to ? gt`Email to ${{ to }}` : props.question;
  const status =
    warning ??
    props.outcome ??
    (props.choice.send !== null && line.tone === "declined"
      ? gt`Declined`
      : props.choice.send !== null &&
          line.tone === "done" &&
          props.choice.send.outcome?.tone !== "pending"
        ? gt`Confirmed`
        : line.text);
  return (
    <section className="min-w-0">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {expanded ? (
            <ChevronDownIcon className="size-3.5 shrink-0" />
          ) : (
            <ChevronRightIcon className="size-3.5 shrink-0" />
          )}
          <span className="truncate">
            <span aria-hidden>{mark} </span>
            <span
              className={
                line.tone === "failed" || warning !== null
                  ? "text-destructive-foreground"
                  : "font-medium"
              }
            >
              {status}
            </span>
            {summary === status ? null : ` · ${summary}`}
          </span>
        </button>
        {props.lesson === null ? null : <span role="status">{props.lesson}</span>}
        {props.undo}
      </div>
      {props.notice}
      {expanded ? props.children : null}
    </section>
  );
}
