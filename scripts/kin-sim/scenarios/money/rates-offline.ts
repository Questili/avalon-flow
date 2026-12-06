import { companyProfile, disconnectedRead, scene, tap } from "./fixtures.ts";

export default scene(
  "rates.offline-read",
  "Exchange rates: the read did not answer",
  "money?money=more",
  "Couldn't load the rates. Check your connection to the server and try again.",
  {
    rules: [disconnectedRead(companyProfile)],
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.failed-kin-currency-ratesfailed.offline"],
  },
);
