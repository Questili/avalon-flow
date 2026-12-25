import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useAvalonEngineNewer } from "./avalonEngineGovernHooks";
import type { EngineManagePartProps } from "./engineHost";
import { ManageNotice } from "./engineManageParts";
import { useOpenEngineChange } from "./engineSettingsDraft";

/** What this release's ready-made Space has that this one doesn't: one row, which opens it as the change that waits. */
export function EngineNewerReady(
  props: Pick<EngineManagePartProps, "target" | "space" | "online">,
) {
  const { target, space, online } = props;
  const m = useMessages();
  const { name, may, busy, problem, take } = useAvalonEngineNewer(target, space.space);
  const openChange = useOpenEngineChange(target);
  const [asking, setAsking] = useState(false);
  const review = async (overDraft: boolean) => {
    const done = await take(overDraft);
    if (done === "waits") setAsking(true);
    else if (done !== null) openChange(space.space, done);
  };
  if (name === undefined) return <ManageNotice online may problem={problem} />;
  return (
    <>
      <ManageNotice online may problem={problem} />
      <SpaceSurface className="flex items-center gap-3 px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <SpaceHeading title={m(AVALON_ENGINE_MANAGE_COPY.newerReady(name))} />
          <p className="text-xs text-muted-foreground">
            {m(AVALON_ENGINE_MANAGE_COPY.newerDetail)}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !online || !may}
          aria-busy={busy}
          onClick={() => void review(false)}
        >
          {m(AVALON_ENGINE_MANAGE_COPY.newerReview)}
        </Button>
      </SpaceSurface>
      <AvalonConfirm
        ask={
          asking
            ? {
                title: m(AVALON_ENGINE_MANAGE_COPY.newerReplaceAsk),
                detail: m(AVALON_ENGINE_MANAGE_COPY.newerReplaceDetail),
                action: m(AVALON_ENGINE_MANAGE_COPY.newerReplace),
              }
            : null
        }
        onConfirm={() => void review(true)}
        onClose={() => setAsking(false)}
      />
    </>
  );
}
