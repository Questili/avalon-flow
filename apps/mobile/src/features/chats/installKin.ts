import { kinNotificationLanding, type KinLinkReader } from "./kinLinkLanding";
import { kinRevocationReset, kinShellReset } from "./kinFormNavigation";
import { installKinNotifications } from "./notifications/installKinNotifications";
import { installKinNotificationSync } from "./notifications/kinNotificationSync";
import { CommonActions } from "@react-navigation/native";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { installKinAccessEnded, installKinChatOnlyMemory } from "./state/kinChatOnly";
import { clearAppShortcuts } from "../shortcuts/appShortcutsRuntime";
import { startKinSharedFileInbox } from "./kinSharedFileInbox";
import * as kinHome from "./state/kinHome";
import { kinIntroDismissedAtom } from "./state/kinIntroDismissed";
import { appAtomRegistry } from "../../state/atom-registry";
import "./state/kinDictation";
import { startKinOutbox } from "./state/kinOutboxDelivery";
import { startKinWaiting } from "./state/kinWaitingWatcher";
import { kinEndSessions } from "./state/kinCompanyDrop";
import { kinHostAtom } from "./state/useKinHost";
import { kinLeavingAtom } from "./state/kinLeaving";

export const phoneHome = {
  installShareInbox: (coding: () => () => void) =>
    kinHome.installForKinHome({ kin: startKinSharedFileInbox, coding }),
  installShortcuts: (coding: () => () => void) =>
    kinHome.installForKinHome({ kin: clearAppShortcuts, coding }),
  presentPendingShare: (present: () => void) => {
    if (!kinHome.readKinIsHome()) present();
  },
  restoreLaunchURL: kinHome.restoreCodingLaunchURL,
};

const resetToHome = () =>
  whenRootNavigationReady(() => {
    // Home changes while kinLetGo is still removing the computer, before it clears kinLeavingAtom;
    // a join sheet waiting on that sign-out survives only while this order holds.
    const leaving = appAtomRegistry.get(kinLeavingAtom).length > 0;
    const routes = rootNavigationRef.getRootState()?.routes ?? [];
    rootNavigationRef.dispatch(CommonActions.reset(kinShellReset(routes, leaving)));
  });

/**
 * Kin's app services. Install before upstream's notification router: Kin reads the cold-start
 * notification response before that router consumes it.
 */
export function installKin(navigate: (href: string) => void, read: KinLinkReader): () => void {
  const disposers = [
    startKinOutbox(),
    startKinWaiting(),
    installKinNotifications((paths) => {
      if (paths.length > 1 && kinHome.readKinIsHome()) {
        const action = kinNotificationLanding(paths, read, rootNavigationRef.getRootState());
        if (action) return rootNavigationRef.dispatch(action);
        console.warn(
          "Kin push: could not open the full destination; opening the first screen only",
        );
        if (paths[0]) navigate(paths[0]);
        return;
      }
      for (const path of paths) navigate(path);
    }),
    installKinNotificationSync(),
    installKinChatOnlyMemory(),
    appAtomRegistry.mount(kinIntroDismissedAtom),
    kinHome.installKinShellReset(resetToHome),
    installKinAccessEnded((ended) => {
      whenRootNavigationReady(() => {
        const host = appAtomRegistry.get(kinHostAtom);
        const homeEnded =
          kinHome.readKinIsHome() && (host._tag !== "host" || ended.includes(host.environmentId));
        const action = kinRevocationReset(
          rootNavigationRef.getRootState()?.routes ?? [],
          ended,
          homeEnded,
        );
        if (action) rootNavigationRef.dispatch(action);
      });
      // What the phone held of those companies goes with the access, in one pass each.
      void kinEndSessions(ended, "removed");
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}
