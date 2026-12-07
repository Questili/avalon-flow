import { hang, scene, tap } from "./fixtures.ts";
import { rateProfile, setCompany } from "./rate-fixtures.ts";

export default scene(
  "rates.remove-pending",
  "Exchange rates: removing a saved rate is still pending",
  "money?money=more",
  "Change the AED rate",
  {
    setup: rateProfile(1, hang(setCompany)),
    phone: "Money → More in Money → Exchange rates → remove the AED rate",
    steps: [tap("Exchange rates"), tap("Remove")],
    covers: ["web.money-estimate.pending-remove"],
  },
);
