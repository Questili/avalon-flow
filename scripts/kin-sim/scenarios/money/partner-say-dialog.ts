import { scene } from "./fixtures.ts";
import {
  forecastRules,
  namedForecastState,
  sayPartner,
  unsaidAddress,
} from "./forecast-fixtures.ts";

export default scene(
  "partners.say-dialog",
  "Review a personally paid expense before naming its payer",
  "money",
  `Who is ${unsaidAddress}?`,
  {
    rules: [...forecastRules("partners")],
    phone: "Money → Partners → Say who paid",
    steps: sayPartner,
    covers: ["web.money-owed-back.dialog", namedForecastState("dialog", "saytitle")],
  },
);
