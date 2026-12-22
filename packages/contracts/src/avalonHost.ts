import type { ManagedPolicyDocument } from "./managedPolicy.ts";

/**
 * Effective policy, including hosts without an installed file. The installer keeps the
 * locked-off links setting for rollback; ManagedPolicy upgrades it to the limit below.
 */
export const AVALON_HOST_POLICY = {
  schemaVersion: 1,
  organization: "Avalon Flow",
  settings: {
    guestSharingEnabled: { value: false, locked: true },
    workflowsEnabled: { value: false, locked: true },
  },
  limits: {
    linkedEnvironments: false,
    telemetry: false,
    browserCookieImport: false,
    updates: { mode: "off" },
  },
} as const satisfies ManagedPolicyDocument;
