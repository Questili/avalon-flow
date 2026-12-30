import { redirect, type ParsedLocation, type SearchMiddleware } from "@tanstack/react-router";

import {
  validateSettingsScopeSearch,
  type SettingsScopeSearch,
} from "../components/settings/settingsScope";

export function validateSettingsRouteSearch(raw: Record<string, unknown>) {
  const scope = validateSettingsScopeSearch(raw);
  if (
    typeof raw.environmentId === "string" &&
    raw.environmentId.trim().length > 0 &&
    scope.machine === undefined &&
    scope.project === undefined
  ) {
    return { ...scope, machine: raw.environmentId };
  }
  return scope;
}

const SCOPE_KEYS = [
  "project",
  "machine",
  "checkout",
] as const satisfies readonly (keyof SettingsScopeSearch)[];
const TARGET_INPUT_KEYS = [...SCOPE_KEYS, "environmentId"];

export const retainSettingsScope: SearchMiddleware<SettingsScopeSearch> = ({ search, next }) => {
  const result = next(search);
  if (TARGET_INPUT_KEYS.some((key) => Object.hasOwn(result, key))) return result;
  const previousScope = Object.fromEntries(
    SCOPE_KEYS.filter((key) => search[key] !== undefined).map((key) => [key, search[key]]),
  );
  return { ...previousScope, ...result };
};

// Kept in sync with SPLIT_SETTINGS_PATHS in settingsSearch.ts so non-split routes skip loading it.
export const SPLIT_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings/general",
  "/settings/appearance",
  "/settings/source-control",
  "/settings/connections",
  "/settings/labs",
  "/settings/integrations",
  "/settings/storage",
  "/settings/beta",
]);

export async function redirectSettingsEntryLazy({ location }: { location: ParsedLocation }) {
  const pathname = location.pathname.replace(/\/+$/, "");
  if (pathname === "/settings") {
    throw redirect({ to: "/settings/general", replace: true });
  }
  if (!SPLIT_SETTINGS_PATHS.has(pathname)) return;
  const { redirectSettingsEntry } = await import("../components/settings/settingsScopeNavigation");
  redirectSettingsEntry({ location });
}
