import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-account-client-form",
  title: "Company mail: one mailbox can use separate sign-in credentials",
  page: "connections",
  covers: ["web.settings-connections.role-accountclient-null-ownerclient-null-ownclient"],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=button:text-matches("^This account is in another")'),
  ],
  text: "Client secret",
});
