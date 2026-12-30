import type { AvalonAppRequirement } from "@t3tools/contracts/avalonApp";
import type * as AsyncResult from "effect/reactivity/AsyncResult";

import { avalonHostLacksCall } from "./avalonHost.ts";

/** Whether this app may open its Avalon host, from the host's `avalon.app.requirement`. */
export type AvalonAppGate =
  | { readonly _tag: "ok" }
  /** The host predates the requirement, so it asks for no minimum. */
  | { readonly _tag: "hostOlder" }
  | {
      readonly _tag: "updateNeeded";
      readonly link: string | null;
      readonly minimumLevel: number;
    }
  | { readonly _tag: "checking" };

export function avalonAppGate(input: {
  readonly requirement: AsyncResult.AsyncResult<AvalonAppRequirement, unknown>;
  readonly ownLevel: number;
}): AvalonAppGate {
  const { requirement, ownLevel } = input;
  // A held answer being read again (after a reconnect, or from another host) may be stale.
  if (requirement._tag === "Initial" || requirement.waiting) return { _tag: "checking" };
  if (requirement._tag === "Failure")
    // Any other failure is no reason to hold the app; its own screens show what went wrong.
    return avalonHostLacksCall(requirement.cause) ? { _tag: "hostOlder" } : { _tag: "ok" };
  const { minimumLevel, link } = requirement.value;
  return minimumLevel !== null && ownLevel < minimumLevel
    ? { _tag: "updateNeeded", link, minimumLevel }
    : { _tag: "ok" };
}
