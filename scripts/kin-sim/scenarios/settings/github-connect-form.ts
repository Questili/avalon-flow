import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "github-connect-form",
  title: "GitHub: connect dialog before sign-in",
  page: "connections",
  covers: [
    "phone.github-connect.ready",
    "web.settings-connections-github.variant-sheet",
    "web.settings-connections-github.dialog-2",
    "web.settings-connections-github.dialog-3",
    "web.settings-connections-github.variant-step-step-start",
    "web.settings-connections-github.variant-step-step-start-2",
  ],
  steps: [tap('css=section[aria-label="GitHub"] button:text-is("Connect")')],
  text: "Get a code",
  phone: "Old Connections link → GitHub → Connect GitHub",
});
