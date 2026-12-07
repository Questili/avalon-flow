import { failed, scroll, settings, tap } from "./fixtures.ts";
import { githubOffer, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-hook-failed",
  title: "GitHub: App webhook setup was refused",
  page: "connections",
  covers: ["web.settings-connections-github.banner-error"],
  rules: [githubOffer, failed("kin.github.app.hook.allow")],
  steps: [
    openGitHub,
    tap("Let Avalon Flow set it up"),
    scroll('css=section[aria-label="Agents on GitHub"] [data-slot="alert-description"]'),
  ],
});
