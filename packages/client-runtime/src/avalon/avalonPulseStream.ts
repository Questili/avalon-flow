import { type AvalonPulseSubscribeInput, avalonPulseApply } from "@t3tools/contracts";

import { subscribeAvalonDynamic } from "./avalonSubscription.ts";
import { avalonHashedLive } from "./avalonHashedLive.ts";

export const AVALON_PULSE_LIVE_LABEL = "avalon:pulse:live";

/**
 * Needs attention as the host streams it (`avalon.pulse.subscribe`): the page, then kept current from
 * what moved in it. Only for a host whose refreshes list `pulse` in `streams`.
 */
export const avalonPulseLiveStream = (input: AvalonPulseSubscribeInput) =>
  avalonHashedLive(input, (held) => subscribeAvalonDynamic("avalon.pulse.subscribe", held), {
    snapshot: (event) => event.read,
    apply: (held, event) => avalonPulseApply(held, event),
  });
