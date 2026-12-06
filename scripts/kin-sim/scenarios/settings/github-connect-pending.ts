import { held, settings, tap } from "./fixtures.ts";

export default settings({
  name: "github-connect-pending",
  title: "GitHub: requesting a device code",
  page: "connections",
  covers: [
    "web.settings-connections-github.pending-8",
    "web.settings-connections-github.pending-9",
    "web.settings-connections-github.pending-10",
  ],
  rules: [held("kin.github.connect.start")],
  steps: [tap('css=section[aria-label="GitHub"] button:text-is("Connect")'), tap("Get a code")],
  text: "Getting a code…",
});
