import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import type { SensedFact } from "./senses/shared.ts";

const lastFacts = new Map<
  AvalonOrgId,
  { readonly at: number; readonly facts: ReadonlyArray<SensedFact> }
>();
const stateEpochs = new Map<AvalonOrgId, number>();

/** Monotonic in-process epoch bumped whenever pulse handling, holds, or snoozes mutate. */
export const pulseEpoch = (orgId: AvalonOrgId) => stateEpochs.get(orgId) ?? 0;

/**
 * What the org's last tick sensed and when, for screens it moves; none once something its facts
 * read moved since (`senseAfresh`), so the next read senses afresh.
 */
export const lastTick = (orgId: AvalonOrgId) => lastFacts.get(orgId);

export const keepTick = (orgId: AvalonOrgId, at: number, facts: ReadonlyArray<SensedFact>) =>
  lastFacts.set(orgId, { at, facts });

/**
 * A change the pulse's own pass doesn't see (it moves only on Work changes and every 15 minutes):
 * open Needs attention and Tasks screens read again and sense afresh. A leaf, for callers the
 * pulse itself imports.
 */
export const senseAfresh = Effect.fn("AvalonPulse.senseAfresh")(function* (orgId: AvalonOrgId) {
  stateEpochs.set(orgId, (stateEpochs.get(orgId) ?? 0) + 1);
  lastFacts.delete(orgId);
  yield* (yield* AvalonRefreshObserver).touch(orgId, "pulse");
});
