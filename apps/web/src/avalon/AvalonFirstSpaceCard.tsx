import { useAtomValue } from "@effect/atom-react";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LayersIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { avalonEngineHooks, avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import { useAvalonNewSpaceAsk } from "./avalonNavSpaces";
import { SPACE_RAISED } from "./space/surfaces";

/**
 * Shown on `/avalon` once the company's Spaces are known and none are live yet: one clear way to
 * start, or to continue a draft already underway.
 */
export function AvalonFirstSpaceCard(props: AvalonScreenTarget) {
  const gt = useGT();
  const read = avalonEngineHooks.useAvalonEngineSpaces(props);
  const shown = useAtomValue(avalonEngineShownAtom(props));
  const ask = useAvalonNewSpaceAsk(props);
  const [busy, setBusy] = useState(false);

  if (read._tag !== "ready" || read.value.spaces.length > 0) return null;

  const firstDraft = shown.drafts[0];
  if (firstDraft === undefined && ask === null) return null;

  const start = async () => {
    if (ask === null) return;
    setBusy(true);
    const problem = await ask();
    setBusy(false);
    if (problem !== null) toastManager.add({ type: "error", title: problem });
  };

  return (
    <section
      aria-label={gt`Start your first Space`}
      data-avalon-first-space=""
      className={cn(
        "flex flex-col gap-3 rounded-xl px-4 py-4 sm:flex-row sm:items-center",
        SPACE_RAISED,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06] text-foreground">
          <LayersIcon aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="text-sm font-semibold text-foreground">
            {firstDraft === undefined
              ? gt`Start your first Space`
              : gt`Continue ${{ name: firstDraft.name }}`}
          </h3>
          <p className="text-xs text-muted-foreground">
            {firstDraft === undefined
              ? gt`Track anything your team runs together. Describe what you need and your Chief of staff will build it for you to review.`
              : gt`This draft is ready to try out and publish when you are.`}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {firstDraft !== undefined ? (
          <Button
            size="sm"
            variant="default"
            render={
              <Link
                to="/avalon/$environmentId/$orgId/engine/$space/draft"
                params={{ ...props, space: firstDraft.draftId }}
              />
            }
          >
            {gt`Open draft`}
          </Button>
        ) : null}
        {ask === null ? null : (
          <Button
            size="sm"
            variant={firstDraft === undefined ? "default" : "outline"}
            disabled={busy}
            data-avalon-start-space=""
            onClick={() => void start()}
          >
            <PlusIcon />
            {firstDraft === undefined ? gt`Start a Space` : gt`New Space`}
          </Button>
        )}
      </div>
    </section>
  );
}
