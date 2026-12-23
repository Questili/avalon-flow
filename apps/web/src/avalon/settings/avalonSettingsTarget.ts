import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";

/** The Avalon a Settings page belongs to. */
export interface AvalonSettingsTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}
