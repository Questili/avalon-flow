import type { AvalonEngineCheckProgress } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { Spinner } from "../../../components/ui/spinner";
import { SpaceHeading, SpaceSurface } from "../../space/surfaces";
import { ShareBar } from "../../space/values";

/** Plain-word progress of a running Space check, whether started here or joined. */
export function DraftCheckProgress(props: {
  readonly progress: AvalonEngineCheckProgress | null;
  readonly joined: boolean;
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
            <span>{gt`Checking this Space`}</span>
          </span>
        }
        aside={percent === null ? null : `${percent}%`}
      />
      <ShareBar share={share} />
      <p className="text-sm text-foreground wrap-anywhere">
        {working?.say ?? gt`Starting the check`}
      </p>
      <p className="text-xs text-muted-foreground">
        {props.joined
          ? gt`Someone else started this check. You are following the same run, and it carries on if you leave.`
          : gt`We test every step, rule, role and worked example before it can go live. You can leave, and it carries on.`}
      </p>
    </SpaceSurface>
  );
}
