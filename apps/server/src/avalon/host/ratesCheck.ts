import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonHostRatesProblem } from "@t3tools/contracts/avalonHostCare";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { tellOwners, untell } from "../bell/bell.ts";
import { iso } from "../dayText.ts";
import { DAY_MS } from "../durations.ts";
import { textLocale } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import { failingRates } from "../work/referenceRates.ts";

/** It is tried every hour, so a shorter failure is an outage that passes by itself. */
const TELL_AFTER_MS = 3 * DAY_MS;
const ABOUT = `${STORED_ID.host}exchange-rates`;

const lastingFailure = Effect.fn("AvalonHostRates.lasting")(function* () {
  const failing = yield* failingRates();
  if (failing === undefined) return undefined;
  return (yield* Clock.currentTimeMillis) - failing.since < TELL_AFTER_MS ? undefined : failing;
});

/** What Settings › Avalon Flow's computer says while the rates can't be fetched. */
export const ratesProblem = Effect.fn("AvalonHostRates.problem")(function* () {
  const failing = yield* lastingFailure();
  if (failing === undefined) return undefined;
  return {
    since: iso(failing.since),
    checkedAt: iso(failing.triedAt),
    sentence:
      "Avalon Flow can't get exchange rates. It may miss that two payments in different currencies are the same one.",
    action:
      "It tries again every hour. If this goes on, ask whoever looks after Avalon Flow's computer to check its internet connection.",
  } satisfies AvalonHostRatesProblem;
});

/** Tells the owner once each time it lasts, and takes that back when rates come again. */
export const checkRates = Effect.fn("AvalonHostRates.check")(function* (orgId: AvalonOrgId) {
  const failing = yield* lastingFailure();
  if (failing === undefined) return yield* untell({ orgId, about: ABOUT });
  const day = formatAvalonWhen(failing.since, "date", {
    zone: yield* ownerZone(orgId),
    locale: yield* textLocale(orgId),
  });
  yield* tellOwners({
    orgId,
    news: {
      id: `${ABOUT}:${failing.since}`,
      about: ABOUT,
      title: "Can't get exchange rates",
      line: `Avalon Flow has been trying since ${day}. Settings › Avalon Flow's computer says what to do.`,
      to: { _tag: "settings" },
    },
  });
});
