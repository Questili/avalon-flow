import { createFileRoute } from "@tanstack/react-router";

import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";

function SettingsDealsRoute() {
  return <AvalonSettingsMoved page="deals" />;
}

export const Route = createFileRoute("/_chat/settings/deals")({
  component: SettingsDealsRoute,
});
