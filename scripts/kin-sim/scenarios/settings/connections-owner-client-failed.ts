import { failed, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connections-owner-client-failed",
  title: "Company mail: shared sign-in client could not be saved",
  page: "connections",
  covers: ["web.connection-sign-in-window.banner-error"],
  rules: [failed("kin.connections.setSignInClient")],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=button:text-matches("^Use a different")'),
    type("Client ID", "settings-paper-client.apps.googleusercontent.com"),
    type("Client secret", "not-a-real-settings-client-secret"),
    tap("Save and continue"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
