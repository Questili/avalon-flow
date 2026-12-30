import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";

/** The company's own time, "2026-12-22T10:00". */
export const momentOf = Effect.fn("SpaceTriggers.momentOf")(function* (orgId: AvalonOrgId) {
  return timeIn(yield* Clock.currentTimeMillis, yield* ownerZone(orgId)).slice(0, 16);
});
