import { scene, tap } from "./fixtures.ts";
import { rateProfile } from "./rate-fixtures.ts";

export default scene(
  "rates.many",
  "The company set the maximum 20 rates",
  "money?money=more",
  "Change the AUD rate",
  {
    setup: rateProfile(20),
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.empty-profile-rates-length-0.huge"],
  },
);
