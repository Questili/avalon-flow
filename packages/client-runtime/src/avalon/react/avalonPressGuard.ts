import { useLayoutEffect, useState } from "react";

import { createAvalonPressGuard } from "../avalonCardPress.ts";

/** The guard over one row of card buttons; `row` names the buttons in it, in order. */
export function useAvalonPressGuard(row: string) {
  const [guard] = useState(createAvalonPressGuard);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the wait starts when the new buttons are on screen, which only the commit knows
  useLayoutEffect(() => guard.shows(row, performance.now()), [guard, row]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a card that leaves slides its neighbours under the finger
  useLayoutEffect(() => () => guard.leaves(performance.now()), [guard]);
  return guard;
}
