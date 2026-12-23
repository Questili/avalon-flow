import type { EnvironmentId, AvalonOrgId, AvalonPersonProfile } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { useAvalonHost } from "./useAvalonHost";
import { useAvalonProfileResult } from "./useAvalonWork";

export { useAvalonOpenCounts } from "./useAvalonWork";

/** The org's profiles as last read, or null before the first answer. */
export function useAvalonProfiles(environmentId: EnvironmentId | null, orgId: AvalonOrgId | null) {
  const result = useAvalonProfileResult(environmentId, orgId);
  return {
    held: result === null ? null : Option.getOrNull(AsyncResult.value(result)),
    failed: result !== null && AsyncResult.isFailure(result),
  };
}

/** The Avalon host's org and its profiles: where every avatar finds a picture. */
export function useAvalonHostProfiles(): {
  readonly environmentId: EnvironmentId | null;
  readonly orgId: AvalonOrgId | null;
  readonly profiles: ReadonlyArray<AvalonPersonProfile>;
} {
  const host = useAvalonHost();
  const ready = host._tag === "host" && host.probe._tag === "ready" ? host : null;
  const environmentId = ready?.environmentId ?? null;
  const orgId =
    ready !== null && ready.probe._tag === "ready" ? (ready.probe.orgs.me[0]?.orgId ?? null) : null;
  const { held } = useAvalonProfiles(environmentId, orgId);
  return { environmentId, orgId, profiles: held?.profiles ?? [] };
}
