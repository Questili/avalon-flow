import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import {
  type AvalonOpenBillBatch,
  avalonSpaceWaitParts,
} from "@t3tools/client-runtime/avalon/engine/waits";
import type { EnvironmentId, AvalonEngineWaitItem, AvalonOrgId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { AVALON_BILLS_PATH } from "../avalonPlaceSearch";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";

/** Waiting records from live Spaces and scanned bills to decide on, as one list inside Waiting on you. */
export function EngineWaitsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly items: ReadonlyArray<AvalonEngineWaitItem>;
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
  readonly nowMs: number;
}) {
  if (props.items.length === 0 && props.batches.length === 0) return null;
  const now = new Date(props.nowMs);
  return (
    <SpaceSurface className="overflow-hidden">
      <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-avalon-engine-waits="">
        {props.items.map((item) => {
          const { due, rest } = avalonSpaceWaitParts(item, now);
          return (
            <li key={`${item.recordId}:${item.wait}`}>
              <Link
                to="/avalon/$environmentId/$orgId/engine/$space"
                params={{
                  environmentId: props.environmentId,
                  orgId: props.orgId,
                  space: item.space,
                }}
                search={{ record: item.recordId }}
                className={cn("flex min-h-12 items-center gap-3 px-4 py-2", SPACE_ROW_STATES)}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="line-clamp-2 text-sm font-medium text-foreground wrap-anywhere">
                    {item.title}
                  </span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {due === null ? null : (
                      <span className={item.late ? AVALON_TASK_LEAD_TONE.late : undefined}>
                        {due}
                      </span>
                    )}
                    {due === null || rest === "" ? null : " · "}
                    {rest}
                  </span>
                </div>
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
                />
              </Link>
            </li>
          );
        })}
        {props.batches.map((batch) => (
          <li key={batch.batchId}>
            <Link
              to={AVALON_BILLS_PATH}
              params={{ environmentId: props.environmentId, orgId: props.orgId }}
              search={{ batch: batch.batchId }}
              className={cn("flex min-h-12 items-center gap-3 px-4 py-2", SPACE_ROW_STATES)}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="line-clamp-2 text-sm font-medium text-foreground">
                  {AVALON_BILLS.batchTitle(batch.addedAt, now)}
                </span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {AVALON_BILLS.toLookAt(batch.bills)}
                </span>
              </div>
              <ChevronRightIcon
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground/60 rtl:rotate-180"
              />
            </Link>
          </li>
        ))}
      </ul>
    </SpaceSurface>
  );
}
