import { held, scroll, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-refresh-pending",
  title: "Social accounts: refreshing the linked group has not answered",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.pending",
    "web.settings-connections-social-accounts.pending-2",
  ],
  rules: [socialList(1), held("kin.social.refresh")],
  steps: [
    openSocialGroup,
    tap("Check again"),
    scroll('css=[role=dialog] button:text-is("Check again"):disabled'),
  ],
});
