import { settings } from "./fixtures.ts";
import { checkSocialKey, socialCheck } from "./social-fixtures.ts";

export default settings({
  name: "social-check-empty",
  title: "Social accounts: checked profile has no accounts",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.empty-checked-accounts-length-0"],
  rules: [socialCheck(0)],
  steps: checkSocialKey,
  text: "No accounts are connected to this profile yet. Send a connect link after saving.",
});
