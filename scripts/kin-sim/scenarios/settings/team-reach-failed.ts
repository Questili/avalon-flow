import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "team-reach-failed",
  title: "Team: reach restrictions read failed",
  page: "team",
  covers: ["web.settings-team.failed-const-reachlist-mayrestrict-limits-null-asyncresult-i"],
  rules: [failed("kin.reach.list")],
  text: "Couldn't load who can message whom.",
});
