import { scroll, settings } from "./fixtures.ts";
import { checkSocialKey, socialCheck } from "./social-fixtures.ts";

export default settings({
  name: "social-check-huge",
  title: "Social accounts: checked profile has 80 accounts",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.empty-checked-accounts-length-0.huge"],
  rules: [socialCheck(80)],
  steps: [...checkSocialKey, scroll('css=[role=dialog] li:has-text("ambermillpaper80")')],
});
