import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { AvalonClient } from "./avalonClient.ts";

export interface AvalonScreenTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}

/** The reads Avalon's data hooks share on web and phone. React state stays in each app's hook. */
export function makeAvalonScreenReads(avalonClient: AvalonClient) {
  /** The agents an Ask can reach: with the retired ones where the viewer may restore them. */
  const askLeads = ({ environmentId, orgId }: AvalonScreenTarget, canRestore: boolean) =>
    canRestore
      ? avalonClient.agents({ environmentId, orgId })
      : avalonClient.leads({ environmentId, input: { orgId } });
  return { askLeads };
}

export type AvalonScreenReads = ReturnType<typeof makeAvalonScreenReads>;
