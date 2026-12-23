import { createFileRoute } from "@tanstack/react-router";

import { KinSettingsMoved } from "../kin/KinSettingsView";

// Your check-ins are on Profile, everyone's in Scheduled; an old link opens yours.
function SettingsCheckInsRoute() {
  return <KinSettingsMoved page="profile" fallback={null} />;
}

export const Route = createFileRoute("/_chat/settings/check-ins")({
  component: SettingsCheckInsRoute,
});
