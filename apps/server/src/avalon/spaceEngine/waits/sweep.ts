import type { AvalonOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { sweepDone } from "./done.ts";
import { sweepReminders } from "./remind.ts";
import { carrier, reachable } from "./tell.ts";

export interface SweepSummary {
  readonly reminded: number;
  readonly doneNotified: number;
}

/** One look at everything that waits on people in a company's Spaces, telling what is new. */
export const sweepOrg = Effect.fn("SpaceWaits.sweepOrg")(function* (
  orgId: AvalonOrgId,
  nowOverride?: number,
) {
  const at = nowOverride ?? (yield* Clock.currentTimeMillis);
  const zone = yield* ownerZone(orgId);
  const by = yield* carrier(orgId);
  const input = {
    orgId,
    at,
    companyMoment: timeIn(at, zone).slice(0, 16),
    people: yield* reachable(orgId, zone),
  };
  const doneNotified = yield* sweepDone({ ...input, by });
  const reminded = by === undefined ? 0 : yield* sweepReminders({ ...input, by });
  return { reminded, doneNotified } satisfies SweepSummary;
});
