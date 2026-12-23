import { kinOwnerLevel, type KinAccessMeResult } from "@t3tools/contracts";

/**
 * What part of the company a viewer is looking at. The owner and co-owners see everything, so an
 * empty place means nothing is there. Anyone else sees what is shared with them, so an empty place
 * only means nothing they can see, and the words have to say so.
 */
export interface KinViewerScope {
  readonly all: boolean;
  /** Can see Money: the figures shared with the team. Leading a project opens no money. */
  readonly money: boolean;
}

export const KIN_SCOPE_ALL: KinViewerScope = { all: true, money: true };

/** Until the host says who the viewer is, words stay as for a teammate: never overclaim. */
export function kinViewerScope(
  me: Pick<KinAccessMeResult, "access" | "places"> | null | undefined,
): KinViewerScope {
  if (me != null && kinOwnerLevel(me.access)) return KIN_SCOPE_ALL;
  return { all: false, money: me?.places?.money === true };
}
