import { settings, tap } from "./fixtures.ts";
import { githubBeforeSignIn, githubWatching } from "./github-fixtures.ts";

export default settings({
  name: "github-connect-done",
  title: "GitHub: sign-in completed in the simulator",
  page: "connections",
  covers: ["web.settings-connections-github.status-step-step-done", "phone.github-connect.done"],
  rules: [
    githubBeforeSignIn,
    githubWatching(2),
    {
      ...githubWatching(2),
      id: "fixture.settings.github-connect-success",
      match: { method: "kin.github.connect.start" },
    },
  ],
  steps: [tap('css=section[aria-label="GitHub"] button:text-is("Connect")'), tap("Get a code")],
  text: "Connected as ambermill-paper. Reaches paper-catalogue.",
  phone: "Old Connections link → GitHub → Connect GitHub → Get a code",
});
