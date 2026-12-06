import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-add-sign-in-pending",
  title: "Company mail: launching a new sign-in is pending",
  page: "connections",
  covers: [
    "web.settings-connections.pending-kin-settings-copy-cancel",
    "web.settings-connections.pending-2",
  ],
  rules: [held("kin.connections.signInStart")],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=[role=dialog] button[type=submit]:text-is("Sign in")'),
    scroll("css=[role=dialog] button[type=submit]:disabled"),
  ],
});
