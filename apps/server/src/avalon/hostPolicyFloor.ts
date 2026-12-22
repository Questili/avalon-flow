import { AVALON_HOST_POLICY, type ManagedPolicyDocument } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AvalonEnabled } from "./AvalonEnabled.ts";

export const policyFloor = {
  apply(installed: ManagedPolicyDocument | undefined): ManagedPolicyDocument {
    if (installed === undefined) return AVALON_HOST_POLICY;
    return {
      ...installed,
      settings: { ...installed.settings, ...AVALON_HOST_POLICY.settings },
      limits: {
        ...installed.limits,
        ...AVALON_HOST_POLICY.limits,
        updates: { ...installed.limits?.updates, ...AVALON_HOST_POLICY.limits.updates },
      },
    };
  },
  summarySource: "Avalon Flow's built-in policy",
  logSource: "Avalon's built-in policy",
};

export const loadPolicyFloor = Effect.map(AvalonEnabled, ({ enabled }) =>
  enabled ? policyFloor.apply : undefined,
);
