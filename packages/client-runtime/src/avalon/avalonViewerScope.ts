import { avalonOwnerLevel } from "@t3tools/contracts/avalonChat";
import type { AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";

/**
 * What part of the company a viewer is looking at. The owner and co-owners see everything, so an
 * empty place means nothing is there. Anyone else sees what is shared with them, so an empty place
 * only means nothing they can see, and the words have to say so.
 */
export interface AvalonViewerScope {
  readonly all: boolean;
  /** Can see Money: the figures shared with the team. Leading a project opens no money. */
  readonly money: boolean;
}

export const AVALON_SCOPE_ALL: AvalonViewerScope = { all: true, money: true };

/** Until the host says who the viewer is, words stay as for a teammate: never overclaim. */
export function avalonViewerScope(
  me: Pick<AvalonAccessMeResult, "access" | "places"> | null | undefined,
): AvalonViewerScope {
  if (me != null && avalonOwnerLevel(me.access)) return AVALON_SCOPE_ALL;
  return { all: false, money: me?.places?.money === true };
}
