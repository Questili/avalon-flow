import { createFileRoute } from "@tanstack/react-router";

import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { AvalonSettingsMoved } from "../avalon/AvalonSettingsView";
import { AvalonSectionsPage } from "../avalon/settings/AvalonSectionsPage";

// Avalon's Settings holds this page; this address goes there once Avalon's host is known.
function SettingsSectionsRoute() {
  return (
    <AvalonSettingsMoved
      page="sections"
      fallback={
        <SettingsPageContainer>
          <AvalonSectionsPage />
        </SettingsPageContainer>
      }
    />
  );
}

export const Route = createFileRoute("/_chat/settings/sections")({
  component: SettingsSectionsRoute,
});
