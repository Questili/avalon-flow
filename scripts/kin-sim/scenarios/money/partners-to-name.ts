import { scene } from "./fixtures.ts";
import { forecastRules } from "./forecast-fixtures.ts";

export default scene(
  "partners.to-name",
  "Imported expenses have two people to name",
  "money",
  "Partners to name",
  {
    rules: [...forecastRules("partners")],
    phone: "Money → Partners",
    covers: ["phone.money.partners-to-name.many"],
  },
);
