import type { AvalonEngineCheckProgress } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { Spinner } from "../../../components/ui/spinner";
import { SpaceHeading, SpaceSurface } from "../../space/surfaces";
import { ShareBar } from "../../space/values";

/** How far a running Space check is, whoever started it. */
export function DraftCheckProgress(props: {
  readonly progress: AvalonEngineCheckProgress | null;
  readonly title?: string;
  readonly detail?: string;
  /** What is being checked. */
  readonly children?: React.ReactNode;
}) {
  const gt = useGT();
  const working = props.progress?._tag === "working" ? props.progress : null;
  const share = working === null || working.of === 0 ? 0 : working.done / working.of;
  const percent = working !== null && working.of > 0 ? Math.round(share * 100) : null;

  return (
    <SpaceSurface
      className="flex flex-col gap-3 px-4 py-4 sm:px-5"
      role="status"
      aria-live="polite"
      data-engine-check-progress
    >
      <SpaceHeading
        title={
          <span className="inline-flex items-center gap-2">
            <Spinner className="size-3.5" />
            <span>{props.title ?? gt`Checking this Space`}</span>
          </span>
        }
        aside={percent === null ? null : `${percent}%`}
      />
      {props.children}
      <ShareBar share={share} />
      <p className="text-xs text-muted-foreground">
        {props.detail ?? gt`You can leave, and it carries on.`}
      </p>
    </SpaceSurface>
  );
}
