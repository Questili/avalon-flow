import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import type { AvalonRecordState } from "@t3tools/contracts";

import { Button } from "../components/ui/button";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";

const TICK_LABEL = { done: AVALON_WORK_COPY.done, reopen: AVALON_WORK_COPY.reopen } as const;

/** The one coloured word a task's line leads with: late in red, due today in amber, working in blue. */
export const AVALON_TASK_LEAD_TONE = {
  late: "text-destructive-foreground",
  soon: "text-warning-foreground",
  working: "text-update-foreground",
} as const;

/** A task row's open area: the title and its line, one press target. */
export const AVALON_TASK_ROW_OPEN =
  "flex min-w-0 flex-col gap-0.5 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent";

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
    <span className="pt-1.5">
      <Button
        size="icon-xs"
        variant="ghost"
        disabled={props.saving}
        aria-label={`${label}: ${props.title}`}
        title={label}
        // The second click of a double click would land on the flipped circle and undo it.
        onClick={(event) =>
          event.detail > 1 ? undefined : props.onTick(tick === "done" ? "done" : "open")
        }
      >
        <AvalonWorkStateIcon state={props.state} />
      </Button>
    </span>
  );
}
