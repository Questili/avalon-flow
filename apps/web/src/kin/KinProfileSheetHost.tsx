import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { type RouterHistory, useLocation, useRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { lazy, Suspense, useEffect } from "react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinSettingsSectionIn } from "./kinSettingsAddress";

const ProfileSheet = lazy(() =>
  import("./KinProfileSheet").then(({ KinProfileSheet }) => ({ default: KinProfileSheet })),
);

export interface KinProfileTarget {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly personId: KinPersonId;
}

const kinProfileSheetAtom = Atom.make<KinProfileTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("kin:profile-sheet"),
);

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The profile sheet was opened on this page, so closing it is one step back. */
    kinProfilePushed?: boolean;
  }
}

// The profile lives in the address, as New task and Search do, so Back closes only the sheet.
const PROFILE_PARAM = "profile";
let kinHistory: RouterHistory | null = null;

/** Opens someone's profile over whatever is on screen: the Team list, a chat, the chat list. */
export const openKinProfile = (target: KinProfileTarget) => {
  appAtomRegistry.set(kinProfileSheetAtom, target);
  if (kinHistory === null) return;
  const { pathname, search, hash, state } = kinHistory.location;
  const params = new URLSearchParams(search);
  const already = params.has(PROFILE_PARAM);
  params.set(PROFILE_PARAM, target.personId);
  const href = `${pathname}?${params.toString()}${hash}`;
  // From one profile to another keeps the one step back to the page underneath.
  if (already) kinHistory.replace(href, state);
  else kinHistory.push(href, { ...state, kinProfilePushed: true });
};

export function KinProfileSheetHost() {
  const target = useAtomValue(kinProfileSheetAtom);
  const router = useRouter();
  const shown = useLocation({
    select: (location) => new URLSearchParams(location.searchStr).get(PROFILE_PARAM),
  });
  const overSettings = useLocation({
    select: (location) => kinSettingsSectionIn(location.searchStr) !== null,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the router's history to `openKinProfile`, which runs from handlers outside React
  useEffect(() => {
    kinHistory = router.history;
    return () => {
      kinHistory = null;
    };
  }, [router]);
  if (target === null || shown !== target.personId) return null;
  const close = () => {
    const { history } = router;
    if (history.location.state.kinProfilePushed === true) return history.back();
    const params = new URLSearchParams(history.location.search);
    params.delete(PROFILE_PARAM);
    const rest = params.toString();
    history.replace(
      `${history.location.pathname}${rest === "" ? "" : `?${rest}`}${history.location.hash}`,
      {
        ...history.location.state,
      },
    );
  };
  return (
    <Suspense fallback={null}>
      <ProfileSheet
        key={`${target.environmentId}:${target.personId}`}
        target={target}
        inDialog={overSettings}
        onClose={close}
      />
    </Suspense>
  );
}
