import { failed, settings } from "./fixtures.ts";
import { checkSocialKey } from "./social-fixtures.ts";

export default settings({
  name: "social-check-failed",
  title: "Social accounts: profile key check failed",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.banner-error"],
  rules: [failed("kin.social.check")],
  steps: checkSocialKey,
  text: "Couldn't check the key. Avalon Flow isn't answering right now. Try again in a moment.",
});
