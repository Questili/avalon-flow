import { failure, scene } from "./fixtures.ts";
import { forecastRules, matchPartner, submitPartner } from "./forecast-fixtures.ts";

export default scene(
  "partners.say-conflict",
  "The expenses changed before confirmation",
  "money",
  "New expenses arrived since you opened this. Nothing was changed; look again.",
  {
    rules: [...forecastRules("partners"), failure(matchPartner, "conflict")],
    phone: "Money → Partners → Say who paid → name Meera Iyer as still owed → Confirm",
    steps: submitPartner,
    covers: ["web.money-owed-back.banner-error"],
  },
);
