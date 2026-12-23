import type {
  AvalonDealNextView,
  AvalonDealRowView,
} from "@t3tools/client-runtime/avalon/avalonDeals";

import { Badge } from "../components/ui/badge";
import { cn } from "../lib/utils";
import { AvalonWorkPrivateMark } from "./AvalonWorkParts";
import { Amount } from "./space/values";

const TONE: Record<AvalonDealNextView["tone"], string> = {
  plain: "text-muted-foreground",
  missing: "text-warning-foreground",
  late: "text-destructive-foreground",
};

/** A deal's next step, or that it has none (amber), or that it is late (red). */
export function AvalonDealNextLine(props: { readonly next: AvalonDealNextView | null }) {
  if (props.next === null) return null;
  return (
    <span className={cn("truncate text-xs", TONE[props.next.tone])} data-tone={props.next.tone}>
      {props.next.text}
    </span>
  );
}

/** A deal as a row: title, client and when, its next step, value, and a pill where asked. */
export function AvalonDealRowButton(props: {
  readonly row: AvalonDealRowView;
  readonly selected: boolean;
  readonly pill?: string;
  readonly onOpen: () => void;
}) {
  const { row } = props;
  return (
    <button
      type="button"
      data-avalon-row={row.key}
      aria-label={row.accessibilityLabel}
      aria-current={props.selected ? true : undefined}
      onClick={props.onOpen}
      className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-[current=true]:bg-accent"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm text-foreground">{row.title}</span>
          {row.private ? <AvalonWorkPrivateMark /> : null}
        </span>
        {row.line === "" ? null : (
          <span className="truncate text-xs text-muted-foreground">{row.line}</span>
        )}
        <AvalonDealNextLine next={row.next} />
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {row.value === null ? null : (
          <Amount text={row.value} className="text-sm font-semibold text-foreground" />
        )}
        {props.pill === undefined ? null : <Badge variant="outline">{props.pill}</Badge>}
      </span>
    </button>
  );
}
