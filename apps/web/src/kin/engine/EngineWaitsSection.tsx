import { kinSpaceWaitDetail } from "@t3tools/client-runtime/kin/engine/waits";
import type { EnvironmentId, KinEngineWaitItem, KinOrgId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { KIN_TASK_LEAD_TONE } from "../KinTaskRowParts";
import { SPACE_HAIRLINE, SPACE_ROW_STATES, SpaceSurface } from "../space/surfaces";

/** Waiting records from live Spaces, as one list inside Waiting on you. */
export function EngineWaitsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly items: ReadonlyArray<KinEngineWaitItem>;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  if (props.items.length === 0) return null;
  return (
    <SpaceSurface className="overflow-hidden">
      <ul className={cn("flex flex-col divide-y", SPACE_HAIRLINE)} data-kin-engine-waits="">
        {props.items.map((item) => {
          // Late is said once, in its own colour, before the line.
          const detail = kinSpaceWaitDetail(
            { ...item, late: false },
            { now: props.nowMs, locale, m },
          );
          return (
            <li key={`${item.recordId}:${item.wait}`}>
              <Link
                to="/kin/$environmentId/$orgId/engine/$space"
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
                  <span className="flex min-w-0 gap-2 text-xs text-muted-foreground">
                    {item.late ? (
                      <span className={cn("shrink-0 font-medium", KIN_TASK_LEAD_TONE.late)}>
                        {gt`Late`}
                      </span>
                    ) : null}
                    <span className="min-w-0 truncate">{detail}</span>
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
      </ul>
    </SpaceSurface>
  );
}
