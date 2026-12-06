import { settings } from "./fixtures.ts";
import { teamSize } from "./team-fixtures.ts";

export default settings({
  name: "team-alone",
  title: "Team: just the owner and the first invite action",
  page: "team",
  covers: ["web.settings-team.variant-alone", "phone.team.only-owner"],
  phone: "Settings → Team",
  setup: teamSize(1),
  text: "Add the people you work with",
});
