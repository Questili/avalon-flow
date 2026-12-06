import { settings, failed, scroll, tap } from "./fixtures.ts";
import { githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-disconnect-failed",
  title: "GitHub: could not forget the App",
  page: "connections",
  covers: ["phone.github.app-problem", "web.settings-connections-github.banner-error-2"],
  rules: [githubAccount, failed("kin.github.app.disconnect")],
  steps: [
    openGitHub,
    tap("Disconnect the App"),
    tap('css=[role=alertdialog] button:text-is("Disconnect the App")'),
    scroll('css=section[aria-label="Agents on GitHub"] [role=alert]'),
  ],
  phone: "Old Connections link → GitHub → Disconnect the App → Confirm",
});
