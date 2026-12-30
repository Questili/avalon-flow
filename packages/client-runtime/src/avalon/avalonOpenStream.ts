import { type AvalonOpenSubscribeInput, avalonOpenApply } from "@t3tools/contracts/avalonOpen";
import { AVALON_PULSE_LATER_SENSES } from "@t3tools/contracts/avalonPulse";

import { subscribeAvalonDynamic } from "./avalonSubscription.ts";
import { avalonHashedLive } from "./avalonHashedLive.ts";

export const AVALON_OPEN_LIVE_LABEL = "avalon:open:live";

/** Every sense this client draws; past a sense's cap is counted by Needs attention, not here. */
export const AVALON_OPEN_SENSES = AVALON_PULSE_LATER_SENSES.filter(
  (sense) => sense !== "sense_overflow",
);

/**
 * What is open for the viewer as the host streams it (`avalon.open.subscribe`): the list, then kept
 * current from what moved in it. Only for a host whose refreshes list `open` in `streams`.
 */
export const avalonOpenLiveStream = (input: AvalonOpenSubscribeInput) =>
  avalonHashedLive(input, (held) => subscribeAvalonDynamic("avalon.open.subscribe", held), {
    snapshot: (event) => event.read,
    apply: (held, event) => avalonOpenApply(held, event),
  });
