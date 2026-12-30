import { avalonSpaceBlockTitle } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonSpaceBlock } from "@t3tools/contracts/avalonSpace";

import { Amount } from "./values";

/** A list's title, count and tools. A total is shown only where nothing on the page already says it. */
export function BlockHeader(props: {
  readonly block: AvalonSpaceBlock;
  readonly count?: number;
  readonly total?: string | null;
  /** A list's own tools (whose, search, filter, view). */
  readonly tools?: React.ReactNode;
}) {
  const { block } = props;
  return (
    <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">
          {avalonSpaceBlockTitle(block)}
        </h2>
        {props.count === undefined ? null : (
          <span className="shrink-0 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-xs leading-none font-medium tabular-nums text-foreground/70">
            {props.count}
          </span>
        )}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-3">
        {props.total === undefined || props.total === null ? null : (
          <Amount text={props.total} className="text-sm font-semibold text-foreground" />
        )}
      </div>
      {props.tools}
    </div>
  );
}
