import { type KinMoneyPart, type KinMoneySubscribeInput, kinMoneyApply } from "@t3tools/contracts";

import { subscribeKinDynamic } from "./kinSubscription.ts";
import { kinHashedLive } from "./kinHashedLive.ts";

export const KIN_MONEY_LIVE_LABEL = "kin:money:live";
/** Home and client lines read only Money's summary, not Money's full 7-part screen. */
export const KIN_MONEY_SUMMARY: ReadonlyArray<KinMoneyPart> = ["summary"];

/**
 * Money as the host streams it (`kin.money.subscribe`): the parts asked for, then kept current from
 * what moved. Only for the owner level, on a host whose refreshes list `money` in `streams`.
 */
export const kinMoneyLiveStream = (input: KinMoneySubscribeInput) =>
  kinHashedLive(input, (held) => subscribeKinDynamic("kin.money.subscribe", held), {
    snapshot: (event) => event.live,
    apply: kinMoneyApply,
  });
