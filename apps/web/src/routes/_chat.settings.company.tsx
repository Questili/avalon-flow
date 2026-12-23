import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

function SettingsCompanyRoute() {
  return <AvalonSettingsMoved page="company" />;
}

export const Route = createFileRoute("/_chat/settings/company")({
  component: SettingsCompanyRoute,
});
