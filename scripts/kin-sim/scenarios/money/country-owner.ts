import { scene } from "./fixtures.ts";
import { countryFirst } from "./summary-fixtures.ts";

export default scene(
  "home.country-owner",
  "The owner needs to choose the company country first",
  "money",
  "Choose your country",
  {
    setup: countryFirst("owner"),
    covers: [
      "web.money-set-country-first.role-const-notice-ownerlevel",
      "web.money-set-country-first.notice-kin-money-countryfirst",
    ],
  },
);
