import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "../../../components/ui/collapsible";
import { SpaceCount, SpaceSurface } from "../../space/surfaces";

/** Plain-word summary of what changed since the previous revision and compared with live. */
export function DraftChangesCard(props: {
  readonly isNew: boolean;
  readonly sinceLast: ReadonlyArray<string>;
  readonly sinceLive: ReadonlyArray<string>;
  readonly defaultOpen?: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(props.defaultOpen ?? props.sinceLast.length > 0);
  // A line said under the last draft isn't said again in the list against live.
  const besides = props.sinceLive.filter((line) => !props.sinceLast.includes(line));
  if (props.sinceLast.length + besides.length === 0) return null;

  const heading =
    props.sinceLast.length > 0
      ? gt`What changed since the last draft`
      : props.isNew
        ? gt`What this Space includes`
        : gt`What changes from the live Space`;

  return (
    <SpaceSurface className="px-4 py-3 sm:px-5" data-engine-draft-changes>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center gap-2 text-start text-sm font-medium text-foreground">
          {open ? (
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate">{heading}</span>
          <SpaceCount
            count={props.sinceLast.length > 0 ? props.sinceLast.length : props.sinceLive.length}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col gap-3 pt-3">
            {props.sinceLast.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  {gt`Since the previous draft`}
                </p>
                <ul className="flex list-disc flex-col gap-1 ps-4 text-sm text-foreground">
                  {props.sinceLast.map((line) => (
                    <li key={line} className="wrap-anywhere">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {besides.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                {props.sinceLast.length > 0 ? (
                  <p className="text-xs font-medium text-muted-foreground">
                    {props.isNew ? gt`Also in this Space` : gt`Also different from live`}
                  </p>
                ) : null}
                <ul className="flex list-disc flex-col gap-1 ps-4 text-sm text-muted-foreground">
                  {besides.map((line) => (
                    <li key={line} className="wrap-anywhere">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </SpaceSurface>
  );
}
