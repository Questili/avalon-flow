import { AVALON_LOOK_COPY } from "@t3tools/client-runtime/avalon/engine/prints";
import { useMessages } from "gt-react";

import { Button } from "../../components/ui/button";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import type { EngineManagePartProps } from "./engineHost";
import { useAvalonSpaceLooks } from "./avalonEngineGovernHooks";
import { ManageGap, ManageNotice } from "./engineManageParts";

/** The pages this Space prints in a look of the company's own. Nothing when none ever had one. */
export function EngineManageLooks({ target, space, online }: EngineManagePartProps) {
  const m = useMessages();
  const { pages, failed, refresh, may, busy, problem, setLook } = useAvalonSpaceLooks(
    target,
    space.space,
  );
  if (failed !== null)
    return (
      <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-looks>
        <SpaceHeading title={m(AVALON_LOOK_COPY.title)} />
        <ManageGap target={target} state={failed} online={online} onRetry={refresh} />
      </SpaceSurface>
    );
  if (pages.length === 0) return null;
  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-3.5" data-engine-looks>
      <SpaceHeading title={m(AVALON_LOOK_COPY.title)} />
      <ManageNotice online may problem={problem} />
      {pages.map(({ kind, label, on }) => (
        <div key={kind} className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <p className="text-sm text-foreground wrap-anywhere">{label}</p>
            <p className="text-xs text-muted-foreground">
              {m(on ? AVALON_LOOK_COPY.on : AVALON_LOOK_COPY.off)}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !online || !may}
            onClick={() => void setLook(kind, !on)}
          >
            {m(on ? AVALON_LOOK_COPY.usePlain : AVALON_LOOK_COPY.bringBack)}
          </Button>
        </div>
      ))}
    </SpaceSurface>
  );
}
