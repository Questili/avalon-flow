import { scene, tap } from "./fixtures.ts";
import { rateProfile } from "./rate-fixtures.ts";

export default scene(
  "rates.invalid",
  "Exchange rate input has a validation problem",
  "money?money=more",
  "Enter a rate above zero, like 84.25.",
  {
    setup: rateProfile(0),
    phone: "Money → More in Money → Exchange rates → Save rate",
    steps: [tap("Exchange rates"), tap("Save rate")],
    covers: ["web.money-estimate.banner-error", "phone.rates.problem"],
  },
);
