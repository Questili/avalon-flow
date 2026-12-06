import { scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connections-owner-client-invalid",
  title: "Company mail: sign-in client ID validation",
  page: "connections",
  covers: [],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=button:text-matches("^Use a different")'),
    type("Client ID", "settings-paper-client.example"),
    type("Client secret", "not-a-real-settings-client-secret"),
    tap("Save and continue"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
