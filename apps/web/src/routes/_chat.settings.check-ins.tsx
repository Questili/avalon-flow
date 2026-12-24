import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

// Your check-ins are on Profile, everyone's in Scheduled; an old link opens yours.
function SettingsCheckInsRoute() {
  return <AvalonSettingsMoved page="profile" fallback={null} />;
}

export const Route = createFileRoute("/_chat/settings/check-ins")({
  component: SettingsCheckInsRoute,
});
