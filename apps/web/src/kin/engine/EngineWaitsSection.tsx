import { kinSpaceWaitDetail } from "@t3tools/client-runtime/kin/engine/waits";
import type { EnvironmentId, KinEngineWaitItem, KinOrgId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { cn } from "../../lib/utils";
import { SPACE_RAISED, SPACE_ROW_STATES } from "../space/surfaces";

/** Waiting records from live Spaces, drawn as cards inside Waiting on you. */
export function EngineWaitsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly items: ReadonlyArray<KinEngineWaitItem>;
  readonly nowMs: number;
}) {
  const gt = useGT();
  if (props.items.length === 0) return null;
  const now = new Date(props.nowMs);
  return (
    <ul className="flex flex-col gap-3" data-kin-engine-waits="">
      {props.items.map((item) => {
        const detail = kinSpaceWaitDetail(item, now);
        return (
          <li
            key={`${item.recordId}:${item.wait}`}
            className={cn("overflow-hidden rounded-xl", SPACE_RAISED)}
          >
            <Link
              to="/kin/$environmentId/$orgId/engine/$space"
              params={{
                environmentId: props.environmentId,
                orgId: props.orgId,
                space: item.space,
              }}
              search={{ record: item.recordId }}
              className={cn("flex items-start gap-3 px-4 py-3.5", SPACE_ROW_STATES)}
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 truncate text-sm font-medium text-foreground">
                    {item.title}
                  </span>
                  {item.late ? (
                    <Badge size="sm" variant="warning">
                      {gt`Late`}
                    </Badge>
                  ) : null}
                </div>
                <span className="truncate text-xs text-muted-foreground">{detail}</span>
              </div>
              <ChevronRightIcon
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
