import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "social-failed",
  title: "Social accounts: list failed",
  page: "connections",
  covers: ["web.settings-connections-social-accounts.failed-asyncresult-isfailure-result"],
  rules: [failed("kin.social.list")],
  text: "Couldn't load your social accounts",
});
