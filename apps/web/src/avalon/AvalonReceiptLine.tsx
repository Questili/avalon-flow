import type { AvalonCardReceiptTone } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  MinusCircleIcon,
  XCircleIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { AvalonCardPresses } from "./AvalonCardPresses";
import { avalonTakeOver } from "./avalonFocus";

const ICONS = {
  done: { Icon: CheckCircle2Icon, className: "text-success" },
  declined: { Icon: XCircleIcon, className: "text-muted-foreground" },
  failed: { Icon: AlertCircleIcon, className: "text-destructive" },
  muted: { Icon: MinusCircleIcon, className: "text-muted-foreground" },
} as const satisfies Record<AvalonCardReceiptTone, unknown>;

/**
 * A settled card as one quiet line: how it ended and what it was, with its one remaining tap
 * beside it. With `children`, the line opens to show the card it stands for.
 */
export function AvalonReceiptLine(props: {
  readonly tone: AvalonCardReceiptTone;
  readonly status: string;
  readonly summary?: string | null;
  /** The tap still open on a settled card, such as Undo or Start again. */
  readonly action?: ReactNode;
  /** A tap's outcome, shown under the line even while it is folded. */
  readonly notice?: ReactNode;
  readonly children?: ReactNode;
  readonly accessibilityLabel?: string | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const { Icon, className } = ICONS[props.tone];
  const opens = props.children !== undefined && props.children !== null;
  const summary = props.summary == null || props.summary === props.status ? null : props.summary;
  const line = (
    <>
      <Icon aria-hidden data-tone={props.tone} className={cn("size-3.5 shrink-0", className)} />
      <span className="min-w-0 truncate">
        <span
          className={cn(
            "font-medium",
            props.tone === "failed" ? "text-destructive" : "text-foreground/80",
          )}
        >
          {props.status}
        </span>
        {summary === null ? null : ` · ${summary}`}
      </span>
    </>
  );
  const pill =
    "inline-flex min-h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border/60 bg-muted/40 px-2.5 py-1 text-left";
  return (
    <section
      ref={avalonTakeOver}
      tabIndex={-1}
      aria-label={props.accessibilityLabel}
      className="min-w-0"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {opens ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
            className={cn(
              pill,
              "transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            )}
          >
            {line}
            {expanded ? (
              <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-60" />
            ) : (
              <ChevronRightIcon aria-hidden className="size-3 shrink-0 opacity-60" />
            )}
          </button>
        ) : (
          <span className={pill}>{line}</span>
        )}
        {props.action == null ? null : (
          <AvalonCardPresses row={props.status} className="contents">
            {props.action}
          </AvalonCardPresses>
        )}
      </div>
      {props.notice}
      {expanded && opens ? <div className="mt-2 min-w-0">{props.children}</div> : null}
    </section>
  );
}
