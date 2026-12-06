import { hang, scene } from "./fixtures.ts";
import {
  forecastRules,
  namedForecastState,
  matchPartner,
  submitPartner,
} from "./forecast-fixtures.ts";

export default scene(
  "partners.say-pending",
  "Naming the partner remains pending",
  "money",
  "Saving…",
  {
    rules: [...forecastRules("partners"), hang(matchPartner)],
    phone: "Money → Partners → Say who paid → name Meera Iyer as still owed → Confirm",
    steps: submitPartner,
    covers: [
      "web.money-owed-back.pending-2",
      "web.money-owed-back.pending-3",
      "web.money-owed-back.pending-kin-work-copy-cancel",
      namedForecastState("pending", "saving"),
    ],
  },
);
