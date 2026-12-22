import { avalonOwnerLevel, type AvalonPersonAccess } from "@t3tools/contracts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** What shows where a limit's control was while the host switches limits off, on web and phone. */
const AVALON_LIMITS_OFF = {
  line: msg("Limits are switched off on Avalon Flow's computer."),
  /** Owners are told the host setting itself, true whether they installed it or someone else did. */
  where: msg("To turn them on, set AVALON_AGENT_WORK_LIMITS=true where Avalon Flow is installed."),
};

/** Whether a view's limits hold any work. A host that doesn't say is older and still applies them. */
export const avalonLimitsOn = (
  view: { readonly limitsOn?: boolean | undefined } | null | undefined,
) => view?.limitsOn !== false;

/** The line in the control's place, and for the owner where limits are switched on. */
export function avalonLimitsOffLines(
  viewer: AvalonPersonAccess | null | undefined,
  resolve: M = mSource,
): ReadonlyArray<string> {
  const line = resolve(AVALON_LIMITS_OFF.line);
  return avalonOwnerLevel(viewer ?? undefined) ? [line, resolve(AVALON_LIMITS_OFF.where)] : [line];
}
