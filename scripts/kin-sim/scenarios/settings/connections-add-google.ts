import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-google",
  title: "Connections: add Google company mail dialog",
  page: "connections",
  covers: [
    "web.settings-connections.variant-adding-null-view-null",
    "web.settings-connections.dialog",
    "web.settings-connections.dialog-2",
    "web.settings-connections.loading-signin-setup-waiting-null-service-undefined",
  ],
  steps: [
    tap("Add company mail"),
    tap('css=[role=menuitem]:text-is("Google")'),
    scroll('css=[role=dialog] h2:text-matches("Google")'),
  ],
});
