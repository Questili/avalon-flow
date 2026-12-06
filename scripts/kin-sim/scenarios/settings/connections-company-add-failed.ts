import { chatFailure, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connections-company-add-failed",
  title: "Connections: company mailbox sign-in could not start",
  page: "connections",
  covers: ["web.settings-connections.banner-error-2"],
  rules: [
    chatFailure(
      "kin.connections.signInStart",
      "unavailable",
      "Paper catalogue sign-in is not available right now.",
    ),
  ],
  steps: [
    tap("Add company mail"),
    tap("css=[role=menu] [role=menuitem] >> nth=0"),
    tap('css=[role=dialog] button[type=submit]:text-is("Sign in")'),
    scroll("css=[role=dialog] [role=alert]"),
  ],
});
