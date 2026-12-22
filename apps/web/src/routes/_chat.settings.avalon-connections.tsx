import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

function SettingsAvalonConnectionsRoute() {
  return <AvalonSettingsMoved page="connections" />;
}

export const Route = createFileRoute("/_chat/settings/avalon-connections")({
  component: SettingsAvalonConnectionsRoute,
});
