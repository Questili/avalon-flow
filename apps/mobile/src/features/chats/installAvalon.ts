import { setAvalonDeviceNetwork } from "@t3tools/client-runtime/avalon/avalonDeviceNetwork";

import { avalonNotificationLanding, type AvalonLinkReader } from "./avalonLinkLanding";
import { avalonRevocationReset, avalonShellReset } from "./avalonFormNavigation";
import { installAvalonNotifications } from "./notifications/installAvalonNotifications";
import { installAvalonNotificationSync } from "./notifications/avalonNotificationSync";
import { CommonActions } from "@react-navigation/native";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { installAvalonAccessEnded, installAvalonChatOnlyMemory } from "./state/avalonChatOnly";
import { clearAppShortcuts } from "../shortcuts/appShortcutsRuntime";
import { startAvalonSharedFileInbox } from "./avalonSharedFileInbox";
import * as avalonHome from "./state/avalonHome";
import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import "./state/avalonDictation";
import { startAvalonOutbox } from "./state/avalonOutboxDelivery";
import { startAvalonWaiting } from "./state/avalonWaitingWatcher";
import { avalonEndSessions } from "./state/avalonCompanyDrop";
import { avalonHostAtom } from "./state/useAvalonHost";
import { avalonLeavingAtom } from "./state/avalonLeaving";

export const phoneHome = {
  installShareInbox: (coding: () => () => void) =>
    avalonHome.installForAvalonHome({ avalon: startAvalonSharedFileInbox, coding }),
  installShortcuts: (coding: () => () => void) =>
    avalonHome.installForAvalonHome({ avalon: clearAppShortcuts, coding }),
  presentPendingShare: (present: () => void) => {
    if (!avalonHome.readAvalonIsHome()) present();
  },
  restoreLaunchURL: avalonHome.restoreCodingLaunchURL,
};

const resetToHome = () =>
  whenRootNavigationReady(() => {
    // Home changes while avalonLetGo is still removing the computer, before it clears avalonLeavingAtom;
    // a join sheet waiting on that sign-out survives only while this order holds.
    const leaving = appAtomRegistry.get(avalonLeavingAtom).length > 0;
    const routes = rootNavigationRef.getRootState()?.routes ?? [];
    rootNavigationRef.dispatch(CommonActions.reset(avalonShellReset(routes, leaving)));
  });

/**
 * Avalon's app services. Install before upstream's notification router: Avalon reads the cold-start
 * notification response before that router consumes it.
 */
export function installAvalon(
  navigate: (href: string) => void,
  read: AvalonLinkReader,
): () => void {
  const disposers = [
    setAvalonDeviceNetwork({
      offline: () => appAtomRegistry.get(environmentCatalog.networkStatusValueAtom) === "offline",
      subscribe: (changed) =>
        appAtomRegistry.subscribe(environmentCatalog.networkStatusValueAtom, changed),
    }),
    startAvalonOutbox(),
    startAvalonWaiting(),
    installAvalonNotifications((paths) => {
      if (paths.length > 1 && avalonHome.readAvalonIsHome()) {
        const action = avalonNotificationLanding(paths, read, rootNavigationRef.getRootState());
        if (action) return rootNavigationRef.dispatch(action);
        console.warn(
          "Avalon push: could not open the full destination; opening the first screen only",
        );
        if (paths[0]) navigate(paths[0]);
        return;
      }
      for (const path of paths) navigate(path);
    }),
    installAvalonNotificationSync(),
    installAvalonChatOnlyMemory(),
    avalonHome.installAvalonShellReset(resetToHome),
    installAvalonAccessEnded((ended) => {
      whenRootNavigationReady(() => {
        const host = appAtomRegistry.get(avalonHostAtom);
        const homeEnded =
          avalonHome.readAvalonIsHome() &&
          (host._tag !== "host" || ended.includes(host.environmentId));
        const action = avalonRevocationReset(
          rootNavigationRef.getRootState()?.routes ?? [],
          ended,
          homeEnded,
        );
        if (action) rootNavigationRef.dispatch(action);
      });
      // What the phone held of those companies goes with the access, in one pass each.
      void avalonEndSessions(ended, "removed");
    }),
  ];
  return () => {
    for (const dispose of disposers) dispose();
  };
}
