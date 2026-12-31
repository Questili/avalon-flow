import type { AvalonChoiceCardView } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { useId } from "react";

import { Checkbox } from "../components/ui/checkbox";
import { cn } from "../lib/utils";

/** What one yes does, line by line: each stays ticked unless its person takes it off first. */
export function AvalonChoicePicks(props: {
  readonly picks: NonNullable<AvalonChoiceCardView["picks"]>;
  readonly off: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly onPick: (id: string, keep: boolean) => void;
}) {
  const { picks, off } = props;
  const id = useId();
  return (
    <div className="flex flex-col gap-3 text-xs text-muted-foreground" data-avalon-choice-picks>
      <p className="wrap-anywhere">{picks.before}</p>
      <ul className="flex flex-col divide-y divide-border/70 rounded-lg border border-border">
        {picks.rows.map((row) => {
          const isOn = !off.includes(row.id);
          return (
            <li key={row.id}>
              <label
                htmlFor={`${id}-${row.id}`}
                className="flex cursor-pointer items-start gap-2.5 px-3 py-2.5"
              >
                <Checkbox
                  id={`${id}-${row.id}`}
                  checked={isOn}
                  disabled={props.disabled}
                  aria-describedby={`${id}-${row.id}-more`}
                  onCheckedChange={(keep) => props.onPick(row.id, keep)}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-baseline gap-x-3 text-foreground">
                    <span
                      className={cn("min-w-0 font-medium wrap-anywhere", !isOn && "line-through")}
                    >
                      {row.title}
                    </span>
                    <span className="tabular-nums">{row.amount}</span>
                  </span>
                  <span id={`${id}-${row.id}-more`} className="flex flex-col gap-1">
                    {isOn
                      ? row.lines.map((line) => (
                          <span key={line} className="wrap-anywhere">
                            {line}
                          </span>
                        ))
                      : null}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <p className="whitespace-pre-wrap wrap-anywhere">{picks.after}</p>
    </div>
  );
}
