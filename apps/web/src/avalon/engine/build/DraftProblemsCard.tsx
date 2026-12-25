import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import {
  avalonDraftProblems,
  type AvalonEngineProblem,
} from "@t3tools/client-runtime/avalon/engine/drafts";
import { useGT, useMessages } from "gt-react";
import { WrenchIcon } from "lucide-react";

import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { SPACE_HAIRLINE, SpaceHeading, SpaceSurface } from "../../space/surfaces";
import { cn } from "../../../lib/utils";

/** Plain-word problems blocking a draft, with step traces and direct Fix buttons for the agent. */
export function DraftProblemsCard(props: {
  readonly problems: ReadonlyArray<AvalonEngineProblem>;
  readonly blocked: boolean;
  readonly onCheck: () => void;
  readonly onFixOne: ((problem: AvalonEngineProblem) => void) | null;
  readonly onFixAll: ((problems: ReadonlyArray<AvalonEngineProblem>) => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { blocked } = props;
  const problems = avalonDraftProblems(m, props.problems);

  return (
    <SpaceSurface className="flex flex-col gap-3 px-4 py-4 sm:px-5" data-engine-draft-problems>
      <SpaceHeading title={gt`Fix these before it goes live`} count={problems.length} />
      <ul className="flex flex-col divide-y divide-border/70">
        {problems.map((one, idx) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- identical problems at the same place can repeat
            key={`${idx}:${one.where}:${one.say}`}
            className={cn("flex flex-col gap-2 py-3 first:pt-1 last:pb-1", SPACE_HAIRLINE)}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge size="sm" variant="warning">
                    {one.where}
                  </Badge>
                </div>
                <p className="text-sm text-foreground wrap-anywhere">{one.say}</p>
              </div>
              {props.onFixOne === null || problems.length === 1 ? null : (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={blocked}
                  onClick={() => props.onFixOne?.(one.problem)}
                >
                  <WrenchIcon />
                  {gt`Ask to fix`}
                </Button>
              )}
            </div>
            {one.steps.length > 0 ? (
              <div className="rounded-lg bg-foreground/[0.03] px-3 py-2">
                <p className="mb-1 text-xs font-medium text-muted-foreground">
                  {gt`How it goes wrong`}
                </p>
                <ol className="list-decimal space-y-0.5 ps-4 text-xs text-muted-foreground">
                  {one.steps.map((step, at) => (
                    // oxlint-disable-next-line react/no-array-index-key -- the same step can come twice
                    <li key={`${at}:${step}`} className="wrap-anywhere">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
            {one.fits.length > 0 ? (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {gt`What fits here: ${{ fits: one.fits.join(", ") }}`}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <Button size="sm" variant="outline" disabled={blocked} onClick={props.onCheck}>
          {m(AVALON_ENGINE_CHANGE_COPY.checkAgain)}
        </Button>
        {props.onFixAll === null ? null : (
          <Button size="sm" disabled={blocked} onClick={() => props.onFixAll?.(props.problems)}>
            <WrenchIcon />
            {problems.length === 1 ? gt`Ask to fix this` : gt`Ask to fix all`}
          </Button>
        )}
      </div>
    </SpaceSurface>
  );
}
