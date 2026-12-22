import { useGT } from "gt-react";

import { Spinner } from "../components/ui/spinner";

/**
 * A control's label while what it started is saving: a spinner beside the label it was pressed
 * with, so the person sees which action is pending, and a screen reader hears it.
 */
export function AvalonPendingLabel(props: {
  readonly pending: boolean;
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  if (!props.pending) return props.children;
  return (
    <>
      <Spinner aria-hidden role="presentation" />
      {props.children}
      <span className="sr-only" role="status">
        {gt`Saving…`}
      </span>
    </>
  );
}
