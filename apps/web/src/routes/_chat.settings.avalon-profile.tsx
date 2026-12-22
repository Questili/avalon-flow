import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

// Only Avalon's Settings has a Profile; this address, from settings search, opens it there.
function SettingsAvalonProfileRoute() {
  return <AvalonSettingsMoved page="profile" fallback={null} />;
}

export const Route = createFileRoute("/_chat/settings/avalon-profile")({
  component: SettingsAvalonProfileRoute,
});
