import {
  type AvalonMoneyPart,
  type AvalonMoneySubscribeInput,
  avalonMoneyApply,
} from "@t3tools/contracts";

import { subscribeAvalonDynamic } from "./avalonSubscription.ts";
import { avalonHashedLive } from "./avalonHashedLive.ts";

export const AVALON_MONEY_LIVE_LABEL = "avalon:money:live";
/** Home and client lines read only Money's summary, not Money's full 7-part screen. */
export const AVALON_MONEY_SUMMARY: ReadonlyArray<AvalonMoneyPart> = ["summary"];

/**
 * Money as the host streams it (`avalon.money.subscribe`): the parts asked for, then kept current from
 * what moved. Only for the owner level, on a host whose refreshes list `money` in `streams`.
 */
export const avalonMoneyLiveStream = (input: AvalonMoneySubscribeInput) =>
  avalonHashedLive(input, (held) => subscribeAvalonDynamic("avalon.money.subscribe", held), {
    snapshot: (event) => event.live,
    apply: avalonMoneyApply,
  });
