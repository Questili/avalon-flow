import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import { useMessages } from "gt-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonConfirm } from "../AvalonConfirm";
import { SpaceHeading, SpaceSurface } from "../space/surfaces";
import { useAvalonEngineNewer } from "./avalonEngineGovernHooks";
import type { EngineManagePartProps } from "./engineHost";
import { ManageNotice } from "./engineManageParts";
import { EngineChangeNotice } from "./EngineChange";
import { useOpenEngineChange } from "./engineSettingsDraft";

/** What this release's ready-made Space has that this one doesn't: one row, which opens it as the change that waits. */
export function EngineNewerReady(
  props: Pick<EngineManagePartProps, "target" | "space" | "online">,
) {
  const { target, space, online } = props;
  const update = useAvalonEngineNewer(target, space.space);
  return <EngineNewerOffer target={target} online={online} update={update} />;
}

export function EngineNewerOffer(
  props: Pick<EngineManagePartProps, "target" | "online"> & {
    readonly update: ReturnType<typeof useAvalonEngineNewer>;
  },
) {
  const { target, online, update } = props;
  const m = useMessages();
  const { name, space, may, busy, problem, take, lines, dismiss, pending } = update;
  const openChange = useOpenEngineChange(target);
  const [asking, setAsking] = useState(false);
  const review = async (overDraft: boolean) => {
    const done = await take(overDraft);
    if (done === "waits") setAsking(true);
    else if (done !== null && space !== undefined) openChange(space, done);
  };
  if (pending) return <EngineChangeNotice review={() => openChange(pending)} />;
  if (name === undefined) return <ManageNotice online may problem={problem} />;
  return (
    <>
      <ManageNotice online may problem={problem} />
      {update.onPage ? (
        <EngineChangeNotice
          undo={!!update.undo}
          message={
            update.undo
              ? m(AVALON_ENGINE_MANAGE_COPY.automatic(name))
              : m(AVALON_ENGINE_MANAGE_COPY.newFor(name, lines.map((line) => m(line)).join(" ")))
          }
          busy={busy || !online || !may}
          review={update.undo ?? (() => void review(false))}
          dismiss={dismiss}
        />
      ) : (
        <SpaceSurface className="flex items-center gap-3 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <SpaceHeading title={m(AVALON_ENGINE_MANAGE_COPY.newerReady(name))} />
            {lines.map((line) => (
              <p key={line} className="text-sm">
                {m(line)}
              </p>
            ))}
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
      )}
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
