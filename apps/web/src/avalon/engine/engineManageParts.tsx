import type { AvalonWorkReadState } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { useGT } from "gt-react";

import { Alert, AlertDescription } from "../../components/ui/alert";
import { retryAvalonAccess } from "../avalonClient";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { SpaceRowSkeletons } from "../space/surfaces";
import type { AvalonWorkTarget } from "../useAvalonWork";

/** Why there is nothing to manage yet: still loading, failed, or not this person's to see. */
export function ManageGap(props: {
  readonly target: AvalonWorkTarget;
  readonly state: Exclude<AvalonWorkReadState<unknown>, { readonly _tag: "ready" }>;
  readonly online: boolean;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { state } = props;
  if (!props.online && (state._tag === "loading" || state._tag === "failed"))
    return (
      <Alert variant="info">
        <AlertDescription>{gt`You're offline. This opens when you're back.`}</AlertDescription>
      </Alert>
    );
  if (state._tag === "loading") return <SpaceRowSkeletons rows={3} />;
  if (state._tag === "failed")
    return (
      <AvalonLoadFailed
        what={gt`Couldn't load this`}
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
          ? gt`This device can't manage Spaces. Use one you signed in as an owner.`
          : gt`This isn't here any more, or only an owner can see it.`}
      </AlertDescription>
    </Alert>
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
  const gt = useGT();
  const quiet = !props.online
    ? gt`You're offline. You can read this, and change it when you're back.`
    : props.may
      ? null
      : gt`This device can only read this.`;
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
