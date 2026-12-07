import { settings } from "./fixtures.ts";
import { checkSocialKey, socialCheck } from "./social-fixtures.ts";

export default settings({
  name: "social-check-one",
  title: "Social accounts: checked profile has one account",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.empty-checked-accounts-length-0.one"],
  rules: [socialCheck(1)],
  steps: checkSocialKey,
  text: "This key reaches Paper catalogue:",
});
