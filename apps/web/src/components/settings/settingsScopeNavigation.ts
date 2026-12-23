import { redirect, type ParsedLocation } from "@tanstack/react-router";

import { movedSettingsPath } from "./settingsSearch";

export {
  retainSettingsScope,
  validateSettingsRouteSearch,
} from "../../avalon/settingsScopeRouteSearch";

export function redirectSettingsEntry({ location }: { location: ParsedLocation }) {
  const pathname = location.pathname.replace(/\/+$/, "");
  if (pathname === "/settings") {
    throw redirect({ to: "/settings/general", hash: true, replace: true });
  }
  const moved = movedSettingsPath(pathname, location.hash);
  if (moved) throw redirect({ to: moved, search: true, hash: true, replace: true });
}
