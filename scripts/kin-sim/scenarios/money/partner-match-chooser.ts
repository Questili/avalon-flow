import { scene, tap } from "./fixtures.ts";
import { forecastRules, teamMate } from "./forecast-fixtures.ts";

export default scene(
  "partners.match-chooser",
  "Assign an unmatched address to a teammate",
  "money",
  teamMate,
  {
    rules: [...forecastRules("partners")],
    phone: "Money → Partners → Who is this?",
    steps: [tap("Who is this?")],
    covers: ["web.money-owed-back.popover"],
  },
);
