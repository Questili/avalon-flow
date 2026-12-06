import { held, scroll, settings, tap } from "./fixtures.ts";
import { githubOffer, openGitHub } from "./github-fixtures.ts";

export default settings({
  name: "github-app-hook-pending",
  title: "GitHub: waiting for App webhook setup",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-row-offer-true",
    "web.settings-connections-github.pending-2",
  ],
  rules: [githubOffer, held("kin.github.app.hook.allow")],
  steps: [
    openGitHub,
    tap("Let Avalon Flow set it up"),
    scroll('css=button:text-is("Let Avalon Flow set it up"):disabled'),
  ],
});
