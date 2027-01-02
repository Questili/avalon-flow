import { useSyncExternalStore } from "react";

import { avalonConnectionHelp, avalonOfflinePage } from "../avalonAnswers.ts";
import { avalonDeviceOffline, subscribeAvalonDeviceNetwork } from "../avalonDeviceNetwork.ts";

/** Whether this device itself is offline, kept current while a screen shows words about it. */
export const useAvalonDeviceOffline = () =>
  useSyncExternalStore(subscribeAvalonDeviceNetwork, avalonDeviceOffline, avalonDeviceOffline);

export const useAvalonConnectionHelp = () => avalonConnectionHelp(useAvalonDeviceOffline());
export const useAvalonOfflinePage = () => avalonOfflinePage(useAvalonDeviceOffline());
