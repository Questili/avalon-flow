import { settings } from "./fixtures.ts";
import { githubWatching, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-watch-warning",
  title: "GitHub: latest check failed on a connected account",
  page: "connections",
  covers: ["phone.github.watch-problem", "web.settings-connections-github.banner-warning"],
  rules: [githubWatching(2, "GitHub couldn't check the paper catalogue repos. Try again later.")],
  steps: [openGitHub],
  text: "GitHub couldn't check the paper catalogue repos. Try again later.",
  phone: "Old Connections link → GitHub",
});
