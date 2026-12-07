import { failed, scroll, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-link-failed",
  title: "Social accounts: the one-time link could not be made",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.banner-error-2"],
  rules: [socialList(1), failed("kin.social.link")],
  steps: [
    openSocialGroup,
    tap("Connect an account"),
    tap("Make the link"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
});
