import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { dayIn } from "../work/money.ts";
import { ownerZone, startOfDay } from "../work/recordRows.ts";

export const dailyWindow = Effect.fn("AvalonHost.dailyWindow")(function* (
  orgId: AvalonOrgId,
  requested: string | undefined,
  now: number,
) {
  const zone = yield* ownerZone(orgId);
  const localDate = requested ?? dayIn(now, zone);
  // The next day's start, not this one plus 24 hours: a day whose midnight is skipped is shorter.
  const next = DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(localDate), { days: 1 }));
  return { localDate, from: startOfDay(localDate, zone), until: startOfDay(next, zone) };
});
