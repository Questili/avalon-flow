import { KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";

import { hang, scene, tap, type } from "./fixtures.ts";
import { rateProfile, setCompany } from "./rate-fixtures.ts";

export default scene(
  "rates.save-pending",
  "Exchange rates: saving a valid rate is still pending",
  "money?money=more",
  "Save rate",
  {
    setup: rateProfile(0, hang(setCompany)),
    phone: "Money → More in Money → Exchange rates → enter 84.25 for USD → Save rate",
    steps: [
      tap("Exchange rates"),
      type(`${KIN_DEFAULT_HOME_CURRENCY} for 1 USD`, "84.25"),
      tap("Save rate"),
    ],
    covers: [
      "web.money-estimate.pending-kin-currency-save",
      "web.money-estimate.pending-kin-currency-save-2",
    ],
  },
);
