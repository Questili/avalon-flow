import { busy, companyProfile, scene, tap } from "./fixtures.ts";

export default scene(
  "rates.busy",
  "Exchange rates: the rate read failed",
  "money?money=more",
  "Couldn't load the rates. Avalon Flow isn't answering right now. Try again in a moment.",
  {
    rules: [busy(companyProfile)],
    phone: "Money → More in Money → Exchange rates",
    steps: [tap("Exchange rates")],
    covers: ["web.money-estimate.failed-kin-currency-ratesfailed.busy", "phone.rates.failed"],
  },
);
