import type { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import type { RouterHistory } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";

export interface KinProfileTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}

export const kinProfileSheetAtom = Atom.make<KinProfileTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("kin:profile-sheet"),
);

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The profile sheet was opened on this page, so closing it is one step back. */
    kinProfilePushed?: boolean;
  }
}

export const PROFILE_PARAM = "profile";
let kinHistory: RouterHistory | null = null;

export const setKinProfileHistory = (history: RouterHistory | null) => {
  kinHistory = history;
};

/** Opens someone's profile over whatever is on screen: the Team list, a chat, the chat list. */
export const openKinProfile = (target: KinProfileTarget) => {
  appAtomRegistry.set(kinProfileSheetAtom, target);
  if (kinHistory === null) return;
  const { pathname, search, hash, state } = kinHistory.location;
  const params = new URLSearchParams(search);
  const already = params.has(PROFILE_PARAM);
  params.set(PROFILE_PARAM, target.personId);
  const href = `${pathname}?${params.toString()}${hash}`;
  if (already) kinHistory.replace(href, state);
  else kinHistory.push(href, { ...state, kinProfilePushed: true });
};
