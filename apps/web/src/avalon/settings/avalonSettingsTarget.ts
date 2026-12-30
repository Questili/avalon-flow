import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/** The Avalon a Settings page belongs to. */
export interface AvalonSettingsTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}
