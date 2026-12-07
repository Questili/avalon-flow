import { held, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-link-pending",
  title: "Social accounts: still making a connect link",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.pending-5",
    "web.settings-connections-social-accounts.pending-6",
  ],
  rules: [socialList(1), held("kin.social.link")],
  steps: [openSocialGroup, tap("Connect an account"), tap("Make the link")],
  text: "Making…",
});
