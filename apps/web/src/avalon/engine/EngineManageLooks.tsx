import { AVALON_LOOK_COPY } from "@t3tools/client-runtime/avalon/engine/prints";
import { useMessages } from "gt-react";

import { Button } from "../../components/ui/button";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { useAvalonSpaceLooks } from "./avalonEngineGovernHooks";
import { ManageNotice } from "./engineManageParts";

/** The company's own look for what this Space prints, and the ways back. Nothing when it has none. */
export function EngineManageLooks({ target, space, online }: EngineManagePartProps) {
  const m = useMessages();
  const { looks, gone, may, busy, problem, undo, remove } = useAvalonSpaceLooks(
    target,
    space.space,
  );
  if (looks.length === 0 && gone === null) return null;
  const blocked = busy || !online || !may;
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-looks>
      <SpaceHeading title={m(AVALON_LOOK_COPY.title)} />
      <ManageNotice online may problem={problem} />
      {looks.map((one) => (
        <div key={one.name} className="flex flex-col gap-2">
          <p className="text-sm text-foreground wrap-anywhere">{one.title}</p>
          {one.detail === null ? null : (
            <p className="text-xs text-muted-foreground">{m(one.detail)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => void undo(one.name)}
            >
              {m(AVALON_LOOK_COPY.undo)}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={blocked}
              onClick={() => void remove(one.name)}
            >
              {m(AVALON_LOOK_COPY.usePlain)}
            </Button>
          </div>
        </div>
      ))}
      {gone === null ? null : (
        <div className="flex flex-col items-start gap-2" role="status">
          <p className="text-sm text-foreground wrap-anywhere">{gone.title}</p>
          <p className="text-xs text-muted-foreground">{m(AVALON_LOOK_COPY.removed)}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={blocked}
            onClick={() => void undo(gone.name)}
          >
            {m(AVALON_LOOK_COPY.bringBack)}
          </Button>
        </div>
      )}
    </SpaceSurface>
  );
}
