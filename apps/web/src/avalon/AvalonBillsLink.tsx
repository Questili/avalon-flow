import { avalonBillsEntry } from "@t3tools/client-runtime/avalon/avalonBills";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { useAvalonBillBatches, useAvalonCanScanBills } from "./useAvalonBills";
import { useNowMinuteMs } from "./useAvalonClock";
import type { AvalonWorkTarget } from "./useAvalonWork";

export const OPENS =
  "rounded-md outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/** On Expenses, one quiet line to Scanned bills: once there are any, or for who may scan. */
export function AvalonBillsLink(
  props: AvalonWorkTarget & { readonly onOpen: (batchId: string | null) => void },
) {
  const { allowed, state } = useAvalonBillBatches(props);
  const canScan = useAvalonCanScanBills(props);
  const nowMs = useNowMinuteMs();
  if (!allowed || state._tag !== "ready") return null;
  const entry = avalonBillsEntry(state.value.batches, new Date(nowMs), canScan);
  if (entry === null) return null;
  return (
    <button
      type="button"
      onClick={() => props.onOpen(entry.batchId)}
      className={cn("flex w-full items-center gap-3 px-2 py-1.5 text-start", OPENS)}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm text-foreground">{entry.label}</span>
        <span className="truncate text-xs text-muted-foreground">{entry.detail}</span>
      </span>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
}
