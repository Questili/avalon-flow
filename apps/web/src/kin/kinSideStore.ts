import type { EnvironmentId } from "@t3tools/contracts";

import {
  KIN_SIDE_EMPTY,
  kinSideOpen,
  kinSideScope,
  type KinSideItem,
  type KinSideState,
} from "./kinSidePanelState";

// Apart from the panel's screens, so a task row can open something beside a chat without
// importing them (the panel renders the task sheet, which lists tasks).
let state: KinSideState = KIN_SIDE_EMPTY;
const listeners = new Set<() => void>();

export const kinSideStore = {
  get: () => state,
  set: (next: KinSideState) => {
    state = next;
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Opens the item beside this host's and company's chat as the front tab. */
export const openKinSide = (
  here: { readonly environmentId: EnvironmentId; readonly orgId: string },
  item: KinSideItem,
) => kinSideStore.set(kinSideOpen(state, kinSideScope(here.environmentId, here.orgId), item));

/** Whether this window is wide enough to keep a record beside the chat ("lg"), read at a tap. */
export const kinSideRoomNow = () => window.matchMedia("(min-width: 1024px)").matches;
