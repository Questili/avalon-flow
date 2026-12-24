import type { AvalonEngineArchived } from "@t3tools/contracts";

import { useAvalonOwnerLevel } from "../useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { useAvalonEngineArchive } from "./avalonEngineGovernHooks";

/** The archived Spaces, for whoever runs the company; none, and nothing asked, for anyone else. */
export function EngineArchivedSpaces(props: {
  readonly target: AvalonWorkTarget;
  readonly children: (spaces: ReadonlyArray<AvalonEngineArchived>) => React.ReactNode;
}) {
  return useAvalonOwnerLevel(props.target.environmentId) ? (
    <OwnersArchived {...props} />
  ) : (
    props.children([])
  );
}

function OwnersArchived(props: React.ComponentProps<typeof EngineArchivedSpaces>) {
  const { archived } = useAvalonEngineArchive(props.target);
  return props.children(archived._tag === "ready" ? archived.value.spaces : []);
}
