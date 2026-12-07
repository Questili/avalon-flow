import { kinFeedViewer } from "@t3tools/client-runtime/kin/kinChatFeed";
import type { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";

import { useKinHostAt } from "./useKinHost";

/** The viewer's own person here, once the host has said who they are. */
export function useKinMe(environmentId: EnvironmentId, orgId: KinOrgId): KinPersonId | null {
  const host = useKinHostAt(environmentId);
  return kinFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
}
