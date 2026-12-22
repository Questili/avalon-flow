import { avalonDefaultNotificationMode } from "@t3tools/client-runtime/avalon/avalonMessageAlerts";
import { DEFAULT_CLIENT_SETTINGS, DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";

import { isInAvalonDesktopWindow } from "./avalonDesktopWindow";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";

const AVALON_CLIENT_DEFAULTS = {
  ...DEFAULT_CLIENT_SETTINGS,
  notificationMode: avalonDefaultNotificationMode({
    avalonWebOnly: true,
    inAvalonDesktopWindow: false,
  }),
};
const AVALON_UNIFIED_DEFAULTS = { ...DEFAULT_UNIFIED_SETTINGS, ...AVALON_CLIENT_DEFAULTS };

export function avalonDefaultClientSettings(
  context: Parameters<typeof avalonDefaultNotificationMode>[0] = {
    avalonWebOnly: AVALON_WEB_ONLY,
    inAvalonDesktopWindow: isInAvalonDesktopWindow(),
  },
) {
  return avalonDefaultNotificationMode(context) === DEFAULT_CLIENT_SETTINGS.notificationMode
    ? DEFAULT_CLIENT_SETTINGS
    : AVALON_CLIENT_DEFAULTS;
}

export function avalonDefaultUnifiedSettings(
  context?: Parameters<typeof avalonDefaultClientSettings>[0],
) {
  return avalonDefaultClientSettings(context) === DEFAULT_CLIENT_SETTINGS
    ? DEFAULT_UNIFIED_SETTINGS
    : AVALON_UNIFIED_DEFAULTS;
}
