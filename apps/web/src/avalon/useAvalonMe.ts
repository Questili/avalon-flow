import { avalonFeedViewer } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useAvalonHostAt } from "./useAvalonHost";

/** The viewer's own person here, once the host has said who they are. */
export function useAvalonMe(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
): AvalonPersonId | null {
  const host = useAvalonHostAt(environmentId);
  return avalonFeedViewer(
    host._tag === "host" && host.probe._tag === "ready" ? host.probe.orgs : null,
    orgId,
  ).personId;
}
