import { settings, tap } from "./fixtures.ts";
import { githubWatching, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-disconnect-dialog",
  title: "GitHub: confirm before disconnecting the account",
  page: "connections",
  covers: ["phone.github.disconnect"],
  phone: "Old connection link → GitHub → Disconnect",
  rules: [githubWatching(2)],
  steps: [openGitHub, tap("Disconnect")],
  text: "Disconnect GitHub?",
});
