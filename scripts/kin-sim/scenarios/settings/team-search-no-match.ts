import { settings, type } from "./fixtures.ts";
import { teamSize } from "./team-fixtures.ts";

export default settings({
  name: "team-search-no-match",
  title: "Team: no teammate matches the search",
  page: "team",
  covers: ["web.settings-team.variant-searchable-2"],
  phone: "Settings → Team → Search people → type Moonlight",
  setup: teamSize(35),
  steps: [type("Search people", "Moonlight")],
  text: "No one on the team matches.",
});
