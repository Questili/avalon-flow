import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { settleKept } from "../promises/keepOn.ts";
import { sweepDone } from "./done.ts";
import { sweepReminders } from "./remind.ts";
import { reachable } from "./tell.ts";
import { sweepRounds } from "./rounds.ts";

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
  const companyMoment = timeIn(at, zone).slice(0, 16);
  // First, so whoever a new one waits on hears of it in the same look.
  yield* sweepRounds(orgId, zone, companyMoment).pipe(
    Effect.catch((error) => Effect.logWarning("Repeating records weren't added", { orgId, error })),
  );
  yield* settleKept(orgId, companyMoment).pipe(
    Effect.catch((error) =>
      Effect.logWarning("Promises and dates wasn't kept in step", { orgId, error }),
    ),
  );
  const input = {
    orgId,
    at,
    companyMoment,
    companyZone: zone,
    people: yield* reachable(orgId, zone),
  };
  const doneNotified = yield* sweepDone(input);
  const pages =
    (yield* liveLead(yield* SqlClient.SqlClient, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN })) !==
    undefined;
  const reminded = yield* sweepReminders({ ...input, pages });
  return { reminded, doneNotified } satisfies SweepSummary;
});
