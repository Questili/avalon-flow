import { rateProfile } from "./rate-fixtures.ts";
import { scene, tap } from "./fixtures.ts";

export default scene(
  "rates.empty",
  "Exchange rates: no saved rates",
  "money?money=more",
  "No rates yet, so no foreign amount shows an estimate.",
  {
    setup: rateProfile(0),
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: [
      "web.money-estimate.variant-state-tag-ready",
      "web.money-estimate.empty-profile-rates-length-0",
      "phone.rates.ready",
      "phone.money-page.rates-allowed",
    ],
  },
);
