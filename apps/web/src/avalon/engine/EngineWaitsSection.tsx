import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonMoneyText } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  type AvalonOpenBillBatch,
  avalonSpaceWaitParts,
  type AvalonSpaceWaitRow,
} from "@t3tools/client-runtime/avalon/engine/waits";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { AVALON_BILLS_PATH } from "../avalonPlaceSearch";
import { AVALON_TASK_LEAD_TONE } from "../AvalonTaskRowParts";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";

/** Waiting records from live Spaces and scanned bills to decide on, as one list on Home. */
export function EngineWaitsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly rows: ReadonlyArray<AvalonSpaceWaitRow>;
  readonly batches: ReadonlyArray<AvalonOpenBillBatch>;
  readonly nowMs: number;
  readonly onUnfold: (key: string) => void;
}) {
  const m = useMessages();
  if (props.rows.length === 0 && props.batches.length === 0) return null;
  const now = new Date(props.nowMs);
  return (
    <SpaceSurface className="overflow-hidden">
      <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-avalon-engine-waits="">
        {props.rows.map((row) => {
          if (row._tag === "alike")
            return (
              <li key={row.key}>
                <button
                  type="button"
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-start",
                    SPACE_ROW_STATES,
                  )}
                  onClick={() => props.onUnfold(row.key)}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-sm font-medium text-foreground">
                      {row.title}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">{row.detail}</span>
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground/60"
                  />
                </button>
              </li>
            );
          if (row._tag === "rest")
            return (
              <li key={row.key}>
                <button
                  type="button"
                  className={cn(
                    "flex min-h-12 w-full items-center gap-3 px-4 py-2 text-start text-sm text-muted-foreground",
                    SPACE_ROW_STATES,
                  )}
                  onClick={() => props.onUnfold(row.key)}
                >
                  <span className="min-w-0 flex-1">
                    {row.count === null
                      ? m(AVALON_ENGINE_PAGE_COPY.moreIn(row.spaceName))
                      : m(AVALON_ENGINE_PAGE_COPY.countMoreIn(row.count, row.spaceName))}
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className="size-4 shrink-0 text-muted-foreground/60"
                  />
                </button>
              </li>
            );
          const { item } = row;
          const { due, rest } = avalonSpaceWaitParts(item, now);
          return (
            <li key={row.key}>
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
                {item.amount === undefined ? null : (
                  <span className="shrink-0 text-sm font-medium text-foreground tabular-nums">
                    {avalonMoneyText(item.amount)}
                  </span>
                )}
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
