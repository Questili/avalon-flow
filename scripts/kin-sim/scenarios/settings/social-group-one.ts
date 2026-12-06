import { scroll, settings } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-group-one",
  title: "Social accounts: one connected account",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.empty-open-row-accounts-length-0.one",
    "web.settings-connections-social-accounts.variant-tone-ok",
  ],
  rules: [socialList(1)],
  steps: [openSocialGroup, scroll('css=[role=dialog] li:has-text("ambermillpaper1")')],
});
