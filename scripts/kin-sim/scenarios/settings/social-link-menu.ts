import { scroll, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-link-menu",
  title: "Social accounts: choose a platform for a connect link",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.popover-kin-social-link-platforms-map"],
  rules: [socialList(1)],
  steps: [
    openSocialGroup,
    tap("Connect an account"),
    tap("Which platform?"),
    scroll('css=[role=option]:has-text("LinkedIn")'),
  ],
});
