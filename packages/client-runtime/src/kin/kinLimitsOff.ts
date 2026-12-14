import type { KinPersonAccess } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** What shows where a limit's control was while the host switches limits off, on web and phone. */
const KIN_LIMITS_OFF = {
  line: msg("Limits are switched off on Avalon Flow's computer."),
  /** Only the owner, who looks after that computer, is told where. */
  where: msg("To turn them on, ask whoever set up Avalon Flow's computer."),
};

/** Whether a view's limits hold any work. A host that doesn't say is older and still applies them. */
export const kinLimitsOn = (view: { readonly limitsOn?: boolean | undefined } | null | undefined) =>
  view?.limitsOn !== false;

/** The line in the control's place, and for the owner where limits are switched on. */
export function kinLimitsOffLines(
  viewer: KinPersonAccess | null | undefined,
  resolve: M = mFallback,
): ReadonlyArray<string> {
  const line = resolve(KIN_LIMITS_OFF.line);
  return viewer === "owner" ? [line, resolve(KIN_LIMITS_OFF.where)] : [line];
}
