import type { EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";

import { useKinPublicUrl } from "../useKinOwnerLevel";

/** Create pairing link while only this machine can connect: the link can't reach anywhere else. */
export function KinPairingLocalOnlyNote(props: { readonly environmentId?: EnvironmentId }) {
  const publicUrl = useKinPublicUrl(props.environmentId ?? null);
  if (publicUrl !== undefined) return null;
  return (
    <p className="text-sm text-warning-foreground" data-testid="pairing-local-only">
      <T>
        Only this machine can connect right now, so this link works only in a browser or app on this
        machine. To pair a phone or another computer, allow network access first.
      </T>
    </p>
  );
}
