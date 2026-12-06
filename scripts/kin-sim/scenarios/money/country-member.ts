import { scene } from "./fixtures.ts";
import { countryFirst } from "./summary-fixtures.ts";

export default scene(
  "home.country-member",
  "A member with Money waits for an owner to choose the country",
  "money",
  "Not set up yet",
  {
    setup: countryFirst("teammate"),
    as: "teammate",
    covers: ["web.money-set-country-first.notice-kin-money-countryfirstmember"],
  },
);
