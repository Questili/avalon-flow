import { settings, tap } from "./fixtures.ts";
import { githubAccount, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-disconnect-dialog",
  title: "GitHub: confirm before forgetting the App",
  page: "connections",
  covers: ["phone.github.app-confirm"],
  rules: [githubAccount],
  steps: [openGitHub, tap("Disconnect the App")],
  text: "Disconnect Avalon Flow's GitHub App?",
  phone: "Old Connections link → GitHub → Disconnect the App",
});
