import { settings } from "./fixtures.ts";
import { teamSize } from "./team-fixtures.ts";

export default settings({
  name: "team-search",
  title: "Team: long team has a search and a count",
  page: "team",
  covers: ["web.settings-team.variant-searchable", "phone.team.many"],
  phone: "Settings → Team",
  setup: teamSize(35),
  text: "People · 35",
});
