import {
  kinReviewStatusLine,
  type KinChoiceCardView,
} from "@t3tools/client-runtime/kin/kinChoicePresentation";
import type { KinPersonId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  MinusCircleIcon,
  XCircleIcon,
} from "lucide-react";

export interface KinReviewStatusLineProps {
  readonly choice: KinChoiceCardView;
  readonly viewerPersonId: KinPersonId | null;
  readonly now: Date;
  readonly question: string;
  readonly outcome: string | null;
  readonly lesson: string | null;
  readonly undo: ReactNode;
  readonly notice: ReactNode;
  readonly children: ReactNode;
}

export function KinReviewStatusLine(props: KinReviewStatusLineProps) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const line = kinReviewStatusLine(props.choice, props.viewerPersonId, props.now);
  if (line === null) return props.children;
  const warning = props.choice.send?.answer?.warn === true ? props.choice.send.answer.text : null;
  const failed = line.tone === "failed" || warning !== null;
  const Icon = failed
    ? AlertCircleIcon
    : line.tone === "done"
      ? CheckCircle2Icon
      : line.tone === "declined"
        ? XCircleIcon
        : MinusCircleIcon;
  const iconTone = failed
    ? "text-destructive"
    : line.tone === "done"
      ? "text-success"
      : "text-muted-foreground";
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
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="inline-flex min-h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-left transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Icon aria-hidden className={`size-3.5 shrink-0 ${iconTone}`} />
          <span className="min-w-0 truncate">
            <span
              className={failed ? "font-medium text-destructive" : "font-medium text-foreground/80"}
            >
              {status}
            </span>
            {summary === status ? null : ` · ${summary}`}
          </span>
          {expanded ? (
            <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-60" />
          ) : (
            <ChevronRightIcon aria-hidden className="size-3 shrink-0 opacity-60" />
          )}
        </button>
        {props.lesson === null ? null : <span role="status">{props.lesson}</span>}
        {props.undo}
      </div>
      {props.notice}
      {expanded ? (
        <div className="mt-2 rounded-xl border border-border/60 bg-card/60 p-3">
          {props.children}
        </div>
      ) : null}
    </section>
  );
}
