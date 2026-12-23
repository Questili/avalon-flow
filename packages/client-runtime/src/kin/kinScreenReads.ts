import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";

import type { KinClient } from "./kinClient.ts";

export interface KinScreenTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}

/** The reads Kin's data hooks share on web and phone. React state stays in each app's hook. */
export function makeKinScreenReads(kinClient: KinClient) {
  /** The agents an Ask can reach: with the retired ones where the viewer may restore them. */
  const askLeads = ({ environmentId, orgId }: KinScreenTarget, canRestore: boolean) =>
    canRestore
      ? kinClient.agents({ environmentId, orgId })
      : kinClient.leads({ environmentId, input: { orgId } });
  return { askLeads };
}

export type KinScreenReads = ReturnType<typeof makeKinScreenReads>;
