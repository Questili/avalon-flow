import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import * as Context from "effect/Context";

/**
 * Set only inside a card's run whose check held its tapper to this handover: there, holding it
 * stands in for owner level. Unset everywhere else, so no other caller gains anything.
 */
export const TapHandover = Context.Reference<AvalonHandoverThing | undefined>(
  "AvalonWork.TapHandover",
  {
    defaultValue: () => undefined,
  },
);
