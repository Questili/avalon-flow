import { settings, skeleton, slow } from "./fixtures.ts";

export default settings({
  name: "social-loading",
  title: "Social accounts: slow read",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.loading-view-null"],
  rules: [slow("kin.social.list")],
  steps: [skeleton("Social accounts")],
});
