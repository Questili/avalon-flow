import { settings } from "./fixtures.ts";
import { companyMailState } from "./connection-fixtures.ts";

export default settings({
  name: "connection-stopped-list",
  title: "Connections: one company mailbox sign-in stopped",
  page: "connections",
  covers: [
    "phone.connections.stopped",
    "web.settings-connections.banner-error",
    "web.settings-connections.held-stopped-length-1",
  ],
  setup: companyMailState("needs_sign_in", false),
  text: "accounts@ambermill.example stopped signing in",
  phone: "Old link: kin/{environmentId}/{orgId}/connections",
});
