import { held, settings, skeleton } from "./fixtures.ts";

export default settings({
  name: "profile-briefs-loading",
  title: "Profile: briefs still loading",
  page: "profile",
  covers: ["web.briefs-settings.loading-value-null"],
  phone: "Settings → Briefs",
  rules: [held("kin.briefs.list")],
  steps: [skeleton("Briefs")],
});
