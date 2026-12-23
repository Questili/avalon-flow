import * as Shared from "@t3tools/shared/mobileTheme";

import { avalonOnlyThemeIds, avalonOnlyThemeOptions } from "./avalonOnly.ts";

export * from "@t3tools/shared/mobileTheme";

export const MOBILE_THEME_OPTIONS = avalonOnlyThemeOptions([...Shared.MOBILE_THEME_OPTIONS]);

export function resolveMobileThemeIds(
  preferences: Parameters<typeof Shared.resolveMobileThemeIds>[0],
) {
  const allowed = avalonOnlyThemeIds(Shared.MOBILE_THEME_IDS);
  const supported = (id: unknown) =>
    id === undefined || (typeof id === "string" && allowed.includes(id))
      ? id
      : Shared.DEFAULT_MOBILE_THEME_ID;
  return Shared.resolveMobileThemeIds({
    themeId: supported(preferences.themeId),
    lightThemeId: supported(preferences.lightThemeId),
    darkThemeId: supported(preferences.darkThemeId),
  });
}
