import { AVALON_ENGINE_MANAGE_COPY } from "@t3tools/client-runtime/avalon/engine/manageCopy";
import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { retryAvalonAccess } from "../avalonClient";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { SpaceHeading, SpaceRowSkeletons } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";

/** Why there is nothing to manage yet: still loading, failed, or not this person's to see. */
export function ManageGap(props: {
  readonly target: AvalonWorkTarget;
  readonly state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { state } = props;
  if (!props.online && (state._tag === "loading" || state._tag === "failed"))
    return (
      <Alert variant="info">
        <AlertDescription>{m(AVALON_ENGINE_MANAGE_COPY.offlineOpensLater)}</AlertDescription>
      </Alert>
    );
  if (state._tag === "loading") return <SpaceRowSkeletons rows={3} />;
  if (state._tag === "failed")
    return (
      <AvalonLoadFailed
        what={m(AVALON_ENGINE_MANAGE_COPY.loadFailed)}
        cause={state.cause}
        onRetry={() => {
          retryAvalonAccess(props.target.environmentId);
          props.onRetry();
        }}
      />
    );
  return (
    <Alert variant="info">
      <AlertDescription>
        {state._tag === "refused" && state.device === true
          ? m(AVALON_ENGINE_MANAGE_COPY.deviceCantManageDetail)
          : gt`This isn't here any more, or only an owner can see it.`}
      </AlertDescription>
    </Alert>
  );
}

/** The Spaces inside this one, each managed on its own. */
export function ManageInside(props: {
  readonly inside: ReadonlyArray<{ readonly space: string; readonly name: string }>;
  readonly label?: (name: string) => string;
  readonly onInside: (space: string) => void;
}) {
  const m = useMessages();
  if (props.inside.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <SpaceHeading title={m(AVALON_ENGINE_MANAGE_COPY.oneSpaceAtATime)} />
      <div className="flex flex-wrap gap-2">
        {props.inside.map((one) => (
          <Button
            key={one.space}
            size="sm"
            variant="outline"
            aria-label={props.label?.(one.name)}
            onClick={() => props.onInside(one.space)}
          >
            {one.name}
            <ChevronRightIcon className="rtl:-scale-x-100" />
          </Button>
        ))}
      </div>
    </section>
  );
}

/** An answer shows above what was tapped, which may have been scrolled past it. */
export const intoView = (node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" });

/** What stands in the way of a change: no connection, a device that may not, or the host's no. */
export function ManageNotice(props: {
  readonly online: boolean;
  readonly may: boolean;
  readonly problem: string | null;
}) {
  const m = useMessages();
  const quiet = !props.online
    ? m(AVALON_ENGINE_MANAGE_COPY.offlineReadOnly)
    : props.may
      ? null
      : m(AVALON_ENGINE_MANAGE_COPY.deviceReadOnly);
  return (
    <>
      {quiet === null ? null : (
        <Alert variant="info">
          <AlertDescription>{quiet}</AlertDescription>
        </Alert>
      )}
      {props.problem === null ? null : (
        <Alert key={props.problem} ref={intoView} variant="error" role="alert">
          <AlertDescription>{props.problem}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
