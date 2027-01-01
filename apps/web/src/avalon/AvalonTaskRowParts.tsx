import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonRecordState } from "@t3tools/contracts/avalonWork";

import { Button } from "../components/ui/button";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";

const TICK_LABEL = { done: AVALON_WORK_COPY.done, reopen: AVALON_WORK_COPY.reopen } as const;

/** The one coloured word a task's line leads with: late in red, due today in amber, working in blue. */
export const AVALON_TASK_LEAD_TONE = {
  late: "text-destructive-foreground",
  soon: "text-warning-foreground",
  working: "text-update-foreground",
} as const;

/** A row's line with the number in it in one piece: a narrow screen parts "INV/26-27/001" at its hyphen. */
export function AvalonNumberedLine(props: {
  readonly line: string;
  readonly number: string | undefined;
}) {
  const { line, number = "" } = props;
  const at = number === "" ? -1 : line.indexOf(number);
  if (at < 0) return line;
  return (
    <>
      {line.slice(0, at)}
      <span className="inline-block max-w-full">{number}</span>
      {line.slice(at + number.length)}
    </>
  );
}

/**
 * A task's state circle: a button that marks it done or reopens it where the reader may, else
 * the state's mark alone. Tasks and every Space list of tasks draw the same one.
 */
export function AvalonTaskTick(props: {
  readonly state: AvalonRecordState;
  /** What a press does; null where this reader, browser or host can't change it. */
  readonly tick: "done" | "reopen" | null;
  readonly title: string;
  /** What the press is called, when it isn't the usual Mark done or Reopen. */
  readonly label?: string | undefined;
  readonly saving: boolean;
  readonly onTick: (to: "done" | "open") => void;
}) {
  const { tick } = props;
  const label = tick === null ? "" : (props.label ?? TICK_LABEL[tick]);
  if (tick === null)
    return (
      <span className="mt-1.5 flex size-7 shrink-0 items-center justify-center sm:size-6">
        <AvalonWorkStateIcon state={props.state} />
      </span>
    );
  return (
    <span className="pt-1.5" data-avalon-tick>
      <Button
        size="icon-xs"
        variant="ghost"
        // Not `disabled`, which would take the keyboard off it.
        aria-disabled={props.saving || undefined}
        aria-label={`${label}: ${props.title}`}
        title={label}
        // The second click of a double click would land on the flipped circle and undo it.
        onClick={(event) =>
          event.detail > 1 || props.saving
            ? undefined
            : props.onTick(tick === "done" ? "done" : "open")
        }
      >
        <AvalonWorkStateIcon state={props.state} />
      </Button>
    </span>
  );
}
