import { settings } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-group-empty",
  title: "Social accounts: company group, no accounts yet",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.variant-open-kind-group",
    "web.settings-connections-social-accounts.empty-open-row-accounts-length-0",
  ],
  rules: [socialList(0)],
  steps: [openSocialGroup],
  text: "No accounts yet. Send a connect link to add one.",
});
