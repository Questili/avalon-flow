import { held, settings } from "./fixtures.ts";
import { checkSocialKey } from "./social-fixtures.ts";

export default settings({
  name: "social-check-pending",
  title: "Social accounts: check a profile key stays pending",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.pending-3",
    "web.settings-connections-social-accounts.pending-4",
  ],
  rules: [held("kin.social.check")],
  steps: checkSocialKey,
  text: "Checking…",
});
