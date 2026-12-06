import { answer, settings, tap } from "./fixtures.ts";
import { githubCheckAgain, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-check-cooldown",
  title: "GitHub: the host checked the App too recently to repeat it",
  page: "connections",
  covers: ["phone.github.said"],
  rules: [githubCheckAgain, answer("kin.github.app.look", { looked: false })],
  steps: [openGitHub, tap("Check again")],
  text: "Avalon Flow looked a moment ago. Try again in a couple of minutes.",
  phone: "Old Connections link → GitHub → Check again",
});
