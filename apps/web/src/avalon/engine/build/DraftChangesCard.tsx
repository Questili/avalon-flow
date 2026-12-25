import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "../../../components/ui/collapsible";
import { SpaceCount, SpaceSurface } from "../../space/surfaces";
import { EngineChangeLines } from "../EngineChangeCard";

/** What the last save changed in a Space nobody uses yet. */
export function DraftChangesCard({ lines }: { readonly lines: ReadonlyArray<string> }) {
  const gt = useGT();
  const [open, setOpen] = useState(true);
  if (lines.length === 0) return null;
  return (
    <SpaceSurface className="px-4 py-3 sm:px-5" data-engine-draft-changes>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center gap-2 text-start text-sm font-medium text-foreground">
          {open ? (
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate">{gt`What the last save changed`}</span>
          <SpaceCount count={lines.length} />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="pt-3">
            <EngineChangeLines lines={lines} />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </SpaceSurface>
  );
}
