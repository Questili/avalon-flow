import type { EnvironmentId } from "@t3tools/contracts";

import {
  AVALON_SIDE_EMPTY,
  avalonSideOpen,
  avalonSideScope,
  type AvalonSideItem,
  type AvalonSideState,
} from "./avalonSidePanelState";

// Apart from the panel's screens, so a task row can open something beside a chat without
// importing them (the panel renders the task sheet, which lists tasks).
let state: AvalonSideState = AVALON_SIDE_EMPTY;
const listeners = new Set<() => void>();

export const avalonSideStore = {
  get: () => state,
  set: (next: AvalonSideState) => {
    state = next;
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Opens the item beside this host's and company's chat as the front tab. */
export const openAvalonSide = (
  here: { readonly environmentId: EnvironmentId; readonly orgId: string },
  item: AvalonSideItem,
) =>
  avalonSideStore.set(avalonSideOpen(state, avalonSideScope(here.environmentId, here.orgId), item));

/** Whether this window is wide enough to keep a record beside the chat ("lg"), read at a tap. */
export const avalonSideRoomNow = () => window.matchMedia("(min-width: 1024px)").matches;
