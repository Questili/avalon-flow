import { scene } from "./fixtures.ts";
import { choosePartner, forecastRules, teamMate } from "./forecast-fixtures.ts";

export default scene(
  "partners.say-chooser",
  "Pick who personally paid this expense",
  "money",
  teamMate,
  {
    rules: [...forecastRules("partners")],
    phone: "Money → Partners → Say who paid → Teammate",
    steps: choosePartner,
    covers: ["web.money-owed-back.popover-2"],
  },
);
