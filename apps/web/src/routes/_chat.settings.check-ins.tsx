import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

// Moved into Avalon's Settings; this address goes there once Avalon's host is known (before that,
// Check-ins has nothing to show).
function SettingsCheckInsRoute() {
  return <AvalonSettingsMoved page="check-ins" fallback={null} />;
}

export const Route = createFileRoute("/_chat/settings/check-ins")({
  component: SettingsCheckInsRoute,
});
