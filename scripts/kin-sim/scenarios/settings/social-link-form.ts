import { settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-link-form",
  title: "Social accounts: make a connect link",
  page: "connections",
  covers: [
    "web.settings-connections-social-accounts.variant-open-kind-link",
    "web.settings-connections-social-accounts.dialog-3",
    "web.settings-connections-social-accounts.dialog-4",
    "web.settings-connections-social-accounts.loading-made-null",
  ],
  rules: [socialList(1)],
  steps: [openSocialGroup, tap("Connect an account")],
  text: "A connect link for Ambermill Paper Catalogue",
});
