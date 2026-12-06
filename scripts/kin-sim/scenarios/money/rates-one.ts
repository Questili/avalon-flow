import { scene, tap } from "./fixtures.ts";
import { rateProfile } from "./rate-fixtures.ts";

export default scene(
  "rates.one",
  "The company set one rate for estimates",
  "money?money=more",
  "Change the AED rate",
  {
    setup: rateProfile(1),
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.empty-profile-rates-length-0.one"],
  },
);
