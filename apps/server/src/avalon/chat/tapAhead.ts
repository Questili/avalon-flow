import * as Context from "effect/Context";

/**
 * What a card's answer worked out before the tap's transaction, as only that answer reads it: a tap
 * holds up everyone else's writes for as long as it runs.
 */
export const TapAhead = Context.Reference<unknown>("t3/avalon/chat/TapAhead", {
  defaultValue: () => undefined,
});
