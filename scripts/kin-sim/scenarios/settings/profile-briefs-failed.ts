import { failed, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "profile-briefs-failed",
  title: "Profile: the Briefs section disappears when unreadable",
  page: "profile",
  covers: ["web.briefs-settings.failed-value-null-asyncresult-isfailure-result-value-briefs-"],
  rules: [failed("kin.briefs.list")],
  steps: [scroll('css=[role=dialog]:not(:has(section[aria-label="Briefs"]))')],
  text: "Away",
});
