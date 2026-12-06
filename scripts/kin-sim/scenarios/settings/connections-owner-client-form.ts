import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-owner-client-form",
  title: "Company mail: form for replacing the shared sign-in client",
  page: "connections",
  covers: [
    "web.settings-connections.role-setup-ownerclient-null",
    "web.connection-sign-in-window.variant-step-address",
  ],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=button:text-matches("^Use a different")'),
  ],
  text: "Client ID",
});
