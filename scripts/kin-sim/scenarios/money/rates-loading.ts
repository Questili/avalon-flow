import { companyProfile, hang, scene, tap } from "./fixtures.ts";

export default scene(
  "rates.loading",
  "Exchange rates: loading the company rates",
  "money?money=more",
  "Loading rates",
  {
    rules: [hang(companyProfile)],
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: [
      "web.money-estimate.dialog-kin-currency-rates",
      "web.money-estimate.loading-state-tag-loading",
      "web.money-estimate.loading",
      "web.money-estimate.loading-kin-currency-ratesfailed",
      "phone.rates.loading",
    ],
  },
);
