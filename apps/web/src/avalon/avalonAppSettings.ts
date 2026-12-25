import type { AvalonSettingsPage } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { EnvironmentId } from "@t3tools/contracts";
import type { AnyRouter, ParsedLocation } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";

import { avalonListAt, avalonListShownAt, avalonReturnHref } from "./avalonListSwitch";
import { avalonSettingsHref, avalonSettingsSectionIn } from "./avalonSettingsAddress";
import { avalonHostAtom, avalonHostKeptTarget } from "./useAvalonHost";

/** The subpages of Maintenance and About, which the app keeps as pages of its own. */
export const AVALON_DIAGNOSTICS_SUBPAGE = "diagnostics";
export const AVALON_LICENSES_SUBPAGE = "licenses";

/** The app's own pages that Avalon's Settings draws, and where. */
const APP_PAGES: Readonly<
  Record<string, { readonly page: AvalonSettingsPage; readonly open?: string }>
> = {
  "/settings/providers": { page: "providers" },
  "/settings/access": { page: "access" },
  "/settings/maintenance": { page: "maintenance" },
  "/settings/diagnostics": { page: "maintenance", open: AVALON_DIAGNOSTICS_SUBPAGE },
  "/settings/about": { page: "about" },
  "/settings/open-source-licenses": { page: "about", open: AVALON_LICENSES_SUBPAGE },
  "/usage": { page: "usage" },
};

type Address = Pick<ParsedLocation, "pathname" | "searchStr" | "hash">;

/**
 * Where Avalon's Settings, over the page at `under`, shows an address of the app's own; null for
 * one it doesn't. `find` carries the account or the other computer the address names.
 */
function avalonAppSettingsHref(
  { pathname, searchStr, hash }: Address,
  computer: EnvironmentId,
  under: string,
): string | null {
  const path = pathname.replace(/\/+$/, "");
  const shown = Object.hasOwn(APP_PAGES, path) ? APP_PAGES[path] : undefined;
  if (shown === undefined) return null;
  const search = new URLSearchParams(searchStr);
  const named = search.get("machine") ?? search.get("environmentId");
  const other = named !== null && named !== computer ? named : undefined;
  const accounts = shown.page === "providers";
  // AI accounts are this company's computer's; another machine's stay on the app's own page.
  if (accounts && other !== undefined) return null;
  return avalonSettingsHref(under, shown.page, {
    open: shown.open,
    at: hash.replace(/^#/, "") || undefined,
    find: accounts ? (search.get("instanceId") ?? undefined) : other,
  });
}

/**
 * Over Avalon, any way into those pages (a link inside one, a shortcut, a notice, a reload) opens
 * them in Avalon's Settings, never the app's. Coding threads and servers without Avalon keep theirs.
 */
export function startAvalonAppSettings(
  router: AnyRouter,
  registry: AtomRegistry.AtomRegistry,
): () => void {
  const land = (to: ParsedLocation, from?: ParsedLocation) => {
    if (avalonListShownAt(to.pathname) !== "avalon") return;
    const target = avalonHostKeptTarget(registry.get(avalonHostAtom));
    if (target === null) return;
    // Opened from an Avalon page, that page is the one step back; anything else leaves none.
    const over =
      from !== undefined &&
      avalonListAt(from.pathname) === "avalon" &&
      to.state.__TSR_index === from.state.__TSR_index + 1
        ? from
        : null;
    const href = avalonAppSettingsHref(
      to,
      target.environmentId,
      over === null ? avalonReturnHref() : over.href,
    );
    if (href === null) return;
    router.history.replace(
      href,
      over === null
        ? {}
        : avalonSettingsSectionIn(over.searchStr) === null
          ? { avalonSettingsPushed: true, avalonSettingsSteps: 0 }
          : {
              avalonSettingsPushed: over.state.avalonSettingsPushed === true,
              avalonSettingsSteps: (over.state.avalonSettingsSteps ?? 0) + 1,
            },
    );
  };
  const stopListening = router.subscribe("onBeforeLoad", ({ toLocation, fromLocation }) =>
    land(toLocation, fromLocation),
  );
  // A page opened cold waits here until its host has said it runs Avalon.
  const stopWaiting = registry.subscribe(avalonHostAtom, () => land(router.state.location), {
    immediate: true,
  });
  return () => {
    stopListening();
    stopWaiting();
  };
}
