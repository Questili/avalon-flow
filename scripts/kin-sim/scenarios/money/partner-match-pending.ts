import { hang, scene, tap } from "./fixtures.ts";
import { forecastRules, namedForecastState, matchPartner, teamMate } from "./forecast-fixtures.ts";

export default scene(
  "partners.match-pending",
  "Matching an imported address is still pending",
  "money",
  "Partners to name",
  {
    rules: [...forecastRules("partners"), hang(matchPartner)],
    phone: "Money → Partners → Who is this? → choose Meera Iyer",
    steps: [tap("Who is this?"), tap(teamMate)],
    covers: ["web.money-owed-back.pending", namedForecastState("pending", "saywho")],
  },
);
