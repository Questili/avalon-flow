import { companyProfile, failure, scene, tap } from "./fixtures.ts";

export default scene(
  "rates.invalid-read",
  "Exchange rates: the host rejected the read",
  "money?money=more",
  "This money request did not complete.",
  {
    rules: [failure(companyProfile, "invalid_state")],
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.failed-kin-currency-ratesfailed.invalid"],
  },
);
