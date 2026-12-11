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
import { startKinOutbox } from "./state/kinOutboxDelivery";
import { startKinWaiting } from "./state/kinWaitingWatcher";
import { kinEndSessions } from "./state/kinCompanyDrop";
import { kinHostAtom } from "./state/useKinHost";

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
  whenRootNavigationReady(() =>
    rootNavigationRef.dispatch(CommonActions.reset({ index: 0, routes: [{ name: "Home" }] })),
  );

/**
 * Kin's app services. Install before upstream's notification router: Kin reads the cold-start
 * notification response before that router consumes it.
 */
export function installKin(navigate: (href: string) => void): () => void {
  const disposers = [
    startKinOutbox(),
    startKinWaiting(),
    installKinNotifications(navigate),
    installKinNotificationSync(),
    installKinChatOnlyMemory(),
    appAtomRegistry.mount(kinIntroDismissedAtom),
    kinHome.installKinShellReset(resetToHome),
    installKinAccessEnded((ended) => {
      // Where Kin is home and Home shows a company that ended, it goes back to Home's message.
      const host = appAtomRegistry.get(kinHostAtom);
      if (kinHome.readKinIsHome() && (host._tag !== "host" || ended.includes(host.environmentId)))
        resetToHome();
      // What the phone held of those companies goes with the access, in one pass each.
      void kinEndSessions(ended, "removed");
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}
