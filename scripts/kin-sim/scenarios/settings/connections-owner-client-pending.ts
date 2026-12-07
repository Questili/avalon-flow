import { held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connections-owner-client-pending",
  title: "Company mail: saving the shared sign-in client is pending",
  page: "connections",
  covers: ["web.connection-sign-in-window.pending"],
  rules: [held("kin.connections.setSignInClient")],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=button:text-matches("^Use a different")'),
    type("Client ID", "settings-paper-client.apps.googleusercontent.com"),
    type("Client secret", "not-a-real-settings-client-secret"),
    tap("Save and continue"),
    scroll('css=[role=dialog] button:text-is("Save and continue"):disabled'),
  ],
});
