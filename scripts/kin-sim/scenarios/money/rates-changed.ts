import { companyProfile, failure, scene, tap } from "./fixtures.ts";

export default scene(
  "rates.changed",
  "Exchange rates: the read conflicts with a newer revision",
  "money?money=more",
  "This changed while you were looking at it. Here is the latest, so check it and try again.",
  {
    rules: [failure(companyProfile, "conflict")],
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.failed-kin-currency-ratesfailed.changed"],
  },
);
