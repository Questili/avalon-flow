import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-company-sign-in",
  title: "Connections: add company mail sign-in dialog",
  page: "connections",
  covers: [
    "web.settings-connections.variant-adding-null-view-null",
    "web.settings-connections.dialog",
    "web.settings-connections.dialog-2",
    "web.settings-connections.loading-signin-setup-waiting-null-service-undefined",
  ],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    scroll('css=[role=dialog] button[type=submit]:text-is("Sign in")'),
  ],
});
