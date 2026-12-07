import { settings, skeleton, slow } from "./fixtures.ts";

export default settings({
  name: "team-loading",
  title: "Team: people slow to load",
  page: "team",
  covers: ["web.settings-team.loading-rows-null", "phone.team.loading"],
  rules: [slow("kin.people.list")],
  steps: [skeleton("People")],
  phone: "Settings → Team",
});
