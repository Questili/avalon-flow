import type { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RouterHistory } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../rpc/atomRegistry";

export interface AvalonProfileTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
}

export const avalonProfileSheetAtom = Atom.make<AvalonProfileTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:profile-sheet"),
);

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The profile sheet was opened on this page, so closing it is one step back. */
    avalonProfilePushed?: boolean;
  }
}

export const PROFILE_PARAM = "profile";
let avalonHistory: RouterHistory | null = null;

export const setAvalonProfileHistory = (history: RouterHistory | null) => {
  avalonHistory = history;
};

/** Opens someone's profile over whatever is on screen: the Team list, a chat, the chat list. */
export const openAvalonProfile = (target: AvalonProfileTarget) => {
  appAtomRegistry.set(avalonProfileSheetAtom, target);
  if (avalonHistory === null) return;
  const { pathname, search, hash, state } = avalonHistory.location;
  const params = new URLSearchParams(search);
  const already = params.has(PROFILE_PARAM);
  params.set(PROFILE_PARAM, target.personId);
  const href = `${pathname}?${params.toString()}${hash}`;
  if (already) avalonHistory.replace(href, state);
  else
    avalonHistory.push(href, {
      ...state,
      avalonProfilePushed: true,
      // Over Settings it is one more entry for Close to leave behind.
      ...(params.has("settings")
        ? { avalonSettingsSteps: (state.avalonSettingsSteps ?? 0) + 1 }
        : {}),
    });
};
